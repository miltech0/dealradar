// Fırsat doğrulama: verilen ürün URL'lerini gerçek Edge ile açıp
// sayfadaki güncel ve çizili fiyatı okur; DB kaydıyla karşılaştırır.
// Kullanım: bun run probe/verify.js <marketplace> <url1> [url2 ...]
import { mkdirSync } from "fs";
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";

const marketplace = process.argv[2];
const urls = process.argv.slice(3);
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
mkdirSync(dataDir, { recursive: true });

const fetcher = new EdgeFetcher(dataDir, marketplace);
await fetcher.start();
for (const url of urls) {
  try {
    const info = await fetcher.verifiedPrice(url);
    console.log(`URL ${url}\n  → ${JSON.stringify(info)}`);
  } catch (error) {
    console.log(`URL ${url}\n  → HATA ${error?.message}`);
  }
}
fetcher.stop();
process.exit(0);
