// Geçici doğrulama: sessiz bozulma alarmı gerçekten tetikleniyor mu?
// Sahte bir Telegram göndericiyle App.checkMarketplaceHealth() çağrılır;
// hiçbir mesaj dışarı çıkmaz, hiçbir tarama başlamaz.
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const dir = mkdtempSync(join(tmpdir(), "dr-health-"));
process.env.DEALRADAR_DATA_DIR = dir;

const { App } = await import("../src/server.js");
const { DealDatabase } = await import("../src/database.js");
const { DEFAULT_SETTINGS } = await import("../src/settings.js");

const sent = [];
const app = new App();
app.db = new DealDatabase(dir);
app.settings = { ...DEFAULT_SETTINGS, healthAlertsEnabled: true, healthEmptyStreak: 2, healthAlertHours: 26 };
app.notifier = {
  ready: true,
  notifyHealth: (payload) => { sent.push(payload); return true; }
};
app.setStatus = () => {};

const iso = (hoursAgo) => new Date(Date.now() - hoursAgo * 3600000).toISOString();
const put = (market, { successHours, products = 0, error = null }) => {
  app.db.db.query(
    "INSERT INTO marketplace_status (marketplace,last_success,last_error,last_attempt,last_products,last_categories) VALUES (?,?,?,?,?,?) ON CONFLICT(marketplace) DO UPDATE SET last_success=excluded.last_success,last_error=excluded.last_error,last_attempt=excluded.last_attempt,last_products=excluded.last_products,last_categories=excluded.last_categories"
  ).run(market, successHours == null ? null : iso(successHours), error, iso(0.1), products, products > 0 ? 3 : 0);
};

const check = (label, expect) => {
  sent.length = 0;
  const got = app.checkMarketplaceHealth("amazon");
  const ok = (got || null) === (expect || null) ? "OK " : "FAIL";
  console.log(`${ok} ${label}: beklenen=${expect || "alarm yok"} gelen=${got || "alarm yok"}`);
  if (ok === "FAIL") process.exitCode = 1;
};

// 1) Sağlıklı: son başarı 2 saat önce, 500 ürün.
put("amazon", { successHours: 2, products: 500 });
app.db.metaSet("empty_streak:amazon", "0");
check("sağlıklı mağaza sessiz kalmalı", null);

// 2) Üst üste boş tur: ürün 0, sayaç 2.
put("amazon", { successHours: 1, products: 0, error: "kategori seçici bulunamadı" });
app.db.metaSet("empty_streak:amazon", "2");
check("üst üste boş tur alarmı", "empty");

// 3) Aynı mağaza için 6 saat dolmadan tekrar alarm yok.
check("6 saat içinde tekrar alarm yok", null);

// 4) Uzun süredir başarı yok (bayat).
app.db.metaSet("health_alert:amazon", iso(7));
put("amazon", { successHours: 40, products: 500 });
app.db.metaSet("empty_streak:amazon", "0");
check("bayat tarama alarmı", "stale");

// 5) Karantina.
app.db.metaSet("health_alert:amazon", iso(7));
app.db.db.query("INSERT INTO source_health (marketplace,failure_count,paused_until,updated_at) VALUES (?,?,?,?) ON CONFLICT(marketplace) DO UPDATE SET failure_count=excluded.failure_count,paused_until=excluded.paused_until,updated_at=excluded.updated_at").run("amazon", 3, new Date(Date.now() + 4 * 3600000).toISOString(), iso(0.2));
check("karantina alarmı", "paused");
console.log("\n--- alarmın içeriği (Telegram metni buna göre kurulur) ---");
console.log(JSON.stringify(sent[0] ?? {}, null, 2));

// 6) Hiç denenmemiş mağaza alarm üretmez (açılış gürültüsü olmasın).
sent.length = 0;
const fresh = app.checkMarketplaceHealth("hepsiburada");
console.log(`${fresh === null ? "OK " : "FAIL"} hiç denenmemiş mağaza sessiz: ${fresh || "alarm yok"}`);

// 7) Telegram metnini gerçek formatlayıcıdan geçir (göndermeden).
const { TelegramNotifier } = await import("../src/notify.js");
const real = new TelegramNotifier(dir);
const sample = { marketplace: "amazon", reason: "empty", detail: "kategori seçici bulunamadı", stats: { emptyStreak: 3, lastProducts: 0, lastCategories: 0, successAgeHours: 31.4, pausedUntil: null } };
console.log("\n--- örnek Telegram metni ---");
console.log(real.formatHealth(sample));
process.exit(process.exitCode || 0);
