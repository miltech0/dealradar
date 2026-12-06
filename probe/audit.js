// Fırsat denetimi: kayıtlı fırsatların ürün sayfasındaki gerçek fiyat ve
// pazaryerinin beyan ettiği eski fiyatı okur, DB ile karşılaştırır.
// Kullanım: bun run probe/audit.js <limit>
import { mkdirSync } from "fs";
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";

const limit = Number(process.argv[2] || 6);
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
mkdirSync(dataDir, { recursive: true });

const { Database } = await import("bun:sqlite");
const db = new Database(join(process.env.LOCALAPPDATA || ".", "DealRadar", "prices.sqlite3"), { readonly: true });
const rows = db.query(`select marketplace, title, url, current_price_cents, reference_price_cents, drop_percent
  from local_deals order by found_at desc limit ?`).all(limit);

const expr = `JSON.stringify((() => {
  const txt = (sel) => { const el = document.querySelector(sel); return el ? (el.innerText || "").replace(/\\s+/g," ").trim() : ""; };
  const body = document.body.innerText.replace(/\\s+/g," ");
  const m = body.match(/([\\d.]+,\\d{2})\\s*TL/);
  return {
    main: txt("[data-test-id='price'],[data-testid='price'],h1 ~ * [class*='price']"),
    prev: txt("[data-test-id='prev-price'],[data-testid='prev-price'],del"),
    firstPrice: m ? m[0] : ""
  };
})())`;

let fetcher = new EdgeFetcher(dataDir, rows[0].marketplace);
await fetcher.start();
for (const row of rows) {
  let page = {};
  try {
    if (fetcher.marketplace !== row.marketplace) {
      fetcher.stop();
      fetcher = new EdgeFetcher(dataDir, row.marketplace);
      await fetcher.start();
    }
    await fetcher.page.navigate(row.url, { light: false });
    page = JSON.parse(String(await fetcher.page.evaluate(expr)));
  } catch (error) {
    page = { error: String(error?.message || error).slice(0, 80) };
  }
  console.log(JSON.stringify({
    site: row.marketplace,
    title: row.title.slice(0, 40),
    dbCurrent: row.current_price_cents / 100,
    dbRef: row.reference_price_cents / 100,
    dbDrop: row.drop_percent,
    pageMain: page.main || page.firstPrice || page.error || "",
    pagePrev: page.prev || ""
  }));
}
fetcher.stop();
process.exit(0);
