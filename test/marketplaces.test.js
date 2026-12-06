// Pazaryeri ayıklayıcılarının regresyon testleri.
//
// Fixture'lar probe/capture-fixtures.js ile GERÇEK sayfalardan alındı
// (amazon arama/ürün, trendyol + n11 gömülü veri, hepsiburada kartları).
// Amaç: bir pazaryeri tasarımı değiştiğinde ürün/fiyat ayıklamanın sessizce
// bozulmasını, canlıya çıkmadan yakalamak.
//
// Yenileme: bun run probe/capture-fixtures.js
import { describe, expect, test } from "bun:test";

import {
  DETAIL_PRICE_EXPRESSION,
  MARKETPLACES,
  embeddedExpression,
  extractionExpression,
  mergeProductDetails,
  normalizeProducts,
  parseEmbedded,
  parseExtraction,
  parsePrice
} from "../src/marketplaces.js";
import { evaluateJsonExpression, loadPage, readFixture, readJsonFixture } from "./helpers/dom.js";

describe("fiyat ayrıştırma", () => {
  test("Türkçe biçimleri okur", () => {
    expect(parsePrice("1.449,00 TL")).toBe(1449);
    expect(parsePrice("1.449,00TL")).toBe(1449);
    expect(parsePrice("299 TL")).toBe(299);
    expect(parsePrice("12.999,90 ₺")).toBe(12999.9);
    expect(parsePrice("1.234.567,89 TL")).toBe(1234567.89);
  });

  test("fiyat olmayan metinde null döner", () => {
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("Stokta yok")).toBeNull();
    expect(parsePrice("Ücretsiz kargo")).toBeNull();
  });

  test("iki farklı fiyat varsa tahmin etmez", () => {
    expect(parsePrice("1.499,00 TL 2.999,00 TL")).toBeNull();
  });
});

describe("amazon arama sayfası (kaydedilmiş gerçek DOM)", () => {
  const page = loadPage(readFixture("amazon-search.html"), "https://www.amazon.com.tr/s?k=bluetooth+kulaklik&page=1");
  const extraction = evaluateJsonExpression(extractionExpression(MARKETPLACES.amazon), page);
  const { products, selector, score } = parseExtraction(JSON.stringify(extraction), "amazon");

  test("ürün kartları bulunuyor", () => {
    expect(score).toBeGreaterThan(0);
    expect(products.length).toBeGreaterThan(0);
    expect(selector).toBeTruthy();
  });

  test("her ürün başlık, fiyat ve kalıcı /dp/ adresi taşır", () => {
    for (const product of products) {
      expect(product.title.length).toBeGreaterThan(3);
      expect(product.currentPrice).toBeGreaterThan(0);
      expect(product.url).toMatch(/^https:\/\/www\.amazon\.com\.tr\/dp\/[A-Z0-9]{10}$/);
      expect(product.externalId).toMatch(/^[A-Z0-9]{10}$/);
    }
  });
});

describe("hepsiburada arama sayfası (kaydedilmiş gerçek DOM)", () => {
  const page = loadPage(readFixture("hepsiburada-search.html"), "https://www.hepsiburada.com/ara?q=bluetooth+kulaklik");
  const extraction = evaluateJsonExpression(extractionExpression(MARKETPLACES.hepsiburada), page);
  const { products } = parseExtraction(JSON.stringify(extraction), "hepsiburada");

  test("ürün ve fiyat geliyor", () => {
    expect(products.length).toBeGreaterThan(0);
    for (const product of products) {
      expect(product.currentPrice).toBeGreaterThan(0);
      expect(product.url.startsWith("http")).toBe(true);
    }
  });
});

