// Hepsiburada sayfasinin HTML kaynagini tarayicidan alip gomulu veriyi arar.
// curl 403 yiyor (bot korumasi); gercek tarayici ile ayni sayfayi inceliyoruz.
import { join } from "path";
import { writeFileSync } from "fs";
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

  const html = await fetcher.page.evaluate("document.documentElement.outerHTML");
  writeFileSync(join(process.env.TMPDIR, "hb-live.html"), html, "utf8");
  console.log("HTML:", html.length, "bayt");

  const probe = await fetcher.page.evaluate(`(() => {
    const out = {};
    const names = ["__NEXT_DATA__","__PRELOADED_STATE__","__INITIAL_STATE__","__PRODUCT_DETAIL_DATA__",
      "__SEARCH_RESULT__","__HB_STATE__","__APP_STATE__","__NUXT__","__APOLLO_STATE__","__REDUX_STATE__"];
    for (const name of names) out[name] = typeof window[name] === "object" && window[name] ? Object.keys(window[name]).slice(0,8) : null;
    out.productArrays = [];
    for (const key of Object.keys(window)) {
      try {
        const v = window[key];
        if (!v || typeof v !== "object" || Array.isArray(v)) continue;
        for (const sub of Object.keys(v).slice(0, 40)) {
          const s = v[sub];
          if (Array.isArray(s) && s.length > 10 && s[0] && typeof s[0] === "object") {
            const keys = Object.keys(s[0]).slice(0, 14);
            if (keys.some(k => /price|product|title|name|sku/i.test(k)))
              out.productArrays.push({ path: key + "." + sub, length: s.length, keys });
          }
        }
      } catch {}
    }
    out.scripts = [];
    for (const node of document.querySelectorAll("script")) {
      const text = node.textContent || "";
      if (text.length < 3000) continue;
      const hits = ["productListContent","productName","price","itemListElement","sku","__PRODUCT"]
        .filter(m => text.includes(m));
      if (hits.length >= 2)
        out.scripts.push({ id: node.id || "", type: node.getAttribute("type") || "", length: text.length, hits, head: text.slice(0, 160) });
    }
    out.ldJson = [...document.querySelectorAll("script[type='application/ld+json']")].map(n => {
      try { const d = JSON.parse(n.textContent); return { atType: d["@type"], count: Array.isArray(d.itemListElement) ? d.itemListElement.length : null }; } catch { return { error: true }; }
    });
    out.cards = document.querySelectorAll("li[class*='productListContent']").length;
    return out;
  })()`);
  console.log(JSON.stringify(probe, null, 2).slice(0, 4000));
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
