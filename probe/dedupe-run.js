// Canlı DB kopyasında çift temizliğini ölçer (canlıya yazmaz).
import { join } from "path";
import { DealDatabase } from "../src/database.js";

const dir = process.argv[2];
const db = new DealDatabase(dir, false);
db.migrate();
const count = () => db.db.query("SELECT COUNT(*) c FROM (SELECT url FROM products GROUP BY marketplace,url HAVING COUNT(DISTINCT external_id)>1)").get().c;
console.log("once coklu:", count(), "| urun:", db.db.query("SELECT COUNT(*) c FROM products").get().c);
let t = Date.now();
const first = db.dedupeProductsByUrl("probe-1");
console.log("1. gecis:", first, `${Date.now() - t} ms | kalan:`, count());
t = Date.now();
const second = db.dedupeProductsByUrl("probe-2");
console.log("2. gecis:", second, `${Date.now() - t} ms | kalan:`, count());
db.close();