describe("amazon ürün sayfası fiyatı (gerçek DOM)", () => {
  test("fiyat DOM'dan okunuyor (JSON-LD yok)", () => {
    const page = loadPage(readFixture("amazon-product.html"), "https://www.amazon.com.tr/dp/B0CDMB5ZQW");
    expect(page.document.querySelectorAll("script[type='application/ld+json']").length).toBe(0);
    const prices = evaluateJsonExpression(DETAIL_PRICE_EXPRESSION, page);
    expect(prices.length).toBeGreaterThan(0);
    expect(parsePrice(prices[0])).toBe(1449);
  });

  test("canlı sayfadan alınan fiyatla uyuşuyor", () => {
    const expected = readJsonFixture("amazon-product.expected.json");
    const page = loadPage(readFixture("amazon-product.html"), "https://www.amazon.com.tr/dp/B0CDMB5ZQW");
    const prices = evaluateJsonExpression(DETAIL_PRICE_EXPRESSION, page);
    expect(parsePrice(prices[0])).toBe(parsePrice(expected.prices[0]));
  });

  test(".a-offscreen BOŞ olsa da erişilebilirlik etiketinden okuyor", () => {
    // Amazon bazı varyantlarda fiyatı .a-price-whole içinde verip
    // .a-offscreen'i boş bırakıyor. Bu durumu taklit ediyoruz.
    const html = `<!doctype html><html><head><title>Ürün</title></head><body>
      <div id="corePriceDisplay_desktop_feature_div">
        <span id="apex-pricetopay-accessibility-label"> 2.349,00 TL </span>
        <span class="a-price" data-a-color="base"><span class="a-offscreen"> </span>
          <span aria-hidden="true"><span class="a-price-whole">2.349<span class="a-price-decimal">,</span></span>
          <span class="a-price-fraction">00</span></span></span>
      </div></body></html>`;
    const prices = evaluateJsonExpression(DETAIL_PRICE_EXPRESSION, loadPage(html, "https://www.amazon.com.tr/dp/B0TEST0000"));
    expect(parsePrice(prices[0])).toBe(2349);
  });

  test("stokta olmayan üründe uydurmuyor", () => {
    const html = `<!doctype html><html><head><title>Ürün</title></head><body>
      <div id="availability"><span>Şu anda mevcut değil.</span></div></body></html>`;
    expect(evaluateJsonExpression(DETAIL_PRICE_EXPRESSION, loadPage(html, "https://www.amazon.com.tr/dp/B0TEST0001"))).toEqual([]);
  });
});

describe("gömülü veri yolları (gerçek payload)", () => {
  test("trendyol: sayfaya gömülü JSON'dan ürünler", () => {
    const payload = readFixture("trendyol-search.embedded.json");
    const { products, source } = parseEmbedded(payload, "trendyol");
    expect(source.length).toBeGreaterThan(0);
    expect(products.length).toBeGreaterThan(0);
    for (const product of products) {
      expect(product.currentPrice).toBeGreaterThan(0);
      expect(product.externalId).toBeTruthy();
      expect(product.url.startsWith("https://")).toBe(true);
    }
  });

  test("n11: sayfaya gömülü JSON'dan ürünler", () => {
    const payload = readFixture("n11-search.embedded.json");
    const { products } = parseEmbedded(payload, "n11");
    expect(products.length).toBeGreaterThan(0);
    for (const product of products)
      expect(product.currentPrice).toBeGreaterThan(0);
  });

  test("bozuk gömülü veri çökmez, boş liste döner", () => {
    const { products, error } = parseEmbedded("{bozuk json", "n11");
    expect(products).toEqual([]);
    expect(error).toBe("");
  });

  test("gömülü veri ifadesi tanımsız tanımda boş payload üretir", () => {
    const page = loadPage("<!doctype html><html><body></body></html>", "https://ornek.test/");
    expect(evaluateJsonExpression(embeddedExpression({ name: "test" }), page)).toEqual({ items: [], source: "" });
  });

  test("hepsiburada: MORIA.PRODUCTLIST içinden ürünler (gerçek fixture)", () => {
    // Gerçek sayfadan kırpılmış fixture: window.MORIA.PRODUCTLIST bir UUID
    // anahtarlı sözlük, ürün dizisi STATE.data.products altında.
    const fixture = readJsonFixture("hepsiburada-moria.json");
    const page = loadPage("<!doctype html><html><body></body></html>", "https://www.hepsiburada.com/");
    page.window.MORIA = {
      PRODUCTLIST: { "1f244c14-test": { STATE: { data: { products: fixture.products } } } }
    };
    const payload = evaluateJsonExpression(embeddedExpression(MARKETPLACES.hepsiburada), page);
    const { products } = parseEmbedded(JSON.stringify(payload), "hepsiburada");

    expect(products.length).toBe(fixture.products.length);
    for (const product of products) {
      expect(product.currentPrice).toBeGreaterThan(0);
      expect(product.externalId).toBeTruthy();
      expect(product.url.startsWith("https://www.hepsiburada.com/")).toBe(true);
      expect(product.brand).toBeTruthy();
    }
    // Varyant SKU'su URL'deki "-p-HBCV..." parçasıyla aynı olmalı: gömülü veri
    // ile DOM kazıma aynı ürün kimliğini üretsin, geçmiş bölünmesin.
    for (const product of products)
      expect(product.url.toUpperCase()).toContain(product.externalId.toUpperCase());
    // Görsel yer tutucusu doldurulmuş olmalı, ham "{size}" kalmamalı.
    expect(products[0].imageUrl).not.toContain("{size}");
  });

  test("hepsiburada gömülü veri birleşik modda (kapsam DOM'dan)", () => {
    // Gömülü liste sayfanın ilk partisini tutuyor (36 ürün), DOM 72+ kart
    // görüyor. merge=true olmadan ürünlerin yarısı kaybolurdu.
    expect(MARKETPLACES.hepsiburada.embedded.merge).toBe(true);
  });
});

