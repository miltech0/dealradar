// Açılış yolu (v0.14.4).
//
// Şikâyet: "program açılışında önce bir boş sayfa geliyor sonra açılıyor ve
// açılış süresi uzun". Kök neden: her açılışta gömülü Neutralino penceresi
// deneniyor, beyaz boş pencere açılıyor, bağlantı kurulmuyor, 12 sn sonra
// öldürülüp Edge arayüzü açılıyordu. Ayrıca ilk tarama açılıştan 1,5 sn sonra
// başlayıp pencerenin çizilmesiyle CPU/disk için yarışıyordu.
//
// Bu testler iki değişmezi korur: yerel pencere varsayılan KAPALI, ilk tarama
// arayüz bağlanana kadar bekler.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETTINGS, validateSettings } from "../src/settings.js";

const ROOT = join(import.meta.dir, "..");
const SOURCE = readFileSync(join(ROOT, "src", "server.js"), "utf8");

function extractBody(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`metot bulunamadı: ${signature}`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`gövde kapanmadı: ${signature}`);
}

const scheduleBody = extractBody(SOURCE, "scheduleFirstScan() {");

function makeApp({ uiConnected = false, stopping = false } = {}) {
  const pending = [];
  const app = {
    stopping,
    uiConnected,
    timer: null,
    scans: 0,
    runNext() {
      this.scans++;
    },
  };
  const fakeSetTimeout = (cb, ms) => {
    pending.push({ cb, ms });
    return pending.length;
  };
  const factory = new Function("setTimeout", "app", `return function(){${scheduleBody}}`);
  const invoke = () => factory(fakeSetTimeout, app).call(app);
  return { app, pending, invoke };
}

describe("açılış: yalnız Edge arayüzü (v0.14.5)", () => {
  test("eski yerel pencere ayarı tamamen kaldırıldı", () => {
    expect(DEFAULT_SETTINGS.nativeUi).toBeUndefined();
    expect(JSON.stringify(validateSettings({ ...DEFAULT_SETTINGS, nativeUi: true }))).not.toContain("nativeUi");
  });

  test("sunucuda Neutralino kalıntısı yok", () => {
    // Ölü yol söküldü: ne import, ne alan, ne taskkill, ne 6 sn bekleme.
    expect(SOURCE).not.toContain("native-ui");
    expect(SOURCE).not.toContain("nativeUi");
    expect(SOURCE).not.toContain("DealRadar.Native.exe");
    expect(SOURCE).not.toContain("launchNativeUi");
  });

  test("açılış doğrudan Edge arayüzünü açar", () => {
    expect(SOURCE).toContain("this.launchEdgeFallback();");
    // Pencere hiç açılmazsa 6 sn sonra bir kez daha denenir.
    expect(SOURCE).toContain("elapsed > 6000");
  });

  test("12 saniyelik boş pencere beklemesi kalmadı", () => {
    expect(SOURCE).not.toContain("sleep3(12000)");
    expect(SOURCE).not.toContain("elapsed > 12000");
  });
});

describe("açılış: ilk tarama arayüzü bekleterek başlar", () => {
  test("eski 1,5 sn'lik kör başlangıç kaldırıldı", () => {
    expect(SOURCE).not.toContain("setTimeout(() => void this.runNext(), 1500)");
    expect(SOURCE).toContain("this.scheduleFirstScan()");
  });

  test("arayüz bağlıysa ilk yoklamada başlar (400 ms)", () => {
    const { app, pending, invoke } = makeApp({ uiConnected: true });
    invoke();
    expect(app.scans).toBe(0);
    expect(pending[0].ms).toBe(400);
    pending[0].cb();
    expect(app.scans).toBe(1);
  });

  test("arayüz yoksa bekler ve 300 ms'lik yoklama kurar", () => {
    const { app, pending, invoke } = makeApp({ uiConnected: false });
    invoke();
    expect(app.scans).toBe(0);
    expect(pending.length).toBe(1);
    expect(pending[0].ms).toBe(400); // açılış nefesi
    pending[0].cb();
    expect(pending[1].ms).toBe(300); // sonra 300 ms'lik yoklama
  });

  test("arayüz sonradan bağlanırsa tarama başlar", () => {
    const { app, pending, invoke } = makeApp({ uiConnected: false });
    invoke();
    app.uiConnected = true;
    pending[0].cb();
    expect(app.scans).toBe(1);
  });

  test("arayüz hiç gelmezse 9 sn sonra yine de başlar", () => {
    const gercekNow = Date.now;
    let clock = 1_000_000;
    Date.now = () => clock;
    try {
      const { app, pending, invoke } = makeApp({ uiConnected: false });
      invoke();
      clock += 8_000;
      pending[0].cb(); // 8 sn: hâlâ bekliyor
      expect(app.scans).toBe(0);
      clock += 1_500;
      pending[1].cb(); // 9,5 sn: başlar
      expect(app.scans).toBe(1);
    } finally {
      Date.now = gercekNow;
    }
  });

  test("kapanırken tarama başlatmaz", () => {
    const { app, invoke } = makeApp({ stopping: true });
    invoke();
    expect(app.scans).toBe(0);
  });
});
