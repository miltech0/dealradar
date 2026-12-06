// Canlı DB'nin KOPYASINDA bakım denemesi: ne silinir, dosya ne kadar küçülür?
// Kopya ayrı bir klasöre prices.sqlite3 adıyla konur (DealDatabase bu adı arar).
import { copyFileSync, statSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DealDatabase } from "../src/database.js";

const src = join(process.env.LOCALAPPDATA, "DealRadar", "prices.sqlite3");
const dir = join(process.env.TMPDIR || ".", `bakim-${process.pid}`);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
for (const suffix of ["", "-wal", "-shm"])
  copyFileSync(src + suffix, join(dir, "prices.sqlite3" + suffix));

const dosya = join(dir, "prices.sqlite3");
const boyut = () => statSync(dosya).size;
const once = boyut();

const db = new DealDatabase(dir, false);
const say = (t) => db.db.query(`SELECT COUNT(*) n FROM ${t}`).get().n;
const bas = {
  products: say("products"),
  observations: say("price_observations"),
  deals: say("local_deals"),
  offers: say("product_group_offers"),
  pages: db.db.query("PRAGMA page_count").get().page_count,
  free: db.db.query("PRAGMA freelist_count").get().freelist_count
};
const t0 = Date.now();
const r = db.maintain({ productRetentionDays: 90, observationRetentionDays: 45 });
const ms = Date.now() - t0;
const son = {
  products: say("products"),
  observations: say("price_observations"),
  deals: say("local_deals"),
  pages: db.db.query("PRAGMA page_count").get().page_count,
  free: db.db.query("PRAGMA freelist_count").get().freelist_count
};
db.close();
const sonra = boyut();

console.log("=== KOPYA UZERINDE BAKIM (canli DB'ye dokunulmadi) ===");
console.log(`once : ${(once / 1048576).toFixed(2)} MB | ${bas.products} urun, ${bas.observations} gozlem, ${bas.deals} indirim, ${bas.offers} teklif`);
console.log(`sonra: ${(sonra / 1048576).toFixed(2)} MB | ${son.products} urun, ${son.observations} gozlem, ${son.deals} indirim`);
console.log("silinen:", JSON.stringify(r));
console.log(`sure: ${ms} ms | sayfa ${bas.pages} -> ${son.pages} | bos sayfa ${bas.free} -> ${son.free}`);
rmSync(dir, { recursive: true, force: true });
