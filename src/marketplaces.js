// DealRadar — pazaryeri tanimlari, fiyat ayristirma, arama kategorileri.
// v0.10.2 bundle'indan cikarildi.
//
// ONEMLI: Pazaryeri HTML yapisi degisirse SADECE bu dosyadaki
// MARKETPLACES.*.selectors alanlari guncellenir. Is mantigina dokunmak gerekmez.

import { createHash } from "crypto";

export function searchSeeds(marketplace) {
  return ELECTRONICS_TOPICS.map(([key, query, maxPages]) => ({
    key: `arama-${key}`,
    template: SEARCH_TEMPLATES[marketplace].replace("{query}", encodeURIComponent(query)),
    maxPages
  }));
}
export function parseSinglePriceToken(value) {
  const token = value.replace(/\s+/g, "");
  if (!/^\d[\d.,]*$/.test(token))
    return null;
  const lastComma = token.lastIndexOf(",");
  const lastDot = token.lastIndexOf(".");
  let normalized = token;
  if (lastComma >= 0 && lastDot >= 0) {
    const decimalSeparator = lastComma > lastDot ? "," : ".";
    const thousandsSeparator = decimalSeparator === "," ? "." : ",";
    const decimalIndex = token.lastIndexOf(decimalSeparator);
    const integerPart = token.slice(0, decimalIndex);
    const decimalPart = token.slice(decimalIndex + 1);
    const escapedThousands = thousandsSeparator === "." ? "\\." : ",";
    const integerPattern = new RegExp(`^(?:\\d+|\\d{1,3}(?:${escapedThousands}\\d{3})+)$`);
    if (!integerPattern.test(integerPart) || !/^\d{1,2}$/.test(decimalPart))
      return null;
    normalized = `${integerPart.replaceAll(thousandsSeparator, "")}.${decimalPart}`;
  } else {
    const separator = lastComma >= 0 ? "," : lastDot >= 0 ? "." : "";
    if (separator) {
      const parts = token.split(separator);
      if (parts.some((part) => !part))
        return null;
      if (parts.length === 2 && parts[1].length <= 2) {
        normalized = `${parts[0]}.${parts[1]}`;
      } else if (parts.slice(1).every((part) => part.length === 3) && parts[0].length >= 1 && parts[0].length <= 3) {
        normalized = parts.join("");
      } else {
        return null;
      }
    }
  }
  const result = Number(normalized);
  return Number.isFinite(result) && result > 0 && result <= MAX_REASONABLE_PRICE_TRY ? result : null;
}
export function parsePrice(value) {
  const text = String(value || "").replace(/\u00a0/g, " ").trim();
  if (!text)
    return null;
  const currencyTokens = [];
  const afterAmount = /(\d[\d.,]*)\s*(?:TL|TRY|\u20BA)/gi;
  const beforeAmount = /(?:\u20BA|TRY)\s*(\d[\d.,]*)/gi;
  for (const match of text.matchAll(afterAmount))
    currencyTokens.push(match[1]);
  for (const match of text.matchAll(beforeAmount))
    currencyTokens.push(match[1]);
  const rawTokens = currencyTokens.length ? currencyTokens : text.match(/\d[\d.,]*/g) || [];
  const parsed = rawTokens.map(parseSinglePriceToken).filter((item) => item !== null);
  const unique = [...new Set(parsed)];
  return unique.length === 1 ? unique[0] : null;
}
export function stableId(url, preferred) {
  return preferred || createHash("sha256").update(url).digest("hex").slice(0, 24);
}
/**
 * Adres iç ağa / yerel makineye mi bakıyor?
 *
 * Ürün adresleri sayfadan gelir; bir satıcı kartına `http://127.0.0.1:53245/`
 * veya `http://192.168.1.1/` koyabilir. Böyle bir adres veritabanına girerse
 * hem kazıyıcı hem arayüzdeki "Aç" düğmesi iç ağa istek atar. Bu yüzden ürün
 * kaydı aşamasında elenir (asıl gezinme kapısı: scanner.productUrlAllowed).
 */
export function isInternalHost(url) {
  let host;
  try {
    host = new URL(String(url || "")).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return true;
  }
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127);
  }
  // IPv6: ::1, fc00::/7 (unique local), fe80::/10 (link local)
  return host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
}

