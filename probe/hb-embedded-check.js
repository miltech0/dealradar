// Gömülü veri yolunu canlı doğrular: products() kaç ürün, hangi kaynak.
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";

const url = process.argv[2] || "https://www.hepsiburada.com/cep-telefonlari-c-371965?sayfa=1";
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
const fetcher = new EdgeFetcher(dataDir, "hepsiburada");
try {
  await fetcher.start();
  const started = Date.now();
  const products = await fetcher.products(url, "hepsiburada");
  const ms = Date.now() - started;
  console.log(`ürün: ${products.length}  süre: ${ms} ms  kaynak: ${fetcher.lastSource}  seçici: ${fetcher.lastSelector}`);
  for (const p of products.slice(0, 4))
    console.log(`  ${p.externalId} | ${String(p.currentPrice).padStart(9)} TL | eski:${String(p.originalPrice ?? "-").padStart(8)} | ${p.brand || "-"} | ${p.title.slice(0, 48)}`);
  if (products[0]) console.log("görsel:", products[0].imageUrl);
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
