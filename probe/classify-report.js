// Siniflandiricinin canli veri uzerindeki dagilimi + elle kontrol ornekleri.
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { classifyTitle } from "../src/categories.js";

const p = join(process.env.LOCALAPPDATA, "DealRadar", "prices.sqlite3");
const db = new Database(p, { readonly: true });
const rows = db.query("SELECT title, marketplace FROM products").all();

const sayac = new Map();
const ornek = new Map();
for (const r of rows) {
  const c = classifyTitle(r.title);
  sayac.set(c, (sayac.get(c) || 0) + 1);
  if (!ornek.has(c)) ornek.set(c, []);
  if (ornek.get(c).length < 4) ornek.get(c).push(r.title.slice(0, 78));
}
const toplam = rows.length;
console.log(`=== ${toplam} urun, kategori dagilimi ===`);
for (const [k, n] of [...sayac.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`${String(k).padEnd(16)} ${String(n).padStart(6)}  %${(n / toplam * 100).toFixed(1)}`);
  for (const o of ornek.get(k)) console.log(`     · ${o}`);
}
db.close();
