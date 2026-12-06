// window.MORIA.PRODUCTLIST yapisini cozer: kac urun, hangi alanlar, fiyat nerede.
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

  const report = await fetcher.page.evaluate(`(() => {
    const out = { exists: !!window.MORIA, keys: [], paths: [] };
    if (!window.MORIA) return out;
    out.keys = Object.keys(window.MORIA);
    const pl = window.MORIA.PRODUCTLIST;
    if (!pl) return out;
    out.plType = Array.isArray(pl) ? "array" : typeof pl;
    out.plKeys = Array.isArray(pl) ? null : Object.keys(pl).slice(0, 20);
    // Derinlemesine: urun dizisi nerede?
    const walk = (node, path, depth) => {
      if (depth > 4 || !node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        if (node.length > 5 && node[0] && typeof node[0] === "object") {
          const keys = Object.keys(node[0]).slice(0, 18);
          if (keys.some(k => /price|title|name|sku|brand/i.test(k)))
            out.paths.push({ path, length: node.length, keys });
        }
        return;
      }
      for (const key of Object.keys(node).slice(0, 30)) {
        try { walk(node[key], path ? path + "." + key : key, depth + 1); } catch {}
      }
    };
    walk(pl, "MORIA.PRODUCTLIST", 0);
    return out;
  })()`);
  console.log(JSON.stringify(report, null, 2).slice(0, 5000));

  // Bulunan ilk urun dizisinden ornek kayit
  const sample = await fetcher.page.evaluate(`(() => {
    const walk = (node, depth) => {
      if (depth > 4 || !node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        if (node.length > 5 && node[0] && typeof node[0] === "object") {
          const keys = Object.keys(node[0]);
          if (keys.some(k => /price|title|name|sku|brand/i.test(k))) return node;
        }
        return null;
      }
      for (const key of Object.keys(node).slice(0, 30)) {
        try { const found = walk(node[key], depth + 1); if (found) return found; } catch {}
      }
      return null;
    };
    const list = walk(window.MORIA && window.MORIA.PRODUCTLIST, 0);
    if (!list) return null;
    return { count: list.length, first: list[0], second: list[1] };
  })()`);
  if (sample) {
    console.log("=== ORNEK (" + sample.count + " urun) ===");
    console.log(JSON.stringify(sample.first, null, 2).slice(0, 3000));
  }
} catch (error) {
  console.error("HATA:", error?.message);
} finally {
  fetcher.stop();
  process.exit(0);
}