export function normalizeProducts(raw, marketplace) {
  const seen = new Set;
  const seenUrls = new Set;
  const products = [];
  for (const item of raw) {
    let url = String(item.url || "").split("#")[0].split("?")[0];
    const title = String(item.title || "").replace(/\s+/g, " ").trim();
    const price = parsePrice(String(item.price || ""));
    if (!url.startsWith("http") || !title || !price)
      continue;
    // İç ağ / yerel adres kabul etme (SSRF savunması, ürün kaydı aşaması).
    if (isInternalHost(url))
      continue;
    let preferred;
    if (marketplace === "amazon") {
      preferred = String(item.asin || "").match(/^[A-Z0-9]{10}$/i)?.[0]?.toUpperCase();
      // Sponsorlu kartlar reklam yonlendirme URL'si tasir (sponsored-ads.../clk).
      // ASIN varsa kalici urun adresine cevrilir; yoksa urun atlanir, cunku
      // o adresten fiyat gecmisi okunamaz.
      if (preferred)
        url = `https://www.amazon.com.tr/dp/${preferred}`;
      else if (!/\/dp\/|\/gp\/product\//i.test(url))
        continue;
    }
    if (marketplace === "trendyol")
      preferred = url.match(/-p-(\d+)/i)?.[1];
    if (marketplace === "hepsiburada")
      // Hepsiburada ürün adresi `...-p-HBC000015S2NV` biçiminde. Eski desen
      // `-p-` arıyordu ama gerçek adresler `-pm-` taşıyor: hiç eşleşmiyordu,
      // kimlik URL karmasına düşüyordu. DOM kartında `sku` yokken gömülü veri
      // `HBCV…` verdiği için aynı ürün iki farklı kimlikle kaydediliyor ve
      // bildirim iki kez gidiyordu. Artık kimlik her iki yolda da URL'den gelir.
      preferred = url.match(/-p(?:m)?-([A-Z0-9]+)/i)?.[1]?.toUpperCase();
    if (marketplace === "n11")
      preferred = url.match(/-P(\d+)/i)?.[1] || url.match(/-(\d{5,})(?:\/)?$/)?.[1];
    // Gömülü kaynak kimliği URL'den daha güvenilirdir (varyant/parametre kaymaz).
    const embeddedId = String(item.sku || item.contentId || item.productId || "").trim();
    const externalId = stableId(url, preferred || embeddedId);
    const key = `${marketplace}:${externalId}`;
    if (seen.has(key))
      continue;
    seen.add(key);
    // Güvenlik ağı: kimlik tutmasa bile aynı adres iki kez sayılmasın. Bir
    // pazaryeri kartında kimlik alanı boş, gömülü veride doluysa eskiden aynı
    // ürün iki kayıt oluyor ve iki bildirim gidiyordu.
    const urlKey = `${marketplace}:${url}`;
    if (seenUrls.has(urlKey))
      continue;
    seenUrls.add(urlKey);
    const old = parsePrice(String(item.oldPrice || ""));
    products.push({
      marketplace,
      externalId,
      title,
      url,
      currentPrice: price,
      originalPrice: old && old > price && old <= price * 3 ? old : undefined,
      imageUrl: item.imageUrl ? String(item.imageUrl) : undefined,
      // Ürün eşleştirme (item 5) bu iki alanı kullanır.
      brand: item.brand ? String(item.brand).trim() : undefined,
      sku: embeddedId || undefined
    });
  }
  return products;
}
/**
 * Gömülü kaynak ifadesinin çıktısını normalleştirir: { items, source }.
 */
export function parseEmbedded(serialized, marketplace) {
  let payload = null;
  try {
    payload = JSON.parse(String(serialized || "{}"));
  } catch {
    payload = null;
  }
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return {
    products: normalizeProducts(items, marketplace),
    source: String(payload?.source || ""),
    error: payload?.error ? String(payload.error) : ""
  };
}

/**
 * Gömülü kaynak ifadesi: pazaryerinin sayfaya bastığı yapısal veriyi
 * (window.__*__PROPS, window.model gibi) okur. DOM kazımadan ~10 kat hızlıdır,
 * seçici kırılganlığı yoktur ve marka/ürün kimliği gibi ek alanlar verir.
 *
 * `definition.embedded` yoksa ifade boş liste döndürür ve çağıran DOM'a düşer.
 * Biçim: { pick: "ifade", map: "item => ({...})" } — ikisi de sayfada çalışır.
 */
export function embeddedExpression(definition) {
  const embedded = definition.embedded;
  if (!embedded?.pick)
    return `JSON.stringify({ items: [], source: "" })`;
  const pick = embedded.pick;
  const map = embedded.map || "item => ({})";
  return `JSON.stringify((() => {
    try {
      const raw = (${pick}) || [];
      if (!Array.isArray(raw) || !raw.length) return { items: [], source: ${JSON.stringify(embedded.label || definition.name)} };
      const toAbsolute = value => {
        const text = String(value || "");
        if (!text) return "";
        try { return new URL(text, location.origin).href; } catch { return ""; }
      };
      const mapItem = ${map};
      const items = raw.map(item => {
        try {
          const mapped = mapItem(item) || {};
          return {
            title: mapped.title || "",
            url: toAbsolute(mapped.url),
            price: mapped.price == null ? "" : String(mapped.price),
            oldPrice: mapped.oldPrice == null ? "" : String(mapped.oldPrice),
            imageUrl: mapped.imageUrl || "",
            brand: mapped.brand || "",
            sku: mapped.sku == null ? "" : String(mapped.sku),
            contentId: mapped.contentId == null ? "" : String(mapped.contentId)
          };
        } catch { return null; }
      }).filter(Boolean);
      return { items, source: ${JSON.stringify(embedded.label || definition.name)} };
    } catch (error) {
      return { items: [], source: "", error: String(error && error.message || error) };
    }
  })())`;
}

export function extractionExpression(definition) {
  const config = JSON.stringify(definition.selectors);
  const marketplace = JSON.stringify(definition.name);
  return `JSON.stringify((() => {
    const cfg = ${config};
    const market = ${marketplace};
    const one = (root, selector) => { try { return root.querySelector(selector); } catch { return null; } };
    const txt = node => node ? (node.innerText || node.textContent || "").replace(/\\s+/g, " ").trim() : "";
    const fromCard = card => {
      const link = one(card, cfg.links) || (card.matches && card.matches("a[href]") ? card : null);
      const titleNode = one(card, cfg.titles);
      const priceNode = one(card, cfg.prices);
      const oldNode = one(card, cfg.oldPrices);
      const image = one(card, cfg.images);
      const href = link && link.getAttribute("href");
      return {
        title: txt(titleNode) || (link && link.getAttribute("title")) || "",
        url: href ? new URL(href, location.href).href : "",
        price: txt(priceNode),
        oldPrice: txt(oldNode),
        imageUrl: image ? (image.getAttribute("src") || image.getAttribute("data-src") || image.getAttribute("data-original") || "") : "",
        asin: market === "amazon" ? (card.getAttribute("data-asin") || "") : ""
      };
    };
    // Kendini onaran seçiciler: kart seçicisi listesinin tamamı denenir ve
    // en çok geçerli kart (link + başlık + fiyat) döndüren kazanır. Bir
    // pazaryeri sınıf adını değiştirdiğinde tarama ölmez, sadece hangi
    // seçicinin kazandığı raporlanır.
    const candidateSelectors = String(cfg.cards).split(",").map(item => item.trim()).filter(Boolean);
    let bestSelector = "", bestNodes = [], bestScore = -1;
    for (const selector of candidateSelectors) {
      let nodes = [];
      try { nodes = [...document.querySelectorAll(selector)]; } catch { continue; }
      if (!nodes.length) continue;
      let score = 0;
      for (const node of nodes) {
        const card = fromCard(node);
        if (card.url && card.title && card.price) score++;
      }
      if (score > bestScore) { bestScore = score; bestSelector = selector; bestNodes = nodes; }
    }
    const primary = bestNodes.map(fromCard);
    const primaryValid = primary.filter(item => item.url && item.title && item.price).length;
    // Birincil seçici yeterli kart bulamadıysa (pazaryeri tasarımı değişti)
    // bağlantı tabanlı yedek tarama HER pazaryeri için devreye girer.
    if (primaryValid >= 5) return { selector: bestSelector, score: primaryValid, items: primary };

    const productLinkSelector = "a[href*='/urun/'],a[href*='-P']";
    const fallback = [];
    const used = new Set();
    for (const link of document.querySelectorAll(productLinkSelector)) {
      const href = link.getAttribute("href");
      if (!href) continue;
      const url = new URL(href, location.href).href;
      if (used.has(url)) continue;
      let card = link.closest("article,li,[class*='productCard'],[class*='ProductCard'],[class*='product-item'],[class*='productItem']");
      if (!card) {
        let candidate = link;
        for (let depth = 0; depth < 7 && candidate.parentElement; depth++) {
          candidate = candidate.parentElement;
          const body = txt(candidate);
          const links = candidate.querySelectorAll(productLinkSelector).length;
          if (/\\d[\\d.]*([,]\\d{2})?\\s*TL/i.test(body) && links <= 4 && body.length < 2600) { card = candidate; break; }
        }
      }
      if (!card) continue;
      const titleNode = one(card, cfg.titles);
      const image = one(card, cfg.images);
      const title = txt(titleNode) || txt(link) || link.getAttribute("aria-label") || link.getAttribute("title") || (image && image.getAttribute("alt")) || "";
      const priceTexts = [...card.querySelectorAll("[class*='price'],[class*='Price'],ins,del,strong,span,p")]
        .flatMap(node => txt(node).match(/\\d[\\d.]*(?:[,]\\d{2})?\\s*TL/gi) || []);
      const uniquePrices = [...new Set(priceTexts)];
      if (!title || !uniquePrices.length) continue;
      used.add(url);
      fallback.push({
        title,
        url,
        price: uniquePrices[uniquePrices.length - 1],
        oldPrice: uniquePrices.length > 1 ? uniquePrices[0] : "",
        imageUrl: image ? (image.getAttribute("src") || image.getAttribute("data-src") || image.getAttribute("data-original") || "") : "",
        asin: ""
      });
    }
    return { selector: bestSelector, score: primaryValid, items: primary.concat(fallback) };
  })())`;
}

/**
 * Ayıklama ifadesinin döndürdüğü JSON'u normalleştirir.
 * Yeni biçim: { selector, score, items }. Eski biçim (dizi) da desteklenir.
 */
export function parseExtraction(serialized, marketplace) {
  let payload = null;
  try {
    payload = JSON.parse(String(serialized || "{}"));
  } catch {
    payload = null;
  }
  const items = Array.isArray(payload) ? payload : Array.isArray(payload?.items) ? payload.items : [];
  const selector = Array.isArray(payload) ? "" : String(payload?.selector || "");
  const score = Array.isArray(payload) ? items.length : Number(payload?.score || 0);
  return { products: normalizeProducts(items, marketplace), selector, score };
}

/**
 * Aynı ürünün DOM ve gömülü kayıtlarını birleştirir.
 *
 * Bazı pazaryerlerinde gömülü veri sayfanın yalnızca ilk partisini tutar
 * (Hepsiburada'da 36 ürün) ama sonsuz kaydırma DOM'a daha fazla kart ekler
 * (aynı sayfada 72+ kart). Bu yüzden kapsam DOM'dan alınır: gömülü kayıt
 * yalnızca DOM'un boş bıraktığı alanları (marka, eski fiyat, görsel) doldurur.
 * DOM tamamen çökerse gömülü kayıtlar tek başına listeyi ayakta tutar.
 */
export function mergeProductDetails(primary, enrichment) {
  if (!enrichment.length) return primary;
  // Kimlik alanı iki tarafta da tutmazsa (DOM kartında sku yok, gömülü veride
  // var) aynı ürün iki kayıt olarak ekleniyordu. Adres kimlikten daha güvenilir
  // bir eşleşme anahtarıdır; birleştirme önce kimlikle, o tutmazsa adresle eşler.
  const byId = new Map();
  const byUrl = new Map();
  for (const item of enrichment) {
    if (item.externalId) byId.set(item.externalId, item);
    if (item.url) byUrl.set(item.url, item);
  }
  const seen = new Set();
  const seenUrls = new Set();
  const merged = primary.map((item) => {
    seen.add(item.externalId);
    if (item.url) seenUrls.add(item.url);
    const extra = byId.get(item.externalId) || (item.url ? byUrl.get(item.url) : undefined);
    if (!extra) return item;
    return {
      ...extra,
      ...item,
      // DOM fiyatı ekranda görünen fiyattır; gömülü fiyat yalnızca DOM boşsa devreye girer.
      currentPrice: item.currentPrice || extra.currentPrice,
      originalPrice: item.originalPrice || extra.originalPrice,
      imageUrl: item.imageUrl || extra.imageUrl,
      brand: item.brand || extra.brand
    };
  });
  // DOM'da hiç görünmeyen gömülü kayıt da eklenir ki kapsam kaybı olmasın —
  // ama aynı adres zaten listede varsa eklenmez.
  for (const item of enrichment) {
    if (!item.externalId) continue;
    if (seen.has(item.externalId)) continue;
    if (item.url && seenUrls.has(item.url)) continue;
    merged.push(item);
  }
  return merged;
}

export const MAX_REASONABLE_PRICE_TRY = 1e7;
export const DETAIL_PRICE_EXPRESSION = `JSON.stringify((() => {
  const prices = [];
  const visit = value => {
    if (!value) return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (typeof value !== "object") return;
    if (value.offers) visit(value.offers);
    if (value["@graph"]) visit(value["@graph"]);
    if (value.price != null) prices.push(String(value.price));
    else if (value.lowPrice != null) prices.push(String(value.lowPrice));
  };
  for (const script of document.querySelectorAll("script[type='application/ld+json']")) {
    try { visit(JSON.parse(script.textContent || "")); } catch {}
  }
  for (const selector of ["meta[itemprop='price']", "meta[property='product:price:amount']", "[data-testid='price-current-price']"]) {
    const node = document.querySelector(selector);
    if (node) prices.push(node.getAttribute("content") || node.textContent || "");
  }
  // Amazon urun sayfalarinda JSON-LD / price meta hic gelmiyor; fiyat yalnizca
  // DOM'da. Satir ustu (eski) fiyati dislayan :not(.a-text-price) ile yalnizca
  // guncel fiyat kutulari okunur.
  //
  // ONEMLI: genel bir "span.a-price .a-offscreen" yedegi KULLANILMAZ. Fiyat
  // kutusu bos oldugunda (urun satista degil, konum secilmemis) o secki
  // sayfadaki ALAKASIZ fiyatlari topluyordu: Redmi 15C icin 312,50 TL gibi
  // (gercek fiyat 16.200 TL). Yanlis fiyat, fiyat yoklugundan daha kotudur.
  if (!prices.length) {
    for (const selector of [
      "#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price) .a-offscreen",
      "#corePrice_feature_div .a-price:not(.a-text-price) .a-offscreen",
      "#price_inside_buybox",
      "#priceblock_ourprice",
      "#priceblock_dealprice",
      // Amazon bazi varyantlarda .a-offscreen'i BOS birakip fiyati
      // .a-price-whole/.a-price-fraction icinde veriyor; erisilebilirlik
      // etiketi temiz metin tasir ("1.449,00 TL").
      "#apex-pricetopay-accessibility-label",
      // Yalnizca satin alma kutusuna kapsamli son yedek.
      "#buybox .a-price:not(.a-text-price) .a-offscreen",
      "#tp_price_block_total_price_ww .a-offscreen"
    ]) {
      const node = document.querySelector(selector);
      const text = node ? (node.textContent || "").trim() : "";
      if (text) { prices.push(text); break; }
    }
  }
  return prices;
})())`;

  export const ELECTRONICS_TOPICS = [
  ["cep-telefonu", "cep telefonu", 25],
  ["laptop", "laptop", 25],
  ["masaustu-bilgisayar", "masa\xFCst\xFC bilgisayar", 18],
  ["tablet", "tablet", 20],
  ["televizyon", "televizyon", 25],
  ["monitor", "monit\xF6r", 22],
  ["ekran-karti", "ekran kart\u0131", 18],
  ["islemci", "i\u015Flemci", 16],
  ["anakart", "anakart", 16],
  ["ram", "ram bellek", 16],
  ["ssd", "ssd", 18],
  ["hard-disk", "hard disk", 14],
  ["power-supply", "power supply", 14],
  ["bilgisayar-kasasi", "bilgisayar kasas\u0131", 14],
  ["islemci-sogutucu", "i\u015Flemci so\u011Futucu", 12],
  ["klavye", "klavye", 18],
  ["mouse", "mouse", 18],
  ["oyuncu-kulakligi", "oyuncu kulakl\u0131\u011F\u0131", 16],
  ["webcam", "webcam", 12],
  ["mikrofon", "mikrofon", 12],
  ["yazici", "yaz\u0131c\u0131", 18],
  ["projeksiyon", "projeksiyon cihaz\u0131", 14],
  ["modem-router", "modem router", 14],
  ["network-switch", "network switch", 10],
  ["nas", "nas depolama", 10],
  ["ups", "kesintisiz g\xFC\xE7 kayna\u011F\u0131 ups", 10],
  ["oyun-konsolu", "oyun konsolu", 15],
  ["sanal-gerceklik", "sanal ger\xE7eklik g\xF6zl\xFC\u011F\xFC", 10],
  ["akilli-saat", "ak\u0131ll\u0131 saat", 18],
  ["bluetooth-kulaklik", "bluetooth kulakl\u0131k", 20],
  ["hoparlor", "bluetooth hoparl\xF6r", 16],
  ["soundbar", "soundbar", 14],
  ["fotograf-makinesi", "foto\u011Fraf makinesi", 14],
  ["video-kamera", "video kamera", 10],
  ["aksiyon-kamerasi", "aksiyon kameras\u0131", 10],
  ["drone", "drone", 12],
  ["guvenlik-kamerasi", "g\xFCvenlik kameras\u0131", 14],
  ["akilli-ev", "ak\u0131ll\u0131 ev sistemi", 12],
  ["robot-supurge", "robot s\xFCp\xFCrge", 16],
  ["elektrikli-supurge", "elektrikli s\xFCp\xFCrge", 16],
  ["buzdolabi", "buzdolab\u0131", 18],
  ["camasir-makinesi", "\xE7ama\u015F\u0131r makinesi", 18],
  ["bulasik-makinesi", "bula\u015F\u0131k makinesi", 18],
  ["kurutma-makinesi", "kurutma makinesi", 14],
  ["klima", "klima", 18],
  ["ankastre-set", "ankastre set", 14],
  ["mikrodalga-firin", "mikrodalga f\u0131r\u0131n", 12],
  ["airfryer", "airfryer", 14],
  ["kahve-makinesi", "kahve makinesi", 16],
  ["sarj-istasyonu", "ta\u015F\u0131nabilir g\xFC\xE7 istasyonu", 10]
];
export const SEARCH_TEMPLATES = {
  trendyol: "https://www.trendyol.com/sr?q={query}&pi={page}",
  hepsiburada: "https://www.hepsiburada.com/ara?q={query}&sayfa={page}",
  n11: "https://www.n11.com/arama?q={query}&pg={page}",
  amazon: "https://www.amazon.com.tr/s?k={query}&page={page}"
};
export const MARKETPLACES = {
  trendyol: {
    name: "trendyol",
    baseUrl: "https://www.trendyol.com",
    seeds: [
      { key: "elektronik", template: "https://www.trendyol.com/elektronik-x-c104024?pi={page}", maxPages: 100 },
      { key: "telefon", template: "https://www.trendyol.com/cep-telefonu-x-c103498?pi={page}", maxPages: 80 },
      { key: "bilgisayar", template: "https://www.trendyol.com/bilgisayar-tablet-x-c104286?pi={page}", maxPages: 100 },
      { key: "televizyon", template: "https://www.trendyol.com/televizyon-x-c104156?pi={page}", maxPages: 50 },
      { key: "oyun", template: "https://www.trendyol.com/oyun-konsolu-x-c104044?pi={page}", maxPages: 40 },
      { key: "beyaz-esya", template: "https://www.trendyol.com/beyaz-esya-x-c103613?pi={page}", maxPages: 60 },
      ...searchSeeds("trendyol")
    ],
    // Sayfaya gömülü yapısal veri: DOM kazımadan çok daha hızlı ve zengin.
    embedded: {
      label: "__single-search-result__PROPS.data.products",
      pick: `(window["__single-search-result__PROPS"] || {}).data?.products`,
      map: `item => {
        const price = item.price || {};
        const fmt = n => Number(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " TL";
        const current = Number(price.current ?? price.discountedPrice ?? price.originalPrice ?? 0);
        const original = Number(price.originalPrice ?? price.old ?? 0);
        return {
          title: item.name,
          url: item.url,
          price: current > 0 ? fmt(current) : "",
          oldPrice: original > current ? fmt(original) : "",
          imageUrl: item.image,
          brand: typeof item.brand === "string" ? item.brand : (item.brand && item.brand.name),
          sku: item.id ?? item.contentId,
          contentId: item.contentId
        };
      }`
    },
    selectors: {
      cards: "a[data-testid='product-card'],a[data-testid='seller-store-product-card'],div.p-card-wrppr,div[data-id].p-card-wrppr,div.product-card",
      links: "a[href],:scope[href]",
      titles: "h2.title,[data-testid='seller-store-product-card-name'],.prdct-desc-cntnr-name,.prdct-desc-cntnr-ttl,[title],.product-title",
      prices: "[data-testid='single-price'],[data-testid='discounted-price'],[data-testid='sale-price'],[data-testid='price-value'],[data-testid='seller-store-price'],.prc-box-dscntd,.prc-box-sllng,[data-testid='price-current-price'],.price",
      oldPrices: "[data-testid='strikethrough-price'],.prc-box-orgnl,.old-price,del",
      images: "img"
    }
  },
  hepsiburada: {
    name: "hepsiburada",
    baseUrl: "https://www.hepsiburada.com",
    seeds: [
      { key: "telefon", template: "https://www.hepsiburada.com/cep-telefonlari-c-371965?sayfa={page}", maxPages: 80 },
      { key: "laptop", template: "https://www.hepsiburada.com/laptop-notebook-dizustu-bilgisayarlar-c-98?sayfa={page}", maxPages: 80 },
      { key: "televizyon", template: "https://www.hepsiburada.com/led-tv-televizyonlar-c-163192?sayfa={page}", maxPages: 60 },
      { key: "tablet", template: "https://www.hepsiburada.com/tablet-c-3008012?sayfa={page}", maxPages: 50 },
      { key: "kulaklik", template: "https://www.hepsiburada.com/kulakliklar-c-520?sayfa={page}", maxPages: 60 },
      { key: "beyaz-esya", template: "https://www.hepsiburada.com/ara?q=beyaz+esya&sayfa={page}", maxPages: 40 },
      { key: "kamera", template: "https://www.hepsiburada.com/fotograf-makinesi-kameralari-c-60002083?sayfa={page}", maxPages: 60 },
      ...searchSeeds("hepsiburada")
    ],
    // Hepsiburada sonuçları sayfaya `window.MORIA.PRODUCTLIST` altında gömüyor.
    // Yapı: PRODUCTLIST bir UUID anahtarlı sözlük; her anahtar bir modülün
    // durumunu tutuyor ve ürün dizisi STATE.data.products altında.
    // DOM kazımaya göre hem daha hızlı hem seçici değişimine dayanıklı:
    // fiyat, eski fiyat, marka, varyant SKU'su ve görsel tek yerden geliyor.
    embedded: {
      label: "MORIA.PRODUCTLIST[*].STATE.data.products",
      // Gömülü liste sayfanın yalnızca ilk partisini tutar (36 ürün); sonsuz
      // kaydırma DOM'a 72+ kart ekliyor. Kapsamı kaybetmemek için birleşik mod.
      merge: true,
      pick: `(() => {
        const list = window.MORIA && window.MORIA.PRODUCTLIST;
        if (!list || typeof list !== "object") return [];
        let found = [];
        for (const key of Object.keys(list)) {
          const state = list[key] && list[key].STATE;
          const items = state && state.data && state.data.products;
          if (Array.isArray(items) && items.length > found.length) found = items;
        }
        return found;
      })()`,
      map: `item => {
        const variants = Array.isArray(item.variantList) ? item.variantList : [];
        const variant = variants.find(entry => entry.isDefault) || variants[0] || {};
        const listing = variant.listing || {};
        const priceInfo = listing.priceInfo || {};
        const fmt = n => Number(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " TL";
        // Kart fiyatı priceInfo.price; indirim yoksa originalPrice aynı gelir.
        const current = Number(priceInfo.price ?? listing.minimumPrice ?? 0);
        const original = Number(priceInfo.originalPrice ?? 0);
        // Görsel adresleri "{size}" yer tutucusu taşır; sabit kart boyutuyla doldurulur.
        const images = Array.isArray(variant.images) ? variant.images : [];
        const image = images.find(entry => entry && entry.isDefault) || images[0];
        const imageUrl = image && image.link ? String(image.link).replace("{size}", "400") : "";
        return {
          title: variant.name,
          url: variant.url,
          price: current > 0 ? fmt(current) : "",
          oldPrice: original > current ? fmt(original) : "",
          imageUrl,
          brand: typeof item.brand === "string" ? item.brand : (item.brand && item.brand.name),
          // Varyant SKU'su URL'deki "-p-HBCV..." parçasıyla aynıdır, yani
          // gömülü veri ile DOM kazıma aynı ürün kimliğini üretir (geçmiş bölünmez).
          sku: variant.sku || item.productId,
          contentId: item.productId
        };
      }`
    },
    selectors: {
      cards: "div[class*='productCardRoot'],li[class*='productListContent'],div[data-test-id='product-card'],li[data-test-id='product-card']",
      links: "a[href*='-p-'],a[data-test-id='product-card-name'],a[href]",
      titles: "[data-test-id^='title-'],[data-testid^='title-'],[data-test-id='product-card-name'],h3,h2,[class*='product-title']",
      prices: "[data-test-id^='final-price-'],[data-testid^='final-price-'],[data-test-id='price-current-price'],[data-test-id='product-price'],[class*='price-value']",
      oldPrices: "del,[data-test-id^='original-price-'],[data-testid^='original-price-'],[data-test-id='price-old-price'],[class*='originalPrice']",
      images: "img"
    }
  },
  n11: {
    name: "n11",
    baseUrl: "https://www.n11.com",
    // n11 kategori sayfaları (/elektronik vb.) ürünleri yalnızca istemci
    // tarafında basıyor ve window.model gömülü verisi içermiyor; bu yüzden
    // gömülü kaynak boş dönüp DOM yedeği de kart bulamıyordu (kategori
    // atlanıyordu). Arama sayfaları hem gömülü veri veriyor hem de sayfalama
    // stabil — geniş aramalar kategori sayfası yerine kullanılıyor.
    seeds: [
      { key: "genel-elektronik", template: "https://www.n11.com/arama?q=elektronik&pg={page}", maxPages: 60 },
      { key: "genel-bilgisayar", template: "https://www.n11.com/arama?q=bilgisayar&pg={page}", maxPages: 50 },
      { key: "genel-cep-telefonu", template: "https://www.n11.com/arama?q=cep+telefonu&pg={page}", maxPages: 50 },
      { key: "genel-televizyon", template: "https://www.n11.com/arama?q=televizyon&pg={page}", maxPages: 40 },
      { key: "genel-beyaz-esya", template: "https://www.n11.com/arama?q=beyaz+esya&pg={page}", maxPages: 40 },
      ...searchSeeds("n11")
    ],
    // n11 arama sonuçlarını window.model.searchResults içine gömüyor.
    embedded: {
      label: "model.searchResults",
      pick: `(window.model || {}).searchResults`,
      map: `item => {
        const fmt = n => Number(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " TL";
        const current = Number(item.displayPrice ?? 0);
        const old = Number(item.oldPrice ?? item.listPrice ?? 0);
        return {
          title: item.title || item.name || item.productName,
          url: item.url || item.seoUrl || (item.productId ? "/urun/-" + item.productId : ""),
          price: current > 0 ? fmt(current) : (item.displayPriceStr || ""),
          // n11 eski fiyatı biçimlendirilmiş metin olarak veriyor ("709 TL");
          // sayıya çevirmek yerine ayrıştırma parsePrice'a bırakılıyor.
          oldPrice: typeof item.oldPrice === "string" ? item.oldPrice : (old > current ? fmt(old) : ""),
          imageUrl: item.imageUrl || item.images?.[0],
          brand: typeof item.brand === "string" ? item.brand : (item.brand && item.brand.name),
          sku: item.sku ?? item.productId ?? item.id,
          contentId: item.groupId
        };
      }`
    },
    selectors: {
      cards: "article[class*='product'],li[class*='product'],div[class*='productCard'],div[class*='ProductCard'],li.column,div.columnContent,div.productItem",
      links: "a[href*='/urun/'],a[href*='-P'],a.plink,a[href]",
      titles: "[class*='productName'],[class*='ProductName'],[class*='product-name'],h3,h2",
      prices: "[class*='salePrice'],[class*='currentPrice'],[class*='newPrice'] ins,[class*='newPrice'],ins,[class*='price']",
      oldPrices: "[class*='oldPrice'],[class*='originalPrice'],del",
      images: "img"
    }
  },
  amazon: {
    name: "amazon",
    baseUrl: "https://www.amazon.com.tr",
    seeds: searchSeeds("amazon"),
    selectors: {
      cards: "div[data-component-type='s-search-result'][data-asin],div.s-result-item[data-asin]",
      links: "a.a-link-normal.s-no-outline[href],h2 a[href],[data-cy='title-recipe'] a[href]",
      titles: "[data-cy='title-recipe'] h2 span,h2.a-size-mini span,h2 span",
      prices: ".a-price:not(.a-text-price) .a-offscreen,.a-price .a-offscreen",
      oldPrices: ".a-text-price .a-offscreen",
      images: "img.s-image,img"
    }
  }
};

