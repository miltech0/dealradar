// Ayni sayfada gomulu veri ve DOM kazima karsilastirmasi: urun sayisi + sure.
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";
import { MARKETPLACES, parseEmbedded, embeddedExpression, parseExtraction, extractionExpression } from "../src/marketplaces.js";

const url = process.argv[2] || "https://www.hepsiburada.com/cep-telefonlari-c-371965?sayfa=1";
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
const fetcher = new EdgeFetcher(dataDir, "hepsiburada");
try {
  await fetcher.start();
  // Isinma + sayfa yukleme bir kez
  await fetcher.page.navigate(url);
  await new Promise((r) => setTimeout(r, 4500));
  await fetcher.page.evaluate("window.scrollTo(0, Math.max(document.body.scrollHeight * 0.45, 1800))");
  await new Promise((r) => setTimeout(r, 2500));

  const definition = MARKETPLACES.hepsiburada;

  let t = Date.now();
  const embedded = parseEmbedded(await fetcher.page.evaluate(embeddedExpression(definition)), "hepsiburada");
  const embeddedMs = Date.now() - t;

  t = Date.now();
  const extracted = parseExtraction(await fetcher.page.evaluate(extractionExpression(definition)), "hepsiburada");
  const domMs = Date.now() - t;

  console.log(`gömülü: ${embedded.products.length} ürün, ${embeddedMs} ms`);
  console.log(`DOM   : ${extracted.products.length} ürün, ${domMs} ms (seçici: ${extracted.selector})`);

  const embeddedIds = new Set(embedded.products.map((p) => p.externalId));
  const domIds = new Set(extracted.products.map((p) => p.externalId));
  const onlyDom = [...domIds].filter((id) => !embeddedIds.has(id));
  const onlyEmb = [...embeddedIds].filter((id) => !domIds.has(id));
  console.log(`ortak: ${[...embeddedIds].filter((id) => domIds.has(id)).length}`);
  console.log(`sadece DOM: ${onlyDom.length} → ${onlyDom.slice(0, 5).join(", ")}`);
  console.log(`sadece gömülü: ${onlyEmb.length} → ${onlyEmb.slice(0, 5).join(", ")}`);

  // Fiyat tutarliligi: ortak ID'lerde fiyatlar ayni mi?
  const domMap = new Map(extracted.products.map((p) => [p.externalId, p]));
  let mismatch = 0;
  for (const p of embedded.products) {
    const other = domMap.get(p.externalId);
    if (other && Math.abs(other.currentPrice - p.currentPrice) > 0.01) mismatch++;
  }
  console.log(`fiyatı uyuşmayan ortak ürün: ${mismatch}`);
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
