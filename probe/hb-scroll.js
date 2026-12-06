// Gomulu veri kaydirma sonrasi buyuyor mu? MORIA durumunda sayfalama var mi?
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";

const url = process.argv[2] || "https://www.hepsiburada.com/cep-telefonlari-c-371965?sayfa=1";
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
const fetcher = new EdgeFetcher(dataDir, "hepsiburada");
const read = async () => fetcher.page.evaluate(`(() => {
  const list = window.MORIA && window.MORIA.PRODUCTLIST;
  if (!list) return { keys: [], counts: {}, meta: {} };
  const counts = {}, meta = {};
  for (const key of Object.keys(list)) {
    const state = list[key] && list[key].STATE;
    const data = state && state.data;
    const items = data && data.products;
    counts[key] = Array.isArray(items) ? items.length : null;
    if (data) meta[key] = { dataKeys: Object.keys(data).slice(0, 12), totalCount: data.totalCount ?? data.total ?? null, hasMore: data.hasMore ?? null };
  }
  return { keys: Object.keys(list), counts, meta, cards: document.querySelectorAll("li[class*='productListContent'],div[class*='productCardRoot']").length };
})()`);
try {
  await fetcher.start();
  await fetcher.page.navigate(url);
  await new Promise((r) => setTimeout(r, 4500));
  console.log("ilk yükleme:", JSON.stringify(await read()));

  for (let i = 1; i <= 3; i++) {
    await fetcher.page.evaluate("window.scrollTo(0, document.body.scrollHeight)");
    await new Promise((r) => setTimeout(r, 3000));
    console.log(`kaydırma ${i}:`, JSON.stringify(await read()));
  }
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
