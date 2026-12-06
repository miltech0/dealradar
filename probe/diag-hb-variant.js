// variantList[].images alaninin yapisini gosterir (string mi nesne mi).
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";

const url = process.argv[2] || "https://www.hepsiburada.com/ara?q=telefon&sayfa=1";
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
const fetcher = new EdgeFetcher(dataDir, "hepsiburada");
try {
  await fetcher.start();
  try {
    await fetcher.page.navigate("https://www.hepsiburada.com/");
    await new Promise((r) => setTimeout(r, 2500));
  } catch {}
  await fetcher.page.navigate(url);
  await new Promise((r) => setTimeout(r, 4000));

  const out = await fetcher.page.evaluate(`(() => {
    const pl = window.MORIA && window.MORIA.PRODUCTLIST;
    if (!pl) return { error: "yok" };
    const key = Object.keys(pl)[0];
    const products = pl[key].STATE.data.products;
    const p = products[0];
    const v = (p.variantList || [])[0] || {};
    return {
      imagesType: Array.isArray(v.images) ? "array" : typeof v.images,
      imagesSample: Array.isArray(v.images) ? v.images.slice(0, 2) : v.images,
      listingKeys: Object.keys(v.listing || {}),
      priceInfoKeys: Object.keys((v.listing || {}).priceInfo || {}),
      priceInfo: (v.listing || {}).priceInfo,
      minPrices: (v.listing || {}).minimumPrices,
      // kac urunde fiyat var?
      withPrice: products.filter(x => ((x.variantList||[])[0]||{}).listing?.priceInfo?.price).length,
      total: products.length,
      // isDefault dagilimi
      defaultHit: products.filter(x => (x.variantList||[]).some(y => y.isDefault)).length
    };
  })()`);
  console.log(JSON.stringify(out, null, 2).slice(0, 3000));
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
