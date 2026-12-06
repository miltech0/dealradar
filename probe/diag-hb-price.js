// PRODUCTLIST urun kaydinin fiyat/alan haritasini cikarir.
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
    if (!pl) return { error: "PRODUCTLIST yok" };
    const key = Object.keys(pl)[0];
    const products = pl[key] && pl[key].STATE && pl[key].STATE.data && pl[key].STATE.data.products;
    if (!Array.isArray(products)) return { error: "products yok", keys: Object.keys(pl[key] || {}) };
    const p = products[0];
    const v = (p.variantList || [])[0] || {};
    // Ic ice fiyat izlerini topla
    const flat = {};
    const walk = (node, path, depth) => {
      if (depth > 5 || node == null) return;
      if (typeof node !== "object") { flat[path] = node; return; }
      if (Array.isArray(node)) { flat[path + "[]"] = "len=" + node.length; return; }
      for (const k of Object.keys(node).slice(0, 40)) walk(node[k], path ? path + "." + k : k, depth + 1);
    };
    walk(v, "variant", 0);
    return {
      count: products.length,
      productKeys: Object.keys(p),
      variantKeys: Object.keys(v),
      priceLike: Object.fromEntries(Object.entries(flat).filter(([k]) => /price|fiyat|amount|value|total/i.test(k)).slice(0, 40))
    };
  })()`);
  console.log(JSON.stringify(out, null, 2).slice(0, 5000));
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
