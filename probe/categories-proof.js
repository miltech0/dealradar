// Canli veritabaninin KOPYASI uzerinde kategori gocu provasi.
// Gercek veriye dokunmadan: kolon ekleniyor mu, backfill ne kadar suruyor,
// "sadece ekran kartlari" sorgusu ne donduruyor?
import { Database } from "bun:sqlite";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DealDatabase } from "../src/database.js";
import { classifyTitle } from "../src/categories.js";

const kaynak = join(process.env.LOCALAPPDATA, "DealRadar", "prices.sqlite3");
const dir = mkdtempSync(join(tmpdir(), "dr-cat-"));
copyFileSync(kaynak, join(dir, "prices.sqlite3"));
console.log("kopya:", dir);

const db = new DealDatabase(dir, false);

// migrate() constructor'da calisti; backfill'i olcelim.
const t0 = performance.now();
const n = db.backfillCategories();
const ms = performance.now() - t0;
console.log(`backfill: ${n} urun, ${ms.toFixed(0)} ms`);

console.log("\n=== kategori dagilimi (veritabanindan) ===");
for (const row of db.categoryCounts())
  console.log(`  ${row.category.padEnd(14)} ${String(row.count).padStart(6)}`);

console.log("\n=== 'sadece ekran kartlari' sorgusu ===");
const kartlar = db.listRecentProducts(8, undefined, "ekran-karti");
for (const item of kartlar)
  console.log(`  ${item.marketplace.padEnd(12)} ${String(item.currentPrice).padStart(9)} TL  ${item.title.slice(0, 62)}`);
console.log(`  ... toplam ${db.listRecentProducts(1000, undefined, "ekran-karti").length} kart`);

console.log("\n=== laptop maskesi testi: RTX'li laptoplar ekran kartinda mi? ===");
const hepsi = db.listRecentProducts(5000, undefined, "ekran-karti");
const sizinti = hepsi.filter((x) => /\b(laptop|notebook|dizustu|freedos|w11home|windows 11)\b/i.test(x.title));
console.log(`  ekran-karti kategorisinde laptop isareti tasiyan: ${sizinti.length}`);
for (const s of sizinti.slice(0, 5))
  console.log(`     · ${s.title.slice(0, 78)}`);

// Siniflandiricinin ham dogrulugu: seed aramasi olan urunlerde karsilastir.
const seedRows = db.db.query("SELECT seed_key FROM crawl_state").all();
console.log("\n=== tarama kategorileri (crawl_state) ===");
console.log(" ", seedRows.map((r) => r.seed_key).join(", "));

db.close();
