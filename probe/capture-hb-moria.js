// Hepsiburada MORIA gömülü verisinden kırpılmış gerçek fixture üretir.
// Testler internete çıkmadan çalışsın diye ilk 3 ürünün alanlarını saklar.
import { join } from "path";
import { writeFileSync, mkdirSync } from "fs";
import { EdgeFetcher } from "../src/scanner.js";

const url = process.argv[2] || "https://www.hepsiburada.com/cep-telefonlari-c-371965?sayfa=1";
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
const fetcher = new EdgeFetcher(dataDir, "hepsiburada");
try {
  await fetcher.start();
  await fetcher.page.navigate(url);
  await new Promise((r) => setTimeout(r, 4500));
  const payload = await fetcher.page.evaluate(`(() => {
    const list = window.MORIA && window.MORIA.PRODUCTLIST;
    if (!list) return JSON.stringify({ products: [] });
    let found = [];
    for (const key of Object.keys(list)) {
      const state = list[key] && list[key].STATE;
      const items = state && state.data && state.data.products;
      if (Array.isArray(items) && items.length > found.length) found = items;
    }
    // Sadece testte gereken alanlar: 3 ürün, ilk varyant, fiyat + marka + görsel.
    const trimmed = found.slice(0, 3).map(item => {
      const variants = Array.isArray(item.variantList) ? item.variantList : [];
      const variant = variants.find(entry => entry.isDefault) || variants[0] || {};
      return {
        productId: item.productId,
        brand: item.brand,
        variantList: [{
          sku: variant.sku,
          name: variant.name,
          url: variant.url,
          isDefault: true,
          images: (variant.images || []).slice(0, 1),
          listing: { priceInfo: (variant.listing || {}).priceInfo || {} }
        }]
      };
    });
    return JSON.stringify({ totalInPage: found.length, products: trimmed });
  })()`);
  const parsed = JSON.parse(payload);
  const dir = join(process.cwd(), "test", "fixtures");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "hepsiburada-moria.json"), JSON.stringify(parsed, null, 2), "utf8");
  console.log("kaydedildi: hepsiburada-moria.json —", parsed.products.length, "ürün (sayfada", parsed.totalInPage, ")");
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
