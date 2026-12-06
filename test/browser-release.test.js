// Tarayıcı ömrü testleri (v0.14.2).
//
// Kök neden: `visit()` başarılı turda `dropFetcher` çağırmıyordu, yalnızca hata
// yollarında çağırıyordu. Tur aralığı dolayısıyla 4 mağazanın Edge örneği
// saatlerce boşta açık kalıyor ve ~3,4 GB RAM tutuyordu (ölçüldü: 45 süreç).
//
// `releaseFetchers` gövdesini kaynaktan çıkarıp sahte bir `this` üzerinde
// çalıştırıyoruz: böylece gerçek kod test edilir, sunucu ayağa kaldırılmaz.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = readFileSync(join(import.meta.dir, "..", "src", "server.js"), "utf8");

/** "ad(args) {" ile başlayan metodu süslü parantez sayarak çıkarır. */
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

function makeApp(contexts) {
  const dropped = [];
  const logs = [];
  const app = {
    contexts,
    dropped,
    logs,
    dropFetcher(ctx) {
      if (!ctx) return;
      if (ctx.fetcher) dropped.push(ctx.name);
      ctx.fetcher = null;
    },
  };
  return app;
}

const methodSource = extractMethod(SOURCE, "releaseFetchers(reason)");
const factory = new Function("log", "app", `return (${methodSource.replace(/^releaseFetchers/, "function releaseFetchers")}).call(app, app.__reason);`);

function runRelease(contexts, reason) {
  const app = makeApp(contexts);
  app.__reason = reason;
  const log = (line) => app.logs.push(line);
  factory(log, app);
  return app;
}

describe("releaseFetchers", () => {
  test("açık tarayıcısı olan her mağazayı kapatır", () => {
    const contexts = new Map([
      ["trendyol", { name: "trendyol", fetcher: { stop() {} } }],
      ["amazon", { name: "amazon", fetcher: { stop() {} } }],
      ["n11", { name: "n11", fetcher: null }],
    ]);
    const app = runRelease(contexts, "tur sonu");
    expect(app.dropped.sort()).toEqual(["amazon", "trendyol"]);
    expect(contexts.size).toBe(1);
    expect(contexts.has("n11")).toBe(true);
  });

  test("tarayıcısı olmayan bağlamı silmez", () => {
    const contexts = new Map([["hepsiburada", { name: "hepsiburada", fetcher: null }]]);
    const app = runRelease(contexts, "tur sonu");
    expect(app.dropped).toEqual([]);
    expect(contexts.size).toBe(1);
    expect(app.logs).toEqual([]);
  });

  test("hiç bağlam yoksa sessiz kalır", () => {
    const contexts = new Map();
    const app = runRelease(contexts, "duraklatma");
    expect(app.dropped).toEqual([]);
    expect(app.logs).toEqual([]);
  });

  test("kapanan mağaza sayısını döndürür", () => {
    const contexts = new Map([
      ["a", { name: "a", fetcher: {} }],
      ["b", { name: "b", fetcher: {} }],
    ]);
    const app = makeApp(contexts);
    app.__reason = "tur sonu";
    const log = (line) => app.logs.push(line);
    const fn = new Function("log", "app", `return (${methodSource.replace(/^releaseFetchers/, "function releaseFetchers")}).call(app, app.__reason);`);
    expect(fn(log, app)).toBe(2);
  });
});

describe("tur yaşam döngüsü (kaynak değişmezleri)", () => {
  // Davranış testi: tur sonunda kapatma çağrısı `finally` içinde ve
  // `scanning = false` sonrasında olmalı, yoksa RAM serbest kalırken tur
  // hâlâ "sürüyor" görünür.
  test("tur sonunda tarayıcılar serbest bırakılır", () => {
    const finallyIndex = SOURCE.indexOf("this.state.scanning = false");
    const releaseIndex = SOURCE.indexOf('this.releaseFetchers("tur sonu")');
    expect(finallyIndex).toBeGreaterThan(0);
    expect(releaseIndex).toBeGreaterThan(finallyIndex);
  });

  test("sıraya alınmış tur varken kapatılmaz", () => {
    const releaseBlock = SOURCE.slice(SOURCE.indexOf('this.releaseFetchers("tur sonu")') - 200, SOURCE.indexOf('this.releaseFetchers("tur sonu")'));
    expect(releaseBlock).toContain("this.scanQueued");
  });

  test("duraklatma açık tarayıcıları kapatır", () => {
    const pauseIndex = SOURCE.indexOf('url.pathname === "/pause"');
    const releaseIndex = SOURCE.indexOf('this.releaseFetchers("duraklatma")');
    expect(pauseIndex).toBeGreaterThan(0);
    expect(releaseIndex).toBeGreaterThan(pauseIndex);
  });
});
