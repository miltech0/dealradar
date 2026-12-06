// Şüpheli Amazon fiyatlarını CANLIDA doğrular: gruplarda en ucuz görünen ama
// diğer mağazalardan %40+ düşük olan Amazon ürünlerini yeniden okur.
// Kullanım: bun run probe/verify-amazon.js [adet]
import { Database } from "bun:sqlite";
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";
import { groupProducts } from "../src/matching.js";

const limit = Number(process.argv[2] || 10);
const dbPath = join(process.env.LOCALAPPDATA, "DealRadar", "prices.sqlite3");
const db = new Database(dbPath, { readonly: true });
const rows = db.query(`SELECT p.marketplace,p.external_id,p.title,p.url,
 (SELECT o.price_cents FROM price_observations o WHERE o.marketplace=p.marketplace AND o.external_id=p.external_id ORDER BY o.observed_at DESC,o.id DESC LIMIT 1) pc FROM products p`).all();
const items = rows.filter((r) => r.pc).map((r) => ({ marketplace: r.marketplace, externalId: r.external_id, title: r.title, url: r.url, price: r.pc / 100 }));
const { groups } = groupProducts(items, { minScore: 0.7 });
const targets = groups.filter((g) => g.savingsPercent >= 40 && g.cheapest.marketplace === "amazon").slice(0, limit);
db.close();

const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
const fetcher = new EdgeFetcher(dataDir, "amazon");
try {
  await fetcher.start();
  for (const group of targets) {
    const recorded = group.cheapest.price;
    let live = null;
    try {
      live = await fetcher.verifiedPrice(group.cheapest.url);
    } catch (error) {
      console.log(`HATA ${error?.message}`);
    }
    const verdict = live == null ? "OKUNAMADI" : Math.abs(live - recorded) / recorded > 0.05 ? "YANLIS" : "dogru";
    console.log(`${verdict.padEnd(10)} kayitli=${String(recorded).padStart(9)} canli=${String(live).padStart(9)} %${group.savingsPercent}  ${group.title.slice(0, 50)}`);
    await new Promise((r) => setTimeout(r, 1200));
  }
} finally {
  fetcher.stop();
  process.exit(0);
}
