// Gerçekçi bakım provası: canlı DB kopyasında bir kısım ürünü "200 gün önce
// görülmüş" yap, sonra maintain() çalıştır. Bakımın gerçekten sildiğini ve
// izleme listesindekileri koruduğunu kanıtlar. Canlı DB'ye dokunmaz.
import { copyFileSync, statSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { DealDatabase } from "../src/database.js";

const src = join(process.env.LOCALAPPDATA, "DealRadar", "prices.sqlite3");
const dir = join(process.env.TMPDIR || ".", `bakim-prova-${process.pid}`);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
for (const s of ["", "-wal", "-shm"]) {
  try { copyFileSync(src + s, join(dir, "prices.sqlite3" + s)); } catch {}
}
const dosya = join(dir, "prices.sqlite3");
const mb = () => +(statSync(dosya).size / 1048576).toFixed(2);

// 1) Kopyada zamanı geriye al: her 4. ürün 200 gün, izleme listesine 3 ürün koy.
const raw = new Database(dosya, { readwrite: true });
const gun = 86400000;
const eski = new Date(Date.now() - 200 * gun).toISOString();
raw.query(`UPDATE products SET last_seen=? WHERE rowid % 4 = 0`).run(eski);
raw.query(`UPDATE price_observations SET observed_at=? WHERE rowid % 3 = 0`).run(new Date(Date.now() - 200 * gun).toISOString());
const takip = raw.query("SELECT marketplace, external_id, title, url FROM products WHERE rowid % 4 = 0 LIMIT 3").all();
for (const t of takip) {
  raw.query("INSERT OR REPLACE INTO watchlist (marketplace,external_id,title,url,target_price_cents,created_at) VALUES (?,?,?,?,?,?)")
    .run(t.marketplace, t.external_id, t.title, t.url, 100, new Date().toISOString());
}
const oncesi = {
  urun: raw.query("SELECT COUNT(*) n FROM products").get().n,
  gozlem: raw.query("SELECT COUNT(*) n FROM price_observations").get().n,
  eskiUrun: raw.query("SELECT COUNT(*) n FROM products WHERE last_seen < ?").get(eski.slice(0, 10)).n,
  takip: raw.query("SELECT COUNT(*) n FROM watchlist").get().n
};
raw.close();
const boyutOnce = mb();

// 2) Bakımı çalıştır.
const db = new DealDatabase(dir, false);
const t0 = Date.now();
const r = db.maintain({ productRetentionDays: 90, observationRetentionDays: 45 });
const ms = Date.now() - t0;
const sonrasi = {
  urun: db.db.query("SELECT COUNT(*) n FROM products").get().n,
  gozlem: db.db.query("SELECT COUNT(*) n FROM price_observations").get().n,
  takip: db.db.query("SELECT COUNT(*) n FROM watchlist").get().n,
  takipUrunVar: db.db.query("SELECT COUNT(*) n FROM products p JOIN watchlist w ON w.marketplace=p.marketplace AND w.external_id=p.external_id").get().n,
  yetimGozlem: db.db.query("SELECT COUNT(*) n FROM price_observations o WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.marketplace=o.marketplace AND p.external_id=o.external_id)").get().n
};
// 3) Zorla VACUUM: dosya gerçekten küçülüyor mu?
const r2 = db.maintain({ force: true });
db.close();
const boyutSonra = mb();

console.log("=== GERCEKCI BAKIM PROVASI (kopya) ===");
console.log(`boyut: ${boyutOnce} MB -> ${boyutSonra} MB`);
console.log("once :", JSON.stringify(oncesi));
console.log("sonra:", JSON.stringify(sonrasi));
console.log("maintain():", JSON.stringify(r));
console.log(`sure: ${ms} ms | VACUUM: ${r2.vacuumed}`);
rmSync(dir, { recursive: true, force: true });
