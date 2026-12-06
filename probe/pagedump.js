// Ürün sayfasındaki tüm fiyat metinlerini döker (çizili/eski fiyat dahil).
// Kullanım: bun run probe/pagedump.js <marketplace> <url>
import { mkdirSync } from "fs";
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";

const marketplace = process.argv[2];
const url = process.argv[3];
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
mkdirSync(dataDir, { recursive: true });

const fetcher = new EdgeFetcher(dataDir, marketplace);
await fetcher.start();
await fetcher.page.navigate(url, { light: false });
const expr = `JSON.stringify((() => {
  const out = [];
  document.querySelectorAll("[data-test-id*='price'],[data-testid*='price'],del,s,.price,[class*='price']").forEach(el => {
    const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
    if (t && t.length < 60) out.push((el.getAttribute("data-test-id") || el.getAttribute("data-testid") || el.tagName) + " :: " + t);
  });
  return [...new Set(out)].slice(0, 25);
})())`;
console.log(await fetcher.page.evaluate(expr));
const jsonld = await fetcher.page.evaluate(`JSON.stringify([...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent.slice(0,400)))`);
console.log("LD:", jsonld);
fetcher.stop();
process.exit(0);
