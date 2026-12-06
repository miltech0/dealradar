// Hepsiburada arama/kategori sayfasinda hangi gomulu veri nesneleri var?
// Sayfa global'lerini tarar, icinde urun dizisi olanlari raporlar.
import { join } from "path";
import { EdgeFetcher } from "../src/scanner.js";

const url = process.argv[2] || "https://www.hepsiburada.com/ara?q=telefon&sayfa=1";
const dataDir = join(process.env.LOCALAPPDATA || ".", "DealRadar-Probe");
const fetcher = new EdgeFetcher(dataDir, "hepsiburada");
try {
  await fetcher.start();
  // Isinma turu: soguk profil dogrudan arama sayfasinda 403 yiyor.
  try {
    await fetcher.page.navigate("https://www.hepsiburada.com/");
    await new Promise((r) => setTimeout(r, 2500));
  } catch {}
  await fetcher.page.navigate(url);
  await new Promise((r) => setTimeout(r, 3500));
  const report = await fetcher.page.evaluate(`(() => {
    const out = { title: document.title, url: location.href, globals: [], scripts: [] };
    // 1) window uzerindeki kendi tanimladigimiz anahtarlar
    for (const key of Object.keys(window)) {
      try {
        const value = window[key];
        if (!value || typeof value !== "object") continue;
        const shape = Object.keys(value).slice(0, 12);
        out.globals.push({ key, keys: shape });
      } catch {}
    }
    // 2) script etiketleri icinde urun benzeri JSON
    for (const node of document.querySelectorAll("script")) {
      const text = node.textContent || "";
      if (text.length < 2000) continue;
      const type = node.getAttribute("type") || "";
      const id = node.id || "";
      const hits = [];
      for (const marker of ["__PRODUCT", "products", "productList", "itemListElement", "application/ld+json", "window.__", "initialState"]) {
        if (text.includes(marker)) hits.push(marker);
      }
      if (hits.length)
        out.scripts.push({ id, type, length: text.length, hits, head: text.slice(0, 200) });
    }
    // 3) JSON-LD icerigi
    out.ld = [];
    for (const node of document.querySelectorAll("script[type='application/ld+json']")) {
      try {
        const data = JSON.parse(node.textContent);
        out.ld.push({ atType: data["@type"] || null, keys: Object.keys(data).slice(0, 10), count: Array.isArray(data.itemListElement) ? data.itemListElement.length : null });
      } catch {}
    }
    // 4) kart sayisi (referans)
    out.cards = document.querySelectorAll("li[class*='productListContent'], div[data-test-id='product-card']").length;
    return out;
  })()`);
  console.log(JSON.stringify(report, null, 2).slice(0, 6000));
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