describe("gömülü veri birleştirme", () => {
  const domProduct = (id, price, extra = {}) => ({
    marketplace: "hepsiburada",
    externalId: id,
    title: `Ürün ${id}`,
    url: `https://www.hepsiburada.com/x-p-${id}`,
    currentPrice: price,
    ...extra
  });

  test("DOM kapsamı korunur, eksik alanlar gömülüden doldurulur", () => {
    const dom = [domProduct("AAA", 100), domProduct("BBB", 200)];
    const embedded = [domProduct("AAA", 999, { brand: "Apple", imageUrl: "https://x/1.jpg" })];
    const merged = mergeProductDetails(dom, embedded);

    expect(merged.length).toBe(2);
    // DOM fiyatı ekranda görünen fiyattır: gömülü 999 ezmemeli.
    expect(merged[0].currentPrice).toBe(100);
    expect(merged[0].brand).toBe("Apple");
    expect(merged[0].imageUrl).toBe("https://x/1.jpg");
    // Gömülüde olmayan DOM ürünü aynen kalır.
    expect(merged[1].externalId).toBe("BBB");
    expect(merged[1].currentPrice).toBe(200);
  });

  test("DOM'da görünmeyen gömülü kayıt listeye eklenir", () => {
    const merged = mergeProductDetails([domProduct("AAA", 100)], [domProduct("CCC", 300)]);
    expect(merged.map((item) => item.externalId).sort()).toEqual(["AAA", "CCC"]);
  });

  test("gömülü veri yoksa DOM listesi aynen döner", () => {
    const dom = [domProduct("AAA", 100)];
    expect(mergeProductDetails(dom, [])).toBe(dom);
  });

  test("DOM fiyatı boşsa gömülü fiyat devreye girer", () => {
    const merged = mergeProductDetails([domProduct("AAA", 0)], [domProduct("AAA", 250)]);
    expect(merged[0].currentPrice).toBe(250);
  });

  test("birleştirme: kimlik tutmazsa adresle eşler (çift kayıt oluşmaz)", () => {
    const dom = [{
      marketplace: "hepsiburada",
      externalId: "7dd166241d1954ff19929aa9",
      title: "Arçelik Kurutma Makinesi",
      url: "https://www.hepsiburada.com/arcelik-kurutma-pm-HBC0000KPWL41",
      currentPrice: 18999
    }];
    const embedded = [{
      marketplace: "hepsiburada",
      externalId: "HBC0000KPWL41",
      title: "Arçelik Kurutma Makinesi",
      url: "https://www.hepsiburada.com/arcelik-kurutma-pm-HBC0000KPWL41",
      currentPrice: 20999,
      brand: "Arçelik",
      imageUrl: "https://cdn.example.com/k.jpg"
    }];
    const merged = mergeProductDetails(dom, embedded);
    expect(merged.length).toBe(1);
    // DOM fiyatı korunur, zengin alanlar gömülüden gelir.
    expect(merged[0].currentPrice).toBe(18999);
    expect(merged[0].brand).toBe("Arçelik");
    expect(merged[0].imageUrl).toBe("https://cdn.example.com/k.jpg");
  });

  test("birleştirme: farklı adresli gömülü kayıt eklenir (kapsam kaybı yok)", () => {
    const dom = [{
      marketplace: "hepsiburada",
      externalId: "A1",
      title: "Ürün 1",
      url: "https://www.hepsiburada.com/urun-1-pm-A1",
      currentPrice: 100
    }];
    const embedded = [{
      marketplace: "hepsiburada",
      externalId: "B2",
      title: "Ürün 2",
      url: "https://www.hepsiburada.com/urun-2-pm-B2",
      currentPrice: 200
    }];
    expect(mergeProductDetails(dom, embedded).length).toBe(2);
  });
});

