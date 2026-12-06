// Geçici tanı aracı: tek pazaryeri/tek URL taramasını adım adım zamanlar.
// Kullanım: bun run probe.js <marketplace> <url> [dataDir]
import { mkdirSync } from "fs";
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";

const marketplace = process.argv[2] || "n11";
const url = process.argv[3] || "https://www.n11.com/arama?q=kulaklik&pg=1";
const dataDir = process.argv[4] || join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
mkdirSync(dataDir, { recursive: true });

const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

const fetcher = new EdgeFetcher(dataDir, marketplace);
globalThis.setTimeout(() => {
  console.log(`${stamp()} ZAMAN AŞIMI: tarama 180 sn içinde bitmedi; kilitlenme doğrulandı.`);
  process.exit(0);
}, 180000);

try {
  console.log(`${stamp()} Edge başlatılıyor (${marketplace})`);
  await fetcher.start();
  console.log(`${stamp()} Edge hazır, port=${fetcher.port}`);
  const products = await fetcher.products(url, marketplace);
  console.log(`${stamp()} TAMAM: ${products.length} ürün, kaynak=${fetcher.lastSource}, seçici=${fetcher.lastSelector}`);
  for (const p of products.slice(0, 3))
    console.log(`   • ${p.title.slice(0, 60)} — ${p.currentPrice} TL (eski: ${p.originalPrice ?? "-"}) id=${p.externalId}`);
} catch (error) {
  console.log(`${stamp()} HATA: ${error?.constructor?.name}: ${error?.message}`);
} finally {
  fetcher.stop();
  process.exit(0);
}
