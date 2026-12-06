// Regresyon testleri için GERÇEK sayfa parçalarını toplar.
// Kullanım: bun run probe/capture-fixtures.js
//
// Neden: fiyat/ürün ayıklayıcılar canlı DOM'a bağlı ve tasarım değişince
// sessizce bozuluyor. Bu betik gerçek sayfalardan küçük parçalar (ilk birkaç
// ürün kartı, fiyat kutusu, gömülü JSON yükü) indirip test/fixtures altına
// yazar; testler internete çıkmadan bunlarla çalışır.
//
// Ayrı tarayıcı profili kullanır (DealRadar-Probe); canlı uygulamanın
// oturumuna dokunmaz.
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

import { EdgeFetcher } from "../src/scanner.js";
import { MARKETPLACES, DETAIL_PRICE_EXPRESSION, embeddedExpression, extractionExpression } from "../src/marketplaces.js";

const repoRoot = join(import.meta.dir, "..");
const fixtureDir = join(repoRoot, "test", "fixtures");
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
mkdirSync(fixtureDir, { recursive: true });

const write = (name, content) => {
  writeFileSync(join(fixtureDir, name), content, "utf8");
  console.log(`  → test/fixtures/${name} (${(Buffer.byteLength(content) / 1024).toFixed(1)} KB)`);
};
const wrapDocument = (inner, title) => `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><title>${title}</title></head>
<body>
${inner}
</body></html>`;

/**
 * Bir pazaryeri sayfasından test parçası toplar: ayıklama ifadesini canlıda
 * çalıştırır, KAZANAN seçiciyi öğrenir ve o seçicinin ilk kartlarını kaydeder.
 * Kazanan seçiciyi kullanmak şart: kart seçicisi listesinin ilk elemanı
 * (ör. hepsiburada'da carousel kartı) gerçek ürün listesini temsil etmeyebilir.
 */
async function captureDomMarket(definition, url, fileBase, page, waitMs = 3500) {
  await page.navigate(url);
  await new Promise((r) => setTimeout(r, waitMs));
  const raw = await page.evaluate(extractionExpression(definition));
  const parsed = JSON.parse(raw);
  const selector = parsed?.selector || String(definition.selectors.cards).split(",")[0].trim();
  const cards = await page.evaluate(cardsHtml(selector, 4));
  if (!cards || cards.length < 200)
    throw new Error(`${definition.name}: kartlar alınamadı (seçici: ${selector}).`);
  write(`${fileBase}.html`, wrapDocument(cards, `${definition.name} test parçası`));
  write(`${fileBase}.expected.json`, JSON.stringify({ selector, score: parsed?.score ?? 0, raw }, null, 2));
  return { selector, score: parsed?.score ?? 0, width: cards.length };
}
const cardsHtml = (selector, limit = 3) => `(() => {
  const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})].slice(0, ${limit});
  return nodes.map(node => node.outerHTML).join("\\n<!--KART-->\\n");
})()`;

const fetcher = new EdgeFetcher(dataDir, "amazon");
const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

try {
  console.log(`${stamp()} Edge başlatılıyor (ayrı profil: ${dataDir})`);
  await fetcher.start();
  console.log(`${stamp()} Edge hazır, port=${fetcher.port}`);

  // --- 1) Amazon arama sayfası (DOM kazıma yolu) ---
  console.log(`${stamp()} amazon arama sayfası`);
  const amazonInfo = await captureDomMarket(MARKETPLACES.amazon, "https://www.amazon.com.tr/s?k=bluetooth+kulaklik&page=1", "amazon-search", fetcher.page);
  console.log(`     kazanan seçici: ${amazonInfo.selector} (${amazonInfo.score} kart)`);

  // --- 2) Amazon ürün sayfası (fiyat yalnızca DOM'da) ---
  console.log(`${stamp()} amazon ürün sayfası`);
  await fetcher.page.navigate("https://www.amazon.com.tr/dp/B0CDMB5ZQW");
  await new Promise((r) => setTimeout(r, 2500));
  const priceBox = await fetcher.page.evaluate(`(() => {
    // Aynı fiyat iki ayrı kutuda geliyor: corePriceDisplay (offscreen'i BOŞ
    // olabilir) ve corePrice (gerçek metin). İkisini de saklıyoruz, yoksa
    // fixture canlı davranışı yansıtmaz.
    const nodes = [
      document.querySelector("#corePriceDisplay_desktop_feature_div"),
      document.querySelector("#corePrice_feature_div"),
      document.querySelector("#apex-pricetopay-accessibility-label")
    ].filter(Boolean);
    return nodes.map((node) => node.outerHTML).join("\\n");
  })()`);
  const livePrices = await fetcher.page.evaluate(DETAIL_PRICE_EXPRESSION);
  if (!priceBox) throw new Error("Amazon fiyat kutusu bulunamadı.");
  write("amazon-product.html", wrapDocument(`<div id="ppd"><h1 id="title">Test Ürün</h1>${priceBox}</div>`, "Amazon.com.tr : Ürün"));
  write("amazon-product.expected.json", JSON.stringify({ prices: JSON.parse(livePrices) }, null, 2));

  // --- 3) Trendyol: gömülü veri yükü (gerçek JSON) ---
  console.log(`${stamp()} trendyol arama sayfası`);
  await fetcher.page.navigate("https://www.trendyol.com/sr?q=bluetooth%20kulaklik");
  await new Promise((r) => setTimeout(r, 3500));
  const trendyolPayload = await fetcher.page.evaluate(embeddedExpression(MARKETPLACES.trendyol));
  write("trendyol-search.embedded.json", trendyolPayload);

  // --- 4) n11: gömülü veri yükü ---
  console.log(`${stamp()} n11 arama sayfası`);
  await fetcher.page.navigate("https://www.n11.com/arama?q=kulaklik&pg=1");
  await new Promise((r) => setTimeout(r, 3000));
  const n11Payload = await fetcher.page.evaluate(embeddedExpression(MARKETPLACES.n11));
  write("n11-search.embedded.json", n11Payload);

  // --- 5) Hepsiburada: DOM kartları (gömülü veri yok) ---
  console.log(`${stamp()} hepsiburada arama sayfası`);
  const hbInfo = await captureDomMarket(MARKETPLACES.hepsiburada, "https://www.hepsiburada.com/ara?q=bluetooth+kulaklik", "hepsiburada-search", fetcher.page);
  console.log(`     kazanan seçici: ${hbInfo.selector} (${hbInfo.score} kart)`);

  console.log(`${stamp()} TAMAM — parçalar test/fixtures altına yazıldı.`);
} catch (error) {
  console.error(`${stamp()} HATA: ${error?.constructor?.name}: ${error?.message}`);
  process.exitCode = 1;
} finally {
  fetcher.stop();
  process.exit(process.exitCode || 0);
}