describe("normalizeProducts kuralları", () => {
  test("amazon: sponsorlu reklam adresi ASIN üzerinden /dp/ olur", () => {
    const products = normalizeProducts([{
      title: "Kablosuz Kulaklık",
      url: "https://sponsored-ads.amazon.com.tr/clk?tag=abc",
      price: "1.299,00 TL",
      asin: "B0CDMB5ZQW"
    }], "amazon");
    expect(products.length).toBe(1);
    expect(products[0].url).toBe("https://www.amazon.com.tr/dp/B0CDMB5ZQW");
    expect(products[0].externalId).toBe("B0CDMB5ZQW");
  });

  test("amazon: ASIN yok ve /dp/ yoksa ürün atlanır", () => {
    const products = normalizeProducts([{
      title: "Reklam",
      url: "https://sponsored-ads.amazon.com.tr/clk?tag=abc",
      price: "999,00 TL"
    }], "amazon");
    expect(products).toEqual([]);
  });

  test("eski fiyat 3 katından fazlaysa yok sayılır", () => {
    const [ok] = normalizeProducts([{ title: "Ürün A", url: "https://x.com/p/1", price: "100 TL", oldPrice: "250 TL" }], "test");
    expect(ok.originalPrice).toBe(250);
    const [rejected] = normalizeProducts([{ title: "Ürün B", url: "https://x.com/p/2", price: "100 TL", oldPrice: "900 TL" }], "test");
    expect(rejected.originalPrice).toBeUndefined();
  });

  test("eski fiyat güncelden küçükse yok sayılır", () => {
    const [product] = normalizeProducts([{ title: "Ürün C", url: "https://x.com/p/3", price: "100 TL", oldPrice: "80 TL" }], "test");
    expect(product.originalPrice).toBeUndefined();
  });

  test("aynı ürün iki kez gelirse tek kayıt", () => {
    const products = normalizeProducts([
      { title: "Ürün D", url: "https://x.com/urun/-p-12345", price: "100 TL" },
      { title: "Ürün D (tekrar)", url: "https://x.com/urun/-p-12345?utm=1", price: "100 TL" }
    ], "trendyol");
    expect(products.length).toBe(1);
    expect(products[0].externalId).toBe("12345");
  });

  test("fiyatı okunamayan kart atlanır", () => {
    expect(normalizeProducts([{ title: "Ürün E", url: "https://x.com/p/5", price: "Stokta yok" }], "test")).toEqual([]);
  });

  test("hepsiburada: kimlik URL'deki -pm- ürün kodundan gelir", () => {
    const [product] = normalizeProducts([{
      title: "Aqara Titreşim Sensörü",
      url: "https://www.hepsiburada.com/aqara-titresim-sensoru-pm-HBC000015S2NV",
      price: "1.299,00 TL"
    }], "hepsiburada");
    // Eski desen `-p-` arıyordu, adreste `-pm-` var; eşleşmeyince kimlik URL
    // karmasına düşüyor ve gömülü verideki sku ile çakışıyordu (çift bildirim).
    expect(product.externalId).toBe("HBC000015S2NV");
  });

  test("hepsiburada: gömülü sku ile DOM kartı aynı kimliğe düşer", () => {
    const dom = normalizeProducts([{
      title: "Aqara Titreşim Sensörü",
      url: "https://www.hepsiburada.com/aqara-titresim-sensoru-pm-HBC000015S2NV",
      price: "1.299,00 TL"
    }], "hepsiburada");
    const embedded = normalizeProducts([{
      title: "Aqara Titreşim Sensörü",
      url: "https://www.hepsiburada.com/aqara-titresim-sensoru-pm-HBC000015S2NV",
      price: "1.299,00 TL",
      sku: "HBCV000015S2NW",
      brand: "Aqara"
    }], "hepsiburada");
    expect(dom[0].externalId).toBe(embedded[0].externalId);
  });

  test("aynı adres farklı sku ile iki kez gelirse tek kayıt (çift bildirim koruması)", () => {
    const products = normalizeProducts([
      { title: "Ürün F", url: "https://www.hepsiburada.com/urun-x-pm-HBC0000AAA1", price: "500 TL" },
      // Aynı adres, kimlik alanı dolu: eskiden ikinci satır oluşuyordu.
      { title: "Ürün F", url: "https://www.hepsiburada.com/urun-x-pm-HBC0000AAA1", price: "500 TL", sku: "HBCV0000BBB2" }
    ], "hepsiburada");
    expect(products.length).toBe(1);
  });
});
