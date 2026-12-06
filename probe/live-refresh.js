// Canlı veritabanında eşleştirmeyi hesaplayıp yazar (uygulama tur sonunda
// aynı işi kendisi yapar; burada arayüzü hemen doğrulamak için).
import { join } from "path";
import { DealDatabase } from "../src/database.js";
import { groupProducts } from "../src/matching.js";
const db = new DealDatabase(join(process.env.LOCALAPPDATA, "DealRadar"), false);
const products = db.productsWithLatestPrice();
const started = Date.now();
const { groups } = groupProducts(products, { minScore: 0.7 });
const kept = groups.filter((g) => g.savingsPercent >= 8);
db.replaceProductGroups(kept);
console.log("urun:", products.length, "grup:", kept.length, "sure:", Date.now() - started, "ms");
db.close();
process.exit(0);
