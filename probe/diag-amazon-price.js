// Amazon ürün sayfasında fiyat ifadesinin ne döndürdüğünü ve hangi
// seçicinin tuttuğunu gösterir. Şüpheli fiyatları kovalamak için.
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";
import { DETAIL_PRICE_EXPRESSION } from "../src/marketplaces.js";

const url = process.argv[2];
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
const fetcher = new EdgeFetcher(dataDir, "amazon");
try {
  await fetcher.start();
  await fetcher.page.navigate(url);
  await new Promise((r) => setTimeout(r, 2500));
  const prices = await fetcher.page.evaluate(DETAIL_PRICE_EXPRESSION);
  console.log("ifade:", prices);
  const detail = await fetcher.page.evaluate(`(() => {
    const out = {};
    out.title = (document.querySelector("#productTitle")||{}).textContent?.trim().slice(0,70);
    out.selectors = {};
    for (const sel of [
      "#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price) .a-offscreen",
      "#corePrice_feature_div .a-price:not(.a-text-price) .a-offscreen",
      "#price_inside_buybox",
      "#priceblock_ourprice",
      "#priceblock_dealprice",
      "span.a-price[data-a-color='base'] .a-offscreen",
      "#apex-pricetopay-accessibility-label",
      "#corePriceDisplay_desktop_feature_div .a-price .a-price-whole"
    ]) {
      const nodes = [...document.querySelectorAll(sel)];
      out.selectors[sel] = nodes.slice(0,3).map(n => (n.textContent||"").replace(/\\s+/g," ").trim().slice(0,30));
    }
    return out;
  })()`);
  console.log(JSON.stringify(detail, null, 2));
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
