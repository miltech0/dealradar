// Eşleştirme kalibrasyon raporu — CANLI veritabanını SALT OKUNUR açar,
// grupları üretir ve ilk N grubu yazdırır. Eşikleri ayarlamak için kullanılır.
//
//   bun run probe/match-report.js            # en iyi 25 grup
//   bun run probe/match-report.js 60 0.6     # 60 grup, eşik 0.6
import { Database } from "bun:sqlite";
import { homedir } from "os";
import { join } from "path";

import { groupProducts } from "../src/matching.js";

const limit = Number(process.argv[2] || 25);
const minScore = Number(process.argv[3] || 0.7);
const dbPath = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "DealRadar", "prices.sqlite3");
const db = new Database(dbPath, { readonly: true });

const rows = db.query(`
  SELECT p.marketplace, p.external_id, p.title, p.url, p.image_url,
         (SELECT o.price_cents FROM price_observations o
           WHERE o.marketplace=p.marketplace AND o.external_id=p.external_id
           ORDER BY o.observed_at DESC, o.id DESC LIMIT 1) AS price_cents
  FROM products p
`).all();

const products = rows
  .filter((row) => row.price_cents)
  .map((row) => ({
    marketplace: row.marketplace,
    externalId: row.external_id,
    title: row.title,
    url: row.url,
    imageUrl: row.image_url,
    price: row.price_cents / 100
  }));

const t0 = Date.now();
const { groups, stats } = groupProducts(products, { minScore });
const elapsed = Date.now() - t0;

console.log(`ürün: ${stats.products} (db: ${rows.length}) · karşılaştırılan çift: ${stats.pairsCompared} · grup: ${stats.groups} · süre: ${elapsed}ms`);
console.log("");
for (const group of groups.slice(0, limit)) {
  console.log(`[%${group.savingsPercent}] ${group.title.slice(0, 78)}`);
  for (const offer of group.offers)
    console.log(`      ${offer.marketplace.padEnd(12)} ${String(offer.price).padStart(9)} TL  ${offer.title.slice(0, 62)}`);
  console.log("");
}
const distribution = [0, 5, 10, 15, 20, 30, 50];
console.log("tasarruf dağılımı:", distribution.map((step, i) => {
  const next = distribution[i + 1];
  const n = groups.filter((g) => g.savingsPercent >= step && (next === undefined || g.savingsPercent < next)).length;
  return `${step}+:${n}`;
}).join("  "));
db.close();
