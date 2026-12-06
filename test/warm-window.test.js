// Sıcak tarayıcı penceresi (v0.14.3).
//
// Kök neden: kategori geçişinde motoru kapatmama kararı (ısınma maliyeti 3-5 sn)
// tüm tur boyunca birikiyordu. 4 mağaza sırayla işlense de her biri kendi Edge
// profilini açık bırakıyor, tur ortasında 4 profil × ~900 MB = ~3.6 GB RAM
// (ölçüldü: 46 süreç / 4148 MB) oluşuyordu.
//
// `trimWarmFetchers` gövdesini kaynaktan çıkarıp sahte `this` üzerinde
// çalıştırıyoruz; gerçek kod test edilir, tarayıcı açılmaz.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = readFileSync(join(import.meta.dir, "..", "src", "server.js"), "utf8");

function extractMethod(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`metot bulunamadı: ${signature}`);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let i = bodyStart; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`metot gövdesi kapanmadı: ${signature}`);
}

const methodSource = extractMethod(SOURCE, "trimWarmFetchers(activeName");
const build = (app) =>
  new Function("log", "app", `return (${methodSource.replace(/^trimWarmFetchers/, "function trimWarmFetchers")}).call(app, app.__active);`);

function makeApp(entries, scanConcurrency = 2) {
  const dropped = [];
  const logs = [];
  const contexts = new Map(entries.map(([name, lastUsed, hasFetcher]) => [name, {
    name,
    fetcher: hasFetcher === false ? null : { stop() {} },
    lastUsed,
  }]));
  const app = {
    contexts,
    dropped,
    logs,
    settings: { scanConcurrency },
    dropFetcher(ctx) {
      if (!ctx) return;
      if (ctx.fetcher) dropped.push(ctx.name);
      ctx.fetcher = null;
    },
    __active: "",
  };
  return app;
}

function run(app, active) {
  app.__active = active;
  const log = (l) => app.logs.push(l);
  const result = build(app)(log, app);
  return { result, app };
}

describe("trimWarmFetchers", () => {
  test("sınırın altında dokunmaz", () => {
    const app = makeApp([["trendyol", 100, true], ["amazon", 200, true]], 2);
    const { result } = run(app, "amazon");
    expect(result).toBe(0);
    expect(app.contexts.size).toBe(2);
    expect(app.dropped).toEqual([]);
  });

  test("4 profil birikince en eski ikisini kapatır", () => {
    const app = makeApp([
      ["trendyol", 100, true],
      ["amazon", 200, true],
      ["n11", 300, true],
      ["hepsiburada", 400, true],
    ], 2);
    const { result } = run(app, "hepsiburada");
    expect(result).toBe(2);
    expect(app.dropped.sort()).toEqual(["amazon", "trendyol"]);
    // aktif mağaza + en yeni sıcak mağaza kalır
    expect([...app.contexts.keys()].sort()).toEqual(["hepsiburada", "n11"]);
  });

  test("aktif mağaza asla kapatılmaz", () => {
    const app = makeApp([
      ["trendyol", 1, true],
      ["amazon", 2, true],
      ["n11", 3, true],
    ], 2);
    run(app, "trendyol"); // en eski ama aktif
    expect(app.contexts.has("trendyol")).toBe(true);
    expect(app.dropped).not.toContain("trendyol");
  });

  test("motoru olmayan bağlam yalnız bırakılır (sayaç bozulmaz)", () => {
    const app = makeApp([
      ["trendyol", 1, false],
      ["amazon", 2, true],
      ["n11", 3, true],
    ], 2);
    const { result } = run(app, "n11");
    expect(result).toBe(0);
    expect(app.contexts.size).toBe(3);
  });

  test("scanConcurrency=3 iken 3 profil açık kalabilir", () => {
    const app = makeApp([
      ["a", 1, true],
      ["b", 2, true],
      ["c", 3, true],
      ["d", 4, true],
    ], 3);
    const { result } = run(app, "d");
    expect(result).toBe(1);
    expect([...app.contexts.keys()].sort()).toEqual(["b", "c", "d"]);
  });

  test("kapatma yapıldığında log satırı yazar", () => {
    const app = makeApp([["a", 1, true], ["b", 2, true], ["c", 3, true]], 2);
    run(app, "c");
    expect(app.logs.length).toBe(1);
    expect(app.logs[0]).toContain("Sıcak tarayıcı penceresi");
    expect(app.logs[0]).toContain("2"); // açık kalan sayısı
  });

  test("kapatma yoksa log yazmaz (gürültü yok)", () => {
    const app = makeApp([["a", 1, true]], 2);
    run(app, "a");
    expect(app.logs).toEqual([]);
  });

  test("ayar bozuksa güvenli varsayılan 2 kullanılır", () => {
    const app = makeApp([["a", 1, true], ["b", 2, true], ["c", 3, true]], "abc");
    const { result } = run(app, "c");
    expect(result).toBe(1);
  });
});

describe("tur yaşam döngüsü (v0.14.3 değişmezleri)", () => {
  test("sıcaklık sınırı her mağaza turunun başında uygulanır", () => {
    const callIndex = SOURCE.indexOf("this.trimWarmFetchers(name)");
    const startIndex = SOURCE.indexOf("await ctx.fetcher.start()");
    expect(startIndex).toBeGreaterThan(0);
    expect(callIndex).toBeGreaterThan(startIndex);
  });

  test("lastUsed damgası tur başında güncellenir", () => {
    expect(SOURCE).toContain("ctx.lastUsed = Date.now()");
  });

  test("tur sonu kapatma hâlâ tek yetkili temizlik", () => {
    expect(SOURCE).toContain('this.releaseFetchers("tur sonu")');
  });
});
