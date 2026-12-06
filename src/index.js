// DealRadar — giris noktasi. --self-test ile kendi kendini dogrular,
// aksi halde tek-ornek kilidi alip uygulamayi baslatir.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { spawn, spawnSync } from "child_process";
import { createHash } from "crypto";

import { MARKETPLACES, parsePrice, normalizeProducts, parseExtraction, parseEmbedded, embeddedExpression, extractionExpression } from "./marketplaces.js";
import { DealDatabase } from "./database.js";
import { groupProducts } from "./matching.js";
import { SettingsStore, validateSettings, DEFAULT_SETTINGS } from "./settings.js";
import { parseDevToolsActivePort, SourceBlocked, EdgeLaunchError } from "./scanner.js";
import { App, API_HEADERS, HTML_UI, TOKEN_PLACEHOLDER, dataDir, log, appDataDir, acquireSingleInstance, showAlreadyRunning, tokenMatches, isNetworkFailure, withTimeout } from "./server.js";

async function selfTest() {
  const normalizeProducts2 = normalizeProducts, parsePrice2 = parsePrice;
  if (API_HEADERS["access-control-allow-origin"]) {
    throw new Error("Yerel API'de joker CORS başlığı kalmamalı.");
  }
  if (!HTML_UI.includes(TOKEN_PLACEHOLDER) || !HTML_UI.includes("x-dealradar-token")) {
    throw new Error("Arayüz oturum token'ı ile bağlanmamış.");
  }
  if (!tokenMatches("a".repeat(64), "a".repeat(64)) || tokenMatches("a".repeat(64), "b".repeat(64)) || tokenMatches("", "") || !tokenMatches("kısa", "kısa")) {
    throw new Error("Oturum token karşılaştırma testi başarısız.");
  }
  if (!HTML_UI.includes("v0.14.8") || !HTML_UI.includes("Program \xE7al\u0131\u015F\u0131yor") || !HTML_UI.includes("Fiyat ge\xE7mi\u015Fi") || !HTML_UI.includes("\u0130zleme listesi") || !HTML_UI.includes("G\xFCven puan\u0131") || !HTML_UI.includes("CSV")) {
    throw new Error("Aray\xFCzde T\xFCrk\xE7e karakter testi ba\u015Far\u0131s\u0131z.");
  }
  if (/\\u0[0-9a-f]{3}/i.test(HTML_UI)) {
    throw new Error("Aray\xFCzde \xE7\xF6z\xFCmlenmemi\u015F Unicode ka\xE7\u0131\u015F dizisi bulundu.");
  }
  if (parseDevToolsActivePort(`9222
/devtools/browser/test`) !== 9222 || parseDevToolsActivePort("bozuk") !== null) {
    throw new Error("Edge denetim portu ayr\u0131\u015Ft\u0131rma testi ba\u015Far\u0131s\u0131z.");
  }
  const script = HTML_UI.match(/<script>([\s\S]*)<\/script>/)?.[1];
  if (!script)
    throw new Error("Aray\xFCz beti\u011Fi bulunamad\u0131.");
  new Function(script);
  // Arayüzde $('id') ile çağrılan her öğe HTML'de tanımlı olmalı; yazım hatası
  // arayüzü sessizce kırıyordu (buton hiç bağlanmıyor, hata görünmüyor).
  const UI_IDS = new Set([...HTML_UI.matchAll(/id="([^"]+)"/g)].map((match) => match[1]));
  const missingIds = [...new Set([...script.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]))].filter((id) => !UI_IDS.has(id));
  if (missingIds.length)
    throw new Error(`Arayüzde tanımsız öğe: ${missingIds.join(", ")}`);
  if (parsePrice2("5.000,00 TL") !== 5000)
    throw new Error("TR fiyat ayr\u0131\u015Ft\u0131rma testi ba\u015Far\u0131s\u0131z.");
  if (parsePrice2("3.000 TL") !== 3000)
    throw new Error("Tam say\u0131 fiyat testi ba\u015Far\u0131s\u0131z.");
  if (parsePrice2("\u20BA14.338,90") !== 14338.9 || parsePrice2("\u20BA5,499.00") !== 5499)
    throw new Error("Para birimi fiyat testi ba\u015Far\u0131s\u0131z.");
  if (parsePrice2("1.399,91 TL 4.343,83 TL") !== null)
    throw new Error("Birle\u015Fik fiyat reddetme testi ba\u015Far\u0131s\u0131z.");
  if (parsePrice2("1.399.914.343,83 TL") !== null || parsePrice2("554.961.262,00 TL") !== null)
    throw new Error("Mant\u0131ks\u0131z fiyat s\u0131n\u0131r\u0131 testi ba\u015Far\u0131s\u0131z.");
  for (const [name, definition] of Object.entries(MARKETPLACES)) {
    if (definition.seeds.length < 50)
      throw new Error(`${name} elektronik kategori kapsam\u0131 yetersiz.`);
    if (new Set(definition.seeds.map((item) => item.key)).size !== definition.seeds.length)
      throw new Error(`${name} kategori anahtarlar\u0131 benzersiz de\u011Fil.`);
  }
  if (MARKETPLACES.amazon.seeds.some((seed) => !seed.template.includes("amazon.com.tr/s?k=")))
    throw new Error("Amazon arama rotas\u0131 testi ba\u015Far\u0131s\u0131z.");

  // --- Kendini onaran seçiciler: her pazaryeri için ayıklama ifadesi geçerli JS üretmeli ---
  for (const [name, definition] of Object.entries(MARKETPLACES)) {
    try {
      new Function(`return ${extractionExpression(definition)}`);
    } catch (error) {
      throw new Error(`${name} ay\u0131klama ifadesi ge\u00E7ersiz JS \u00FCretti: ${error.message}`);
    }
    if (String(definition.selectors.cards).split(",").filter((item) => item.trim()).length < 2)
      throw new Error(`${name} i\u00E7in yedek kart se\u00E7icisi yok.`);
  }
  const parsedNew = parseExtraction(JSON.stringify({
    selector: "div.p-card-wrppr",
    score: 1,
    items: [{ title: "Kart \u00DCr\u00FCn\u00FC", url: "https://example.com/p-1", price: "1.200,00 TL" }]
  }), "trendyol");
  if (parsedNew.selector !== "div.p-card-wrppr" || parsedNew.products.length !== 1 || parsedNew.products[0].currentPrice !== 1200)
    throw new Error("Kendini onaran se\u00E7ici ayr\u0131\u015Ft\u0131rma testi ba\u015Far\u0131s\u0131z.");
  const parsedLegacy = parseExtraction(JSON.stringify([{ title: "Eski", url: "https://example.com/x", price: "900 TL" }]), "hepsiburada");
  if (parsedLegacy.products.length !== 1 || parsedLegacy.selector !== "")
    throw new Error("Eski ay\u0131klama bi\u00E7imi testi ba\u015Far\u0131s\u0131z.");
  if (parseExtraction("bozuk json", "trendyol").products.length !== 0)
    throw new Error("Bozuk ay\u0131klama \u00E7\u0131kt\u0131s\u0131 testi ba\u015Far\u0131s\u0131z.");

  // --- Gömülü kaynak: ifadeler geçerli JS üretmeli ve biçim doğru ayrıştırılmalı ---
  let embeddedCount = 0;
  for (const [name, definition] of Object.entries(MARKETPLACES)) {
    let expression;
    try {
      expression = embeddedExpression(definition);
      new Function(`return ${expression}`);
    } catch (error) {
      throw new Error(`${name} g\u00F6m\u00FCl\u00FC kaynak ifadesi ge\u00E7ersiz: ${error.message}`);
    }
    if (definition.embedded?.pick) {
      embeddedCount++;
      if (!/JSON\.stringify/.test(expression))
        throw new Error(`${name} g\u00F6m\u00FCl\u00FC kaynak ifadesi JSON d\u00F6nd\u00FCrm\u00FCyor.`);
    }
  }
  if (embeddedCount < 2)
    throw new Error("G\u00F6m\u00FCl\u00FC kaynak tan\u0131m\u0131 en az iki pazaryerinde olmal\u0131.");
  const embeddedParsed = parseEmbedded(JSON.stringify({
    source: "test",
    items: [{
      title: "Kingston NV3 1TB",
      url: "https://www.trendyol.com/kingston/nv3-p-849773984",
      price: "8.090,00 TL",
      brand: "Kingston",
      sku: "849773984",
      contentId: "849773984"
    }]
  }), "trendyol");
  if (embeddedParsed.products.length !== 1 || embeddedParsed.source !== "test")
    throw new Error("G\u00F6m\u00FCl\u00FC kaynak ayr\u0131\u015Ft\u0131rma testi ba\u015Far\u0131s\u0131z.");
  const embeddedProduct = embeddedParsed.products[0];
  if (embeddedProduct.currentPrice !== 8090 || embeddedProduct.brand !== "Kingston" || embeddedProduct.sku !== "849773984")
    throw new Error("G\u00F6m\u00FCl\u00FC kaynak \u00FCr\u00FCn alanlar\u0131 testi ba\u015Far\u0131s\u0131z (marka/sku fiyat).");
  // Ürün kimliği gömülü SKU'dan türetilmeli, URL'den değil.
  if (embeddedProduct.externalId !== "849773984")
    throw new Error("G\u00F6m\u00FCl\u00FC kaynak \u00FCr\u00FCn kimli\u011Fi testi ba\u015Far\u0131s\u0131z.");
  if (parseEmbedded("bozuk", "trendyol").products.length !== 0)
    throw new Error("Bozuk g\u00F6m\u00FCl\u00FC kaynak \u00E7\u0131kt\u0131s\u0131 testi ba\u015Far\u0131s\u0131z.");
  const amazonProducts = normalizeProducts2([{
    asin: "B0TEST0001",
    title: "Test Monit\xF6r",
    url: "https://www.amazon.com.tr/dp/B0TEST0001",
    price: "5.499,00 TL"
  }], "amazon");
  if (amazonProducts.length !== 1 || amazonProducts[0].currentPrice !== 5499)
    throw new Error("Amazon \xFCr\xFCn normalle\u015Ftirme testi ba\u015Far\u0131s\u0131z.");
  const db = new DealDatabase(join(tmpdir(), `dealradar-self-test-${process.pid}`), true);
  db.sourceFailure("amazon", "Taray\u0131c\u0131 testi");
  if (!db.pausedUntil("amazon"))
    throw new Error("Kaynak korumas\u0131 testi ba\u015Far\u0131s\u0131z.");
  db.resetSourceHealthOnce("self-test-reset");
  if (db.pausedUntil("amazon"))
    throw new Error("Tek seferlik kaynak korumas\u0131 s\u0131f\u0131rlama testi ba\u015Far\u0131s\u0131z.");
  db.sourceFailure("amazon", "\u0130kinci taray\u0131c\u0131 testi");
  db.resetSourceHealthOnce("self-test-reset");
  if (!db.pausedUntil("amazon"))
    throw new Error("Kaynak korumas\u0131 ge\xE7i\u015F kayd\u0131 testi ba\u015Far\u0131s\u0131z.");
  db.sourceSuccess("amazon");
  const product = { marketplace: "amazon", externalId: "TEST000001", title: "Test \xDCr\xFCn\xFC", url: "https://example.com/p", currentPrice: 5000 };
  db.recordProduct(product);
  db.recordProduct(product);
  const settings = { dropThresholdPercent: 30, minimumPriceTry: 1000, intervalMinMinutes: 25, intervalMaxMinutes: 45, pagesPerVisit: 2, categoriesPerMarketplace: 6, enabledMarketplaces: ["amazon"] };
  const deal = db.evaluate({ ...product, currentPrice: 3000 }, settings);
  if (!deal || deal.dropPercent !== 40)
    throw new Error("%40 f\u0131rsat alg\u0131lama testi ba\u015Far\u0131s\u0131z.");
  db.recordDeal(deal);
  const singleHistoryProduct = { marketplace: "amazon", externalId: "TEST000003", title: "Tek Ge\xE7mi\u015Fli \xDCr\xFCn", url: "https://example.com/single", currentPrice: 5000 };
  db.recordProduct(singleHistoryProduct);
  const singleHistoryDeal = db.evaluate({ ...singleHistoryProduct, currentPrice: 3000 }, settings);
  if (!singleHistoryDeal || singleHistoryDeal.observationCount !== 1 || singleHistoryDeal.dropPercent !== 40)
    throw new Error("Tek ge\xE7mi\u015F \xF6l\xE7\xFCm\xFC f\u0131rsat testi ba\u015Far\u0131s\u0131z.");
  db.recordDeal(singleHistoryDeal);
  const listedProduct = { marketplace: "amazon", externalId: "TEST000002", title: "Vitrin \u0130ndirimli \xDCr\xFCn", url: "https://example.com/instant", currentPrice: 3000, originalPrice: 5000 };
  const listedDeal = db.evaluate(listedProduct, settings);
  if (!listedDeal || listedDeal.dropPercent !== 40 || listedDeal.observationCount !== 0)
    throw new Error("Ma\u011Faza eski fiyat\u0131 f\u0131rsat testi ba\u015Far\u0131s\u0131z.");
  db.recordDeal(listedDeal);
  // --- Şişirilmiş liste fiyatı koruması (v0.11.3) ---
  // Ürünü 4.000 TL'de bir kez gördük; pazaryeri "12.000 TL'den düştü" diyor.
  // 12.000 > 4.000 * 2.5 olduğu için beyan şişirilmiş sayılır, referans
  // 4.000'e çekilir ve %25'lik "indirim" eşiği geçemez → fırsat üretilmez.
  const inflatedProduct = { marketplace: "amazon", externalId: "TEST000010", title: "Şişirilmiş Liste Fiyatlı Ürün", url: "https://example.com/inflated", currentPrice: 4000 };
  db.recordProduct(inflatedProduct);
  const inflatedDeal = db.evaluate({ ...inflatedProduct, currentPrice: 3000, originalPrice: 12000 }, settings);
  if (inflatedDeal)
    throw new Error("Şişirilmiş liste fiyatı engelleme testi başarısız.");
  // Aynı senaryo, makul beyan (4.000'e karşı 5.000): beyana güvenilir, %40 fırsat.
  // (Ayrı ürün: ilk değerlendirme gözlem eklediği için referans tavanı değişir.)
  const honestProduct = { marketplace: "amazon", externalId: "TEST000012", title: "Makul Liste Fiyatlı Ürün", url: "https://example.com/honest", currentPrice: 4000 };
  db.recordProduct(honestProduct);
  const honest = db.evaluate({ ...honestProduct, currentPrice: 3000, originalPrice: 5000 }, settings);
  if (!honest || honest.referenceCapped || honest.referencePrice !== 5000 || honest.dropPercent !== 40)
    throw new Error("Makul liste fiyatı kabul testi başarısız.");
  db.recordDeal(honest);
  // Oynak ürün: 3.000 ve 6.000'de gördük (geçmiş dalgalanması büyük olduğu
  // için geçmişe dayalı fırsat üretilmiyor). Pazaryeri "12.000'den düştü"
  // diyor → beyan reddedilir, referans gördüğümüz en yüksek fiyata (6.000)
  // çekilir; indirim %77 değil %53 olarak raporlanır.
  const cappedProduct = { marketplace: "amazon", externalId: "TEST000011", title: "Oynak Ürün", url: "https://example.com/capped", currentPrice: 3000 };
  db.recordProduct(cappedProduct);
  db.recordProduct({ ...cappedProduct, currentPrice: 6000 });
  const cappedDeal = db.evaluate({ ...cappedProduct, currentPrice: 2800, originalPrice: 12000 }, settings);
  if (!cappedDeal || !cappedDeal.referenceCapped || cappedDeal.referencePrice !== 6000 || cappedDeal.declaredReferencePrice !== 12000)
    throw new Error("Referans tavanı testi başarısız.");
  db.recordDeal(cappedDeal);
  // --- Sessiz bozulma sayacı (v0.11.3) ---
  db.noteEmptyStreak("n11", 0);
  const streak = db.noteEmptyStreak("n11", 0);
  if (streak !== 2 || db.healthReport(26).find((item) => item.marketplace === "n11").emptyStreak !== 2)
    throw new Error("Boş tur sayacı testi başarısız.");
  db.noteEmptyStreak("n11", 12);
  if (db.healthReport(26).find((item) => item.marketplace === "n11").emptyStreak !== 0)
    throw new Error("Boş tur sayacı sıfırlama testi başarısız.");
  const corruptHistoryProduct = { marketplace: "amazon", externalId: "TEST000004", title: "Bozuk Ge\xE7mi\u015Fli \xDCr\xFCn", url: "https://example.com/corrupt", currentPrice: 5000 };
  db.recordProduct({ ...corruptHistoryProduct, currentPrice: 8000000 });
  const corruptHistoryDeal = db.evaluate({ ...corruptHistoryProduct, currentPrice: 3000 }, settings);
  if (corruptHistoryDeal)
    throw new Error("Mant\u0131ks\u0131z ge\xE7mi\u015F fiyat\u0131 f\u0131rsat engelleme testi ba\u015Far\u0131s\u0131z.");
  const rawDb = db.db;
  rawDb.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)").run("amazon", "LEGACY_BAD", 139991434383, new Date().toISOString());
  rawDb.query("INSERT INTO local_deals (marketplace,external_id,title,url,current_price_cents,reference_price_cents,drop_percent,observation_count,found_at) VALUES (?,?,?,?,?,?,?,?,?)").run("amazon", "LEGACY_BAD", "Eski Hatal\u0131 Kay\u0131t", "https://example.com/bad", 1433890, 139991434383, 100, 2, new Date().toISOString());
  const sanitized = db.sanitizePriceDataOnce("self-test-price-sanity");
  if (sanitized.observations !== 1 || sanitized.deals !== 1)
    throw new Error("Bozuk fiyat verisi temizleme testi ba\u015Far\u0131s\u0131z.");
  if (db.listDeals().length !== 5 || db.stats().deals !== 5)
    throw new Error("Yerel indirim listesi testi başarısız.");
  if (db.listRecentProducts().length < 4)
    throw new Error("Son taranan \xFCr\xFCnler testi ba\u015Far\u0131s\u0131z.");
  const history = db.productHistory("amazon", "TEST000001");
  if (!history || history.observationCount < 2 || history.currentPrice !== 3000 || history.highestPrice !== 5000)
    throw new Error("Fiyat ge\xE7mi\u015Fi testi ba\u015Far\u0131s\u0131z.");
  db.addWatch("amazon", "TEST000001", 3500);
  if (db.listWatchlist().length !== 1 || !db.listWatchlist()[0].targetMet || db.stats().watchTargetsMet !== 1)
    throw new Error("\u0130zleme listesi testi ba\u015Far\u0131s\u0131z.");
  const pendingWatch = db.pendingWatchAlerts(12);
  if (pendingWatch.length !== 1 || pendingWatch[0].targetPrice !== 3500 || pendingWatch[0].currentPrice !== 3000)
    throw new Error("\u0130zleme listesi hedef bildirimi testi ba\u015Far\u0131s\u0131z.");
  db.markWatchAlert("amazon", "TEST000001", pendingWatch[0].currentPrice);
  if (db.pendingWatchAlerts(12).length !== 0)
    throw new Error("\u0130zleme listesi tekrar bildirim korumas\u0131 testi ba\u015Far\u0131s\u0131z.");
  db.recordProduct({ marketplace: "amazon", externalId: "TEST000001", title: "Test \xDCr\xFCn\xFC", url: "https://example.com/p", currentPrice: 2500 });
  const reAlert = db.pendingWatchAlerts(12);
  if (reAlert.length !== 1 || reAlert[0].previouslyNotified !== true || reAlert[0].currentPrice !== 2500)
    throw new Error("\u0130zleme listesi fiyat d\xFC\u015F\xFC\u015F bildirimi testi ba\u015Far\u0131s\u0131z.");
  db.markWatchAlert("amazon", "TEST000001", reAlert[0].currentPrice);
  db.removeWatch("amazon", "TEST000001");
  if (db.listWatchlist().length !== 0)
    throw new Error("\u0130zleme listesi silme testi ba\u015Far\u0131s\u0131z.");
  if (db.listDeals().some((item) => item.confidenceScore < 70 || item.confidenceScore > 100))
    throw new Error("F\u0131rsat g\u00FCven puan\u0131 testi ba\u015Far\u0131s\u0131z.");
  // Geçmiş indirim temizliği: beyan edilmiş uydurma referans düzeltilir/silinir.
  const legacyProduct = { marketplace: "amazon", externalId: "TEST000020", title: "Eski \u015Ei\u015Firilmi\u015F Kay\u0131t", url: "https://example.com/legacy", currentPrice: 2000 };
  db.recordProduct(legacyProduct);
  db.db.query("INSERT INTO local_deals (marketplace,external_id,title,url,current_price_cents,reference_price_cents,drop_percent,observation_count,found_at,provisional,evidence) VALUES ('amazon','TEST000020','Eski','https://example.com/legacy',200000,600000,66.7,0,?,1,'marketplace')").run(new Date().toISOString());
  const cleanup = db.sanitizeInflatedReferencesOnce("self-test-declared-ref", settings);
  if (cleanup.removed < 1 || db.listDeals().some((item) => item.externalId === "TEST000020"))
    throw new Error("\u015Ei\u015Firilmi\u015F referans temizli\u011Fi testi ba\u015Far\u0131s\u0131z.");
  if (db.listRecentProducts(300, new Date(Date.now() + 1000).toISOString()).length !== 0)
    throw new Error("Oturuma \xF6zel \xFCr\xFCn listesi testi ba\u015Far\u0131s\u0131z.");
  db.setPage("amazon", "test-category", 5);
  db.resetCrawlRotationOnce("self-test-crawl-reset");
  if (db.getPage("amazon", "test-category") !== 1)
    throw new Error("Tarama rotas\u0131 s\u0131f\u0131rlama testi ba\u015Far\u0131s\u0131z.");
  db.setPage("amazon", "test-category", 4);
  db.resetCrawlRotationOnce("self-test-crawl-reset");
  if (db.getPage("amazon", "test-category") !== 4)
    throw new Error("Tarama rotas\u0131 tek seferlik ge\u00E7i\u015F testi ba\u015Far\u0131s\u0131z.");

  // --- Olgunluk kapısı: 3 ölçüm + 12 saat geçmiş varsa fırsat doğrulanmış sayılır ---
  const insertObservation = rawDb.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)");
  const insertProduct = rawDb.query("INSERT INTO products (marketplace,external_id,title,url,image_url,first_seen,last_seen) VALUES (?,?,?,?,?,?,?)");
  const backdated = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
  const seedHistory = (externalId, title, prices) => {
    insertProduct.run("amazon", externalId, title, `https://example.com/${externalId}`, null, backdated(48), backdated(1));
    prices.forEach((cents, index) => insertObservation.run("amazon", externalId, cents, backdated(30 - index * 6)));
  };

  seedHistory("TEST000005", "Olgun \u00DCr\u00FCn", [500000, 500000, 500000]);
  const matureDeal = db.evaluate({ marketplace: "amazon", externalId: "TEST000005", title: "Olgun \u00DCr\u00FCn", url: "https://example.com/TEST000005", currentPrice: 3000 }, settings);
  if (!matureDeal || matureDeal.provisional !== false || matureDeal.observationCount !== 3 || matureDeal.spanHours < 12 || matureDeal.evidence !== "history")
    throw new Error("Olgunluk kap\u0131s\u0131 testi ba\u015Far\u0131s\u0131z.");

  // --- Oynaklık testi: çok geniş salınan üründe medyana göre %40 düşüş bile reddedilir ---
  seedHistory("TEST000006", "Oynak \u00DCr\u00FCn", [100000, 900000, 500000]);
  const volatileDeal = db.evaluate({ marketplace: "amazon", externalId: "TEST000006", title: "Oynak \u00DCr\u00FCn", url: "https://example.com/TEST000006", currentPrice: 3000 }, settings);
  if (volatileDeal)
    throw new Error("Oynakl\u0131k (MAD) testi ba\u015Far\u0131s\u0131z \u2014 normal dalgalanma indirim say\u0131ld\u0131.");

  // --- Sıcak takip listesi: yalnızca bu mağaza, son 1 saatte okunmayanlar ---
  // TEST000007 hiç değerlendirilmedi; geçmişi eski olduğu için aday olmalı.
  seedHistory("TEST000007", "Bekleyen \u00DCr\u00FCn", [400000]);
  const hotList = db.hotProducts("amazon", 20);
  if (!hotList.length || hotList.some((item) => item.marketplace !== "amazon"))
    throw new Error("S\u0131cak takip listesi testi ba\u015Far\u0131s\u0131z.");
  if (!hotList.some((item) => item.externalId === "TEST000007"))
    throw new Error("S\u0131cak takip aday se\u00E7imi testi ba\u015Far\u0131s\u0131z.");
  if (hotList.some((item) => item.externalId === "TEST000001"))
    throw new Error("S\u0131cak takip yeni okunmu\u015F \u00FCr\u00FCn\u00FC atlam\u0131yor.");

  // --- Erken sinyal kaydı: provisional kolonu do\u011Fru yaz\u0131l\u0131yor mu ---
  db.recordDeal(matureDeal);
  const storedMature = db.listDeals(50).find((item) => item.externalId === "TEST000005");
  if (!storedMature || storedMature.provisional !== false || storedMature.evidence !== "history")
    throw new Error("Do\u011Frulanm\u0131\u015F f\u0131rsat kayd\u0131 testi ba\u015Far\u0131s\u0131z.");
  if (db.stats().verifiedDeals < 1)
    throw new Error("Do\u011Frulanm\u0131\u015F f\u0131rsat sayac\u0131 testi ba\u015Far\u0131s\u0131z.");

  // --- Yeni dip sinyali ve mağaza kayması: ayrı, temiz bir veritabanında ---
  const dipDb = new DealDatabase(join(tmpdir(), `dealradar-dip-test-${process.pid}`), true);
  const dipInsert = dipDb.db.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)");
  dipInsert.run("amazon", "DIP0000001", 500000, backdated(30));
  const dip = dipDb.evaluate({ marketplace: "amazon", externalId: "DIP0000001", title: "Dip \u00DCr\u00FCn", url: "https://example.com/dip", currentPrice: 4000 }, settings);
  if (!dip || dip.evidence !== "lowest" || dip.dropPercent !== 20 || dip.provisional !== true)
    throw new Error("Yeni dip sinyali testi ba\u015Far\u0131s\u0131z.");
  dipInsert.run("amazon", "DIP0000002", 300000, backdated(30));
  if (dipDb.evaluate({ marketplace: "amazon", externalId: "DIP0000002", title: "Dip De\u011Fil", url: "https://example.com/dip2", currentPrice: 4000 }, settings))
    throw new Error("Yeni dip sinyali yanl\u0131\u015F pozitif \u00FCretti.");

  const driftDb = new DealDatabase(join(tmpdir(), `dealradar-drift-test-${process.pid}`), true);
  const driftInsert = driftDb.db.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)");
  for (let index = 0;index < 5; index++) {
    driftInsert.run("amazon", `DRIFT0000${index}`, 100000, backdated(120));
    driftInsert.run("amazon", `DRIFT0000${index}`, 90000, backdated(2));
  }
  const drift = driftDb.marketplaceDrift("amazon");
  if (!drift || drift.sampleSize !== 5 || Math.abs(drift.percent + 10) > 0.2)
    throw new Error(`Ma\u011Faza fiyat kaymas\u0131 testi ba\u015Far\u0131s\u0131z (${JSON.stringify(drift)}).`);
  // Yeterli örnek yoksa kayma raporlanmaz (tek üründen piyasa yorumu çıkmaz).
  if (driftDb.marketplaceDrift("trendyol") !== null)
    throw new Error("Ma\u011Faza kaymas\u0131 bo\u015F veri testi ba\u015Far\u0131s\u0131z.");
  driftDb.close();
  dipDb.close();

  // --- Mağazalar arası ürün eşleştirme (v0.12.0) ---
  // Aynı ürünün farklı mağazalardaki kayıtları gruplanmalı; kılıf/aksesuar ve
  // farklı kapasite (128 GB ≠ 256 GB) gruba GİRMEMELİ.
  const matchDb = new DealDatabase(join(tmpdir(), `dealradar-match-test-${process.pid}`), true);
  const matchProduct = matchDb.db.query("INSERT INTO products (marketplace,external_id,title,url,first_seen,last_seen) VALUES (?,?,?,?,?,?)");
  const matchObservation = matchDb.db.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)");
  const seedMatch = (marketplace, externalId, title, priceCents) => {
    const now = new Date().toISOString();
    matchProduct.run(marketplace, externalId, title, `https://example.com/${externalId}`, now, now);
    matchObservation.run(marketplace, externalId, priceCents, new Date().toISOString());
  };
  seedMatch("trendyol", "MATCH001", "Samsung Galaxy A55 8GB 256GB Siyah Akıllı Telefon", 1800000);
  seedMatch("hepsiburada", "MATCH002", "Samsung Galaxy A55 256 GB 8 GB Ram Siyah Cep Telefonu", 1650000);
  seedMatch("n11", "MATCH003", "Samsung Galaxy A55 8/256 GB Siyah", 1720000);
  seedMatch("trendyol", "MATCH004", "Samsung Galaxy A55 Kılıf Silikon Kırmızı", 15000);
  seedMatch("n11", "MATCH005", "Samsung Galaxy A55 8GB 128GB Siyah Akıllı Telefon", 1200000);
  const matchGroups = groupProducts(matchDb.productsWithLatestPrice(), { minScore: 0.7 }).groups;
  if (matchGroups.length !== 1)
    throw new Error(`Ürün eşleştirme testi başarısız: ${matchGroups.length} grup bulundu (1 bekleniyordu).`);
  const matchGroup = matchGroups[0];
  if (matchGroup.offers.length !== 3)
    throw new Error(`Ürün eşleştirme kapsamı başarısız: ${matchGroup.offers.length} teklif (3 bekleniyordu).`);
  if (matchGroup.cheapest.marketplace !== "hepsiburada")
    throw new Error("Ürün eşleştirme en ucuz mağaza testi başarısız.");
  if (matchGroup.offers.some((offer) => offer.externalId === "MATCH004" || offer.externalId === "MATCH005"))
    throw new Error("Ürün eşleştirme aksesuar/kapasite sızıntısı testi başarısız.");
  matchDb.replaceProductGroups(matchGroups);
  const storedGroup = matchDb.listProductGroups(0, 10);
  if (storedGroup.length !== 1 || storedGroup[0].offers.length !== 3)
    throw new Error("Ürün eşleştirme veritabanı testi başarısız.");
  const linked = matchDb.productGroupFor("n11", "MATCH003");
  if (!linked || linked.offers.length !== 3)
    throw new Error("Ürün eşleştirme ürün-kimliği testi başarısız.");
  if (matchDb.productGroupFor("n11", "MATCH005") !== null)
    throw new Error("Eşleşmeyen ürün gruba bağlanmamalı.");
  matchDb.close();

  // --- Ağ hatası ayrımı: internet kesintisi mağaza karantinası açmamalı ---
  for (const message of [
    "net::ERR_INTERNET_DISCONNECTED",
    "net::ERR_NAME_NOT_RESOLVED",
    "net::ERR_CONNECTION_TIMED_OUT",
    "net::ERR_NETWORK_CHANGED",
    "Page.navigate zaman a\u015F\u0131m\u0131na u\u011Frad\u0131.",
    "fetch failed"
  ]) {
    if (!isNetworkFailure(new Error(message)))
      throw new Error(`A\u011F hatas\u0131 tan\u0131nmad\u0131: ${message}`);
  }
  for (const blocker of [new SourceBlocked("CAPTCHA veya eri\u015Fim engeli alg\u0131land\u0131"), new EdgeLaunchError("Tarama i\u00E7in Microsoft Edge a\u00E7\u0131lamad\u0131.")]) {
    if (isNetworkFailure(blocker))
      throw new Error("Ger\u00E7ek engel a\u011F hatas\u0131 say\u0131ld\u0131 (karantina a\u00E7\u0131lmazd\u0131).");
  }
  if (isNetworkFailure(new Error("\u00DCr\u00FCn kart\u0131 bulunamad\u0131.")))
    throw new Error("Site i\xE7eri\u011Fi hatas\u0131 a\u011F hatas\u0131 say\u0131ld\u0131.");
  // Kilitlenme korumas\u0131 s\u00F6z\u00FC ger\u00E7ekten reddetmeli (sonsuz bekleyen s\u00F6z testi).
  let watchdogFired = false;
  try {
    await withTimeout(new Promise(() => {}), 50, "test");
  } catch {
    watchdogFired = true;
  }
  if (!watchdogFired)
    throw new Error("Kilitlenme korumas\u0131 (\u200BwithTimeout) testi ba\u015Far\u0131s\u0131z.");

  db.close();
  console.log("DealRadar self-test: OK");
}
if (process.argv.includes("--self-test")) {
  await selfTest();
} else {
  if (false)
    ;
  if (!acquireSingleInstance()) {
    showAlreadyRunning();
  } else {
    const app = new App;
    process.on("SIGINT", () => void app.stop());
    process.on("SIGTERM", () => void app.stop());
    await app.start();
  }
}
