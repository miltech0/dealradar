// DealRadar — SQLite veri katmani (fiyat gecmisi, firsatlar, izleme listesi)

import { Database } from "bun:sqlite";
import { mkdirSync } from "fs";
import { join } from "path";
import { SCHEMA } from "./schema.js";
import { MAX_REASONABLE_PRICE_TRY } from "./marketplaces.js";
import { classifyTitle } from "./categories.js";

function median(sortedValues) {
  const count = sortedValues.length;
  if (!count)
    return null;
  const middle = Math.floor(count / 2);
  return count % 2 ? sortedValues[middle] : (sortedValues[middle - 1] + sortedValues[middle]) / 2;
}
/** Medyan mutlak sapma: normal fiyat oynaklığının sağlam (robust) ölçüsü. */
function medianAbsoluteDeviation(sortedValues, center) {
  if (!sortedValues.length)
    return 0;
  const deviations = sortedValues.map((value) => Math.abs(value - center)).sort((a, b) => a - b);
  return median(deviations) ?? 0;
}
function round1(value) {
  return Math.round(value * 10) / 10;
}

export class DealDatabase {
  db;
  constructor(dataDir, memory = false) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new Database(memory ? ":memory:" : join(dataDir, "prices.sqlite3"), { create: true });
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=20000;" + SCHEMA);
    this.migrate();
  }
  /**
   * Eski veritabanlarına yeni kolonları ekler. Var olan kayıtlar
   * "pazaryeri beyanı" olarak işaretlenir — hepsi observation_count=0
   * ile üretilmişti, yani gerçekten doğrulanmış değillerdi.
   */
  migrate() {
    const columns = new Set(this.db.query("PRAGMA table_info(local_deals)").all().map((row) => String(row.name)));
    if (!columns.has("provisional"))
      this.db.exec("ALTER TABLE local_deals ADD COLUMN provisional INTEGER NOT NULL DEFAULT 1");
    if (!columns.has("evidence"))
      this.db.exec("ALTER TABLE local_deals ADD COLUMN evidence TEXT NOT NULL DEFAULT 'marketplace'");
    // Sismirilmis liste fiyati korumasi (v0.11.3): beyan edilen referans ve
    // referansin kendi olcumumuze cekilip cekilmedigi saklanir.
    if (!columns.has("declared_reference_cents"))
      this.db.exec("ALTER TABLE local_deals ADD COLUMN declared_reference_cents INTEGER");
    if (!columns.has("reference_capped"))
      this.db.exec("ALTER TABLE local_deals ADD COLUMN reference_capped INTEGER NOT NULL DEFAULT 0");

    // v0.14.8: ürün kategorisi (ekran kartı, laptop, SSD...). Sınıflandırma
    // başlıktan yapılıyor; kolon sonradan eklendiği için mevcut satırlar
    // NULL kalır ve backfillCategories() tarafından doldurulur.
    const productColumns = new Set(this.db.query("PRAGMA table_info(products)").all().map((row) => String(row.name)));
    if (!productColumns.has("category"))
      this.db.exec("ALTER TABLE products ADD COLUMN category TEXT");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_products_category ON products(category)");
  }

  /**
   * Kategorisi olmayan ürünleri tek geçişte sınıflandırır.
   * Yeni kurulumda boş, mevcut veritabanında ~47 bin satır: birkaç yüz ms.
   * app_meta damgası sayesinde her açılışta tekrar çalışmaz.
   */
  backfillCategories(force = false) {
    // Kural seti değiştiğinde bu sürümü artır: mevcut ürünler yeniden
    // sınıflandırılır (v7 = aparat aksesuarı, PSU ifadesi 3.5).
    const marker = "migration:categories-v7";
    if (!force && this.metaGet(marker))
      return 0;
    // Damga yoksa kural seti değişmiş demektir: NULL satırlar yetmez, hepsi
    // yeniden sınıflandırılmalı (yoksa v2'nin yanlış etiketleri kalıcı olur).
    const rows = this.db.query("SELECT marketplace, external_id, title FROM products").all();
    if (rows.length) {
      const update = this.db.query("UPDATE products SET category=? WHERE marketplace=? AND external_id=?");
      this.db.transaction(() => {
        for (const row of rows)
          update.run(classifyTitle(row.title), row.marketplace, row.external_id);
      })();
    }
    this.metaSet(marker, new Date().toISOString());
    return rows.length;
  }

  /** Kategori başına ürün sayısı — arayüzdeki filtre çipleri için. */
  categoryCounts() {
    return this.db.query(`
      SELECT COALESCE(category,'diger') AS category, COUNT(*) AS count
      FROM products GROUP BY COALESCE(category,'diger') ORDER BY count DESC
    `).all().map((row) => ({ category: String(row.category), count: Number(row.count) }));
  }
  /** app_meta'dan serbest metin okur (yoksa null). */
  metaGet(key) {
    const row = this.db.query("SELECT value FROM app_meta WHERE key=?").get(key);
    return row ? String(row.value) : null;
  }
  metaSet(key, value) {
    this.db.query("INSERT INTO app_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value));
  }
  /**
   * Arka arkaya kaç turdur ürün alınamadı? Sayaç app_meta'da tutulur,
   * böylece program yeniden başlasa da sessiz bozulma geçmişi kaybolmaz.
   */
  noteEmptyStreak(marketplace, products) {
    const key = `empty_streak:${marketplace}`;
    if (Number(products) > 0) {
      if (this.metaGet(key))
        this.metaSet(key, "0");
      return 0;
    }
    const next = Number(this.metaGet(key) || 0) + 1;
    this.metaSet(key, String(next));
    return next;
  }
  /**
   * Sağlık raporu: her mağaza için son başarı, son hata, karantina ve
   * boş tur sayacı. Sessiz bozulma alarmı bunu kullanır.
   */
  healthReport(hoursSinceSuccess = 26) {
    const markets = ["trendyol", "hepsiburada", "n11", "amazon"];
    const rows = this.db.query(`
      SELECT m.marketplace,m.last_success,m.last_error,m.last_attempt,m.last_products,m.last_categories,
             h.paused_until,h.failure_count
      FROM marketplace_status m LEFT JOIN source_health h ON h.marketplace=m.marketplace
    `).all();
    const byName = new Map(rows.map((row) => [String(row.marketplace), row]));
    const staleMs = Math.max(1, Number(hoursSinceSuccess || 26)) * 3600000;
    const now = Date.now();
    return markets.map((name) => {
      const row = byName.get(name) || {};
      const lastSuccess = row.last_success ? String(row.last_success) : null;
      const lastAttempt = row.last_attempt ? String(row.last_attempt) : null;
      const pausedUntil = row.paused_until ? String(row.paused_until) : null;
      const paused = pausedUntil ? Date.parse(pausedUntil) > now : false;
      const successAgeHours = lastSuccess ? (now - Date.parse(lastSuccess)) / 3600000 : null;
      return {
        marketplace: name,
        lastSuccess,
        lastError: row.last_error ? String(row.last_error) : null,
        lastAttempt,
        lastProducts: Number(row.last_products || 0),
        lastCategories: Number(row.last_categories || 0),
        pausedUntil,
        paused,
        failureCount: Number(row.failure_count || 0),
        emptyStreak: Number(this.metaGet(`empty_streak:${name}`) || 0),
        successAgeHours: successAgeHours == null ? null : Math.round(successAgeHours * 10) / 10,
        stale: lastSuccess ? now - Date.parse(lastSuccess) > staleMs : true
      };
    });
  }
  close() {
    this.db.close();
  }
  /**
   * 30 günlük referans penceresi: fiyat + zaman damgası çiftleri.
   * Zaman damgası, olgunluk kapısı ve oynaklık testi için gerekli.
   */
  referenceWindow(product, days = 30) {
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    return this.db.query("SELECT price_cents,observed_at FROM price_observations WHERE marketplace=? AND external_id=? AND observed_at>=? ORDER BY observed_at")
      .all(product.marketplace, product.externalId, cutoff)
      .map((row) => ({ price: Number(row.price_cents) / 100, observedAt: String(row.observed_at) }))
      .filter((item) => item.price > 0 && item.price <= MAX_REASONABLE_PRICE_TRY && item.price <= product.currentPrice * 3);
  }
  referencePrices(product, days = 30) {
    return this.referenceWindow(product, days).map((item) => item.price);
  }
  recordProduct(product) {
    if (!(product.currentPrice > 0 && product.currentPrice <= MAX_REASONABLE_PRICE_TRY))
      return;
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.query(`INSERT INTO products (marketplace,external_id,title,url,image_url,first_seen,last_seen,category) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(marketplace,external_id) DO UPDATE SET title=excluded.title,url=excluded.url,image_url=excluded.image_url,last_seen=excluded.last_seen,category=excluded.category`).run(product.marketplace, product.externalId, product.title, product.url, product.imageUrl || null, now, now, classifyTitle(product.title));
      this.db.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)").run(product.marketplace, product.externalId, Math.round(product.currentPrice * 100), now);
    })();
  }
  recentlyRecorded(product, hours = 72) {
    const cutoff = new Date(Date.now() - hours * 3600000).toISOString();
    const row = this.db.query("SELECT current_price_cents FROM local_deals WHERE marketplace=? AND external_id=? AND found_at>=? ORDER BY found_at DESC LIMIT 1").get(product.marketplace, product.externalId, cutoff);
    return Boolean(row && Number(row.current_price_cents) <= Math.round(product.currentPrice * 100));
  }
  recordDeal(deal) {
    const p = deal.product;
    if (!(p.currentPrice > 0 && p.currentPrice <= MAX_REASONABLE_PRICE_TRY))
      return;
    if (!(deal.referencePrice > p.currentPrice && deal.referencePrice <= p.currentPrice * 3 && deal.referencePrice <= MAX_REASONABLE_PRICE_TRY))
      return;
    const declared = Number.isFinite(Number(deal.declaredReferencePrice)) ? Math.round(Number(deal.declaredReferencePrice) * 100) : null;
    this.db.query("INSERT INTO local_deals (marketplace,external_id,title,url,current_price_cents,reference_price_cents,drop_percent,observation_count,found_at,provisional,evidence,declared_reference_cents,reference_capped) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(p.marketplace, p.externalId, p.title, p.url, Math.round(p.currentPrice * 100), Math.round(deal.referencePrice * 100), deal.dropPercent, deal.observationCount, new Date().toISOString(), deal.provisional ? 1 : 0, String(deal.evidence || "marketplace"), declared, deal.referenceCapped ? 1 : 0);
  }
  listDeals(limit = 500, includeProvisional = true) {
    return this.db.query(`
      SELECT d.id,d.marketplace,d.external_id,d.title,d.url,d.current_price_cents,d.reference_price_cents,
             d.drop_percent,d.observation_count,d.found_at,d.provisional,d.evidence,
             d.declared_reference_cents,d.reference_capped,
             (SELECT MIN(o.price_cents) FROM price_observations o WHERE o.marketplace=d.marketplace AND o.external_id=d.external_id) AS minimum_price_cents
      FROM local_deals d ${includeProvisional ? "" : "WHERE d.provisional=0"} ORDER BY d.found_at DESC LIMIT ?
    `).all(limit).map((row) => ({
      id: Number(row.id),
      marketplace: String(row.marketplace),
      externalId: String(row.external_id),
      title: String(row.title),
      url: String(row.url),
      currentPrice: Number(row.current_price_cents) / 100,
      referencePrice: Number(row.reference_price_cents) / 100,
      dropPercent: Number(row.drop_percent),
      observationCount: Number(row.observation_count),
      foundAt: String(row.found_at),
      provisional: Number(row.provisional || 0) === 1,
      evidence: String(row.evidence || "marketplace"),
      declaredReferencePrice: row.declared_reference_cents == null ? null : Number(row.declared_reference_cents) / 100,
      referenceCapped: Number(row.reference_capped || 0) === 1,
      confidenceScore: this.confidenceScore(Number(row.observation_count)),
      isLowestRecorded: Number(row.current_price_cents) <= Number(row.minimum_price_cents || row.current_price_cents)
    }));
  }
  confidenceScore(observationCount) {
    if (observationCount >= 10)
      return 98;
    if (observationCount >= 5)
      return 94;
    if (observationCount >= 3)
      return 89;
    if (observationCount >= 2)
      return 84;
    if (observationCount === 1)
      return 76;
    return 70;
  }
  /**
   * Mağazalar arası eşleştirme için: her ürünün EN SON fiyatı.
   * Eşleştirme tamamen bellekte yapılır; bu sorgu 20k üründe ~200 ms.
   */
  productsWithLatestPrice() {
    const rows = this.db.query(`SELECT p.marketplace,p.external_id,p.title,p.url,p.image_url,
      (SELECT o.price_cents FROM price_observations o
        WHERE o.marketplace=p.marketplace AND o.external_id=p.external_id
        ORDER BY o.observed_at DESC, o.id DESC LIMIT 1) AS price_cents
      FROM products p`).all();
    return rows
      .filter((row) => row.price_cents > 0)
      .map((row) => ({
        marketplace: row.marketplace,
        externalId: row.external_id,
        title: row.title,
        url: row.url,
        imageUrl: row.image_url,
        price: row.price_cents / 100
      }));
  }
  /** Eşleştirme sonucunu tümüyle yeniler (eski gruplar silinir). */
  replaceProductGroups(groups) {
    const now = new Date().toISOString();
    const insertGroup = this.db.query(`INSERT INTO product_groups
      (group_key,title,cheapest_marketplace,cheapest_external_id,cheapest_price_cents,priciest_price_cents,savings_percent,savings_cents,offers_json,computed_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`);
    const insertOffer = this.db.query("INSERT INTO product_group_offers (marketplace,external_id,group_key,price_cents) VALUES (?,?,?,?)");
    this.db.transaction(() => {
      this.db.query("DELETE FROM product_groups").run();
      this.db.query("DELETE FROM product_group_offers").run();
      for (const group of groups) {
        const prices = group.offers.map((offer) => Math.round(offer.price * 100));
        insertGroup.run(group.key, group.title, group.cheapest.marketplace, group.cheapest.externalId,
          Math.round(group.cheapest.price * 100), Math.max(...prices), group.savingsPercent,
          Math.round(group.savingsAmount * 100), JSON.stringify(group.offers), now);
        for (const offer of group.offers)
          insertOffer.run(offer.marketplace, offer.externalId, group.key, Math.round(offer.price * 100));
      }
      this.metaSet("compare:lastRun", now);
      this.metaSet("compare:groupCount", String(groups.length));
    })();
    return groups.length;
  }
  listProductGroups(minSavings = 0, limit = 200) {
    const rows = this.db.query(`SELECT * FROM product_groups WHERE savings_percent>=? ORDER BY savings_percent DESC LIMIT ?`).all(minSavings, limit);
    return rows.map((row) => ({
      key: row.group_key,
      title: row.title,
      cheapestMarketplace: row.cheapest_marketplace,
      cheapestExternalId: row.cheapest_external_id,
      cheapestPrice: Number(row.cheapest_price_cents) / 100,
      priciestPrice: Number(row.priciest_price_cents) / 100,
      savingsPercent: Number(row.savings_percent),
      savingsAmount: Number(row.savings_cents) / 100,
      offers: JSON.parse(row.offers_json),
      computedAt: row.computed_at
    }));
  }
  /** Bir ürünün dahil olduğu eşleşme grubu (varsa). */
  productGroupFor(marketplace, externalId) {
    const link = this.db.query("SELECT group_key FROM product_group_offers WHERE marketplace=? AND external_id=?").get(marketplace, externalId);
    if (!link)
      return null;
    const row = this.db.query("SELECT * FROM product_groups WHERE group_key=?").get(link.group_key);
    if (!row)
      return null;
    return {
      key: row.group_key,
      title: row.title,
      savingsPercent: Number(row.savings_percent),
      savingsAmount: Number(row.savings_cents) / 100,
      cheapestMarketplace: row.cheapest_marketplace,
      offers: JSON.parse(row.offers_json)
    };
  }
  compareStats() {
    return {
      groupCount: Number(this.metaGet("compare:groupCount") || 0),
      lastRun: this.metaGet("compare:lastRun") || null
    };
  }
  /**
   * Son görülen ürünler. `category` verilirse yalnızca o kategoridekiler
   * döner ("sadece ekran kartları" isteği buradan karşılanır).
   */
  listRecentProducts(limit = 300, since, category = null) {
    const rowLimit = Math.max(limit * 4, 600);
    const filters = [];
    const params = [];
    if (since) {
      filters.push("o.observed_at>=?");
      params.push(since);
    }
    if (category && category !== "hepsi") {
      filters.push("p.category=?");
      params.push(String(category));
    }
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    const rows = this.db.query(`
          SELECT o.id,o.marketplace,o.external_id,o.price_cents,o.observed_at,p.title,p.url,p.category,
                 (SELECT COUNT(*) FROM price_observations x WHERE x.marketplace=o.marketplace AND x.external_id=o.external_id) AS observation_count,
                 (SELECT MIN(x.price_cents) FROM price_observations x WHERE x.marketplace=o.marketplace AND x.external_id=o.external_id) AS lowest_price_cents,
                 (SELECT MAX(x.price_cents) FROM price_observations x WHERE x.marketplace=o.marketplace AND x.external_id=o.external_id) AS highest_price_cents,
                 EXISTS(SELECT 1 FROM watchlist w WHERE w.marketplace=o.marketplace AND w.external_id=o.external_id) AS is_watched
          FROM price_observations o
          JOIN products p ON p.marketplace=o.marketplace AND p.external_id=o.external_id
          ${where}
          ORDER BY o.id DESC LIMIT ?
        `).all(...params, rowLimit);
    const seen = new Set();
    const result = [];
    for (const row of rows) {
      const key = `${row.marketplace}:${row.external_id}`;
      if (seen.has(key))
        continue;
      seen.add(key);
      result.push({
        marketplace: String(row.marketplace),
        externalId: String(row.external_id),
        title: String(row.title),
        url: String(row.url),
        category: String(row.category || "diger"),
        currentPrice: Number(row.price_cents) / 100,
        observedAt: String(row.observed_at),
        observationCount: Number(row.observation_count),
        lowestPrice: Number(row.lowest_price_cents) / 100,
        highestPrice: Number(row.highest_price_cents) / 100,
        isWatched: Boolean(row.is_watched)
      });
      if (result.length >= limit)
        break;
    }
    return result;
  }
  /**
   * "Yeni dip" sinyali: fiyat, en az `minAgeHours` saat önce görülmüş
   * 90 günlük en düşük fiyatın altına indiyse gerçek bir kırılma var demektir.
   * Genç gözlemler dışlanır — aynı düşüşün tekrar tekrar bildirilmesini önler.
   */
  lowestPriceSignal(product, minDropPercent = 3, minAgeHours = 24, days = 90) {
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    const settledBefore = new Date(Date.now() - minAgeHours * 3600000).toISOString();
    const row = this.db.query(`
      SELECT MIN(price_cents) AS low, MAX(observed_at) AS newest, COUNT(*) AS n
      FROM price_observations
      WHERE marketplace=? AND external_id=? AND observed_at>=? AND observed_at<=?
    `).get(product.marketplace, product.externalId, cutoff, settledBefore);
    if (row?.low == null)
      return null;
    const lowest = Number(row.low) / 100;
    if (!(lowest > 0) || lowest > MAX_REASONABLE_PRICE_TRY)
      return null;
    const dropPercent = round1((lowest - product.currentPrice) / lowest * 100);
    if (!(dropPercent >= minDropPercent))
      return null;
    const n = Number(row.n || 0);
    return {
      lowest,
      dropPercent,
      observationCount: n,
      spanHours: round1(Math.max(0, (Date.now() - Date.parse(String(row.newest))) / 3600000)),
      provisional: n < 2
    };
  }
  /**
   * Mağaza geneli fiyat kayması: son 24 saatte gözlenen fiyatlar, bu
   * ürünlerin önceki haftaki fiyatlarına göre yüzde kaç değişti (medyan).
   * Mağaza çapında bir indirim günüyse tek tek ürün indirimleri yanıltıcı olur.
   */
  marketplaceDrift(marketplace, recentHours = 24) {
    const recentCutoff = new Date(Date.now() - recentHours * 3600000).toISOString();
    const baselineCutoff = new Date(Date.now() - (recentHours + 168) * 3600000).toISOString();
    const rows = this.db.query(`
      SELECT r.external_id AS id, MIN(r.price_cents) AS recent, MIN(b.price_cents) AS baseline
      FROM (SELECT external_id,price_cents FROM price_observations WHERE marketplace=? AND observed_at>=?) r
      JOIN (SELECT external_id,price_cents FROM price_observations WHERE marketplace=? AND observed_at>=? AND observed_at<?) b
        ON b.external_id=r.external_id
      GROUP BY r.external_id
    `).all(marketplace, recentCutoff, marketplace, baselineCutoff, recentCutoff);
    const changes = rows
      .map((row) => Number(row.baseline) > 0 ? (Number(row.recent) - Number(row.baseline)) / Number(row.baseline) * 100 : null)
      .filter((value) => value != null && Number.isFinite(value));
    if (changes.length < 3)
      return null;
    changes.sort((a, b) => a - b);
    const mid = Math.floor(changes.length / 2);
    const median = changes.length % 2 ? changes[mid] : (changes[mid - 1] + changes[mid]) / 2;
    return { marketplace, sampleSize: changes.length, percent: round1(median) };
  }
  /**
   * Bildirim defteri: bu ürüne en son ne zaman, hangi fiyatla haber verildi?
   * Tekrar bildirim politikası bu kayda dayanır.
   */
  lastNotification(marketplace, externalId, kind = "deal") {
    const row = this.db.query("SELECT price_cents, notified_at FROM notification_log WHERE marketplace=? AND external_id=? AND kind=?")
      .get(marketplace, externalId, kind);
    if (!row)
      return null;
    return { price: Number(row.price_cents) / 100, at: String(row.notified_at) };
  }
  /** Bildirimi deftere işler (aynı ürün+kind için son kayıt tutulur). */
  recordNotification(marketplace, externalId, kind, price) {
    this.db.query(`INSERT INTO notification_log (marketplace,external_id,kind,price_cents,notified_at) VALUES (?,?,?,?,?)
      ON CONFLICT(marketplace,external_id,kind) DO UPDATE SET price_cents=excluded.price_cents, notified_at=excluded.notified_at`)
      .run(marketplace, externalId, kind, Math.round(Number(price) * 100), new Date().toISOString());
  }
  /**
   * Fiyat geçmişi özeti: bildirime "90 günde en düşük X, ortalama Y" satırı
   * eklemek için. Yeterli ölçüm yoksa null döner (uydurma istatistik yok).
   */
  priceHistorySummary(product, days = 90) {
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    const row = this.db.query(`
      SELECT MIN(price_cents) AS low, MAX(price_cents) AS high, AVG(price_cents) AS avg,
             COUNT(*) AS n, MIN(observed_at) AS first, MAX(observed_at) AS last
      FROM price_observations WHERE marketplace=? AND external_id=? AND observed_at>=?
    `).get(product.marketplace, product.externalId, cutoff);
    const n = Number(row?.n || 0);
    if (!row || n < 2 || row.low == null)
      return null;
    return {
      lowest: Number(row.low) / 100,
      highest: Number(row.high) / 100,
      average: Math.round(Number(row.avg)) / 100,
      observations: n,
      spanHours: Math.round(Math.max(0, (Date.parse(String(row.last)) - Date.parse(String(row.first))) / 3600000)),
      days
    };
  }
  /** Bu fiyat, ürünün kaydedilmiş en düşük fiyatı mı (veya ona çok yakın mı)? */
  isLowestRecorded(product) {
    const row = this.db.query("SELECT MIN(price_cents) AS low FROM price_observations WHERE marketplace=? AND external_id=?")
      .get(product.marketplace, product.externalId);
    if (row?.low == null)
      return false;
    const lowest = Number(row.low) / 100;
    return lowest > 0 && product.currentPrice <= lowest * 1.001;
  }
  /**
   * Geçmiş indirimleri bir kez gözden geçirir: pazaryeri beyanına dayanan ve
   * bizim gördüğümüz en yüksek fiyatla uyuşmayan referanslar düzeltilir.
   * Düzeltilmiş hâliyle eşiği geçemeyen kayıt silinir (uydurma indirimdi).
   */
  sanitizeInflatedReferencesOnce(tag, settings) {
    const marker = `migration:${tag}`;
    if (this.metaGet(marker))
      return { removed: 0, capped: 0 };
    const rows = this.db.query(`
      SELECT id,marketplace,external_id,current_price_cents,reference_price_cents
      FROM local_deals WHERE coalesce(reference_capped,0)=0 AND evidence='marketplace'
    `).all();
    let removed = 0, capped = 0;
    for (const row of rows) {
      const ceilingInfo = this.declaredReferenceCeiling(
        { marketplace: String(row.marketplace), externalId: String(row.external_id) },
        Number(settings?.declaredReferenceTolerancePercent ?? 10)
      );
      if (!ceilingInfo)
        continue;
      const currentPrice = Number(row.current_price_cents) / 100;
      const referencePrice = Number(row.reference_price_cents) / 100;
      if (!(referencePrice > ceilingInfo.ceiling))
        continue;
      const cappedReference = ceilingInfo.observedMax;
      const cappedDrop = round1((cappedReference - currentPrice) / cappedReference * 100);
      if (cappedDrop < Number(settings?.dropThresholdPercent ?? 30) || !(cappedReference > currentPrice)) {
        this.db.query("DELETE FROM local_deals WHERE id=?").run(row.id);
        removed += 1;
        continue;
      }
      this.db.query("UPDATE local_deals SET declared_reference_cents=?,reference_price_cents=?,drop_percent=?,reference_capped=1 WHERE id=?")
        .run(Math.round(referencePrice * 100), Math.round(cappedReference * 100), cappedDrop, row.id);
      capped += 1;
    }
    this.metaSet(marker, new Date().toISOString());
    return { removed, capped };
  }
  /**
   * Pazaryerinin beyan ettiği "eski fiyat"ın kabul edilebilir üst sınırı.
   * Kendi gözlemlerimizin en yükseğine tolerans uygulanır. Tek ölçüm varsa
   * daha temkinli davranılır (beyan, gözlemin 2.5 katından fazlaysa şişirilmiş
   * sayılır): ürünü ilk kez görüyor olabiliriz ve o an zaten indirimde olabilir.
   * Hiç gözlem yoksa null döner — o durumda beyana güvenmekten başka yol yok.
   */
  declaredReferenceCeiling(product, tolerancePercent = 10, days = 90) {
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    const row = this.db.query(`
      SELECT MAX(price_cents) AS high, COUNT(*) AS n
      FROM price_observations
      WHERE marketplace=? AND external_id=? AND observed_at>=?
    `).get(product.marketplace, product.externalId, cutoff);
    if (row?.high == null)
      return null;
    const observedMax = Number(row.high) / 100;
    const count = Number(row.n);
    if (!(observedMax > 0) || observedMax > MAX_REASONABLE_PRICE_TRY)
      return null;
    const tolerance = 1 + Math.max(0, Number(tolerancePercent || 0)) / 100;
    const factor = count >= 2 ? tolerance : Math.max(2.5, tolerance);
    return { observedMax, count, factor, ceiling: observedMax * factor };
  }
  /**
   * Fırsat değerlendirmesi. İki yol var:
   *  1) Kendi fiyat geçmişimiz (medyan referans) — `evidence: "history"`
   *  2) Pazaryerinin beyan ettiği eski fiyat — `evidence: "marketplace"`
   *
   * Olgunluk kapısı: yeterli ölçüm ve zaman aralığı yoksa fırsat
   * `provisional: true` olarak işaretlenir; doğrulanmış sayılmaz.
   * Oynaklık testi: düşüş, geçmişin normal dalgalanmasının (MAD) en az
   * `volatilityZMin` katı olmalı — sabit salınımı indirim sanmayı engeller.
   */
  evaluate(product, settings) {
    if (!(product.currentPrice > 0 && product.currentPrice <= MAX_REASONABLE_PRICE_TRY))
      return null;
    const window = this.referenceWindow(product);
    const prices = window.map((item) => item.price);
    const minObservations = Math.max(1, Number(settings.maturityMinObservations ?? 3));
    const minSpanHours = Math.max(0, Number(settings.maturityMinSpanHours ?? 12));
    const gateActive = settings.requireMatureEvidence !== false;
    const zMin = Number(settings.volatilityZMin ?? 3);
    let deal = null;
    if (product.currentPrice >= settings.minimumPriceTry && prices.length >= 1) {
      const sorted = [...prices].sort((a, b) => a - b);
      const referencePrice = median(sorted);
      const dropPercent = round1((referencePrice - product.currentPrice) / referencePrice * 100);
      const oldest = Date.parse(window[0].observedAt);
      const newest = Date.parse(window.at(-1).observedAt);
      const spanHours = Number.isFinite(oldest) && Number.isFinite(newest) ? Math.max(0, (newest - oldest) / 3600000) : 0;
      const mature = prices.length >= minObservations && spanHours >= minSpanHours;
      const provisional = gateActive ? !mature : false;
      const requiredDrop = mature ? settings.dropThresholdPercent : Math.max(40, settings.dropThresholdPercent);
      const plausibleReference = referencePrice > product.currentPrice && referencePrice <= product.currentPrice * 3;
      const spread = medianAbsoluteDeviation(sorted, referencePrice);
      const volatility = spread > 0 ? (referencePrice - product.currentPrice) / (1.4826 * spread) : Infinity;
      if (plausibleReference && dropPercent >= requiredDrop && volatility >= zMin && !this.recentlyRecorded(product)) {
        deal = {
          product,
          referencePrice,
          dropPercent,
          observationCount: prices.length,
          evidence: "history",
          provisional,
          spanHours: round1(spanHours),
          volatility: Number.isFinite(volatility) ? round1(volatility) : null,
          isLowestRecorded: this.isLowestRecorded(product)
        };
      }
    }
    if (!deal && product.originalPrice && product.currentPrice >= settings.minimumPriceTry) {
      const declaredReference = product.originalPrice;
      // Şişirilmiş liste fiyatı koruması: pazaryeri "2.999 TL → 1.999 TL"
      // diyebilir ama biz o ürünü hiç 2.999 TL'de görmediysek bu indirim
      // uydurma olabilir. Beyan, kendi gözlemlediğimiz en yüksek fiyatın
      // tolerans yüzdesinden fazla üstündeyse beyana güvenilmez ve referans
      // kendi ölçümümüze çekilir. Çekilmiş referansla eşiği geçemeyen
      // fırsat hiç üretilmez.
      const tolerancePercent = Number(settings.declaredReferenceTolerancePercent ?? 10);
      const ceilingInfo = settings.capDeclaredReference === false ? null : this.declaredReferenceCeiling(product, tolerancePercent);
      const capped = Boolean(ceilingInfo && declaredReference > ceilingInfo.ceiling);
      const referencePrice = capped ? ceilingInfo.observedMax : declaredReference;
      const dropPercent = round1((referencePrice - product.currentPrice) / referencePrice * 100);
      const plausibleReference = referencePrice > product.currentPrice && referencePrice <= product.currentPrice * 3;
      if (plausibleReference && dropPercent >= settings.dropThresholdPercent && !this.recentlyRecorded(product)) {
        deal = {
          product,
          referencePrice,
          dropPercent,
          observationCount: 0,
          evidence: "marketplace",
          provisional: true,
          spanHours: 0,
          volatility: null,
          isLowestRecorded: this.isLowestRecorded(product),
          declaredReferencePrice: capped ? declaredReference : undefined,
          referenceCapped: capped
        };
      }
    }
    // 3) Yeni dip: 90 günün en düşüğünün altına inildi mi?
    if (!deal) {
      const dip = this.lowestPriceSignal(product);
      if (dip && !this.recentlyRecorded(product)) {
        deal = {
          product,
          referencePrice: dip.lowest,
          dropPercent: dip.dropPercent,
          observationCount: dip.observationCount,
          evidence: "lowest",
          provisional: dip.provisional || dip.observationCount < minObservations,
          spanHours: dip.spanHours,
          volatility: null,
          isLowestRecorded: true
        };
      }
    }
    this.recordProduct(product);
    return deal;
  }
  getPage(marketplace, key) {
    const row = this.db.query("SELECT page_number FROM crawl_state WHERE marketplace=? AND seed_key=?").get(marketplace, key);
    return row ? Number(row.page_number) : 1;
  }
  setPage(marketplace, key, page) {
    this.db.query(`INSERT INTO crawl_state (marketplace,seed_key,page_number,updated_at) VALUES (?,?,?,?) ON CONFLICT(marketplace,seed_key) DO UPDATE SET page_number=excluded.page_number,updated_at=excluded.updated_at`).run(marketplace, key, page, new Date().toISOString());
  }
  pausedUntil(marketplace) {
    const row = this.db.query("SELECT paused_until FROM source_health WHERE marketplace=?").get(marketplace);
    return row?.paused_until ? new Date(String(row.paused_until)) : null;
  }
  sourceSuccess(marketplace, products = 0, categories = 0) {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.query("DELETE FROM source_health WHERE marketplace=?").run(marketplace);
      this.db.query(`
        INSERT INTO marketplace_status (marketplace,last_success,last_error,last_attempt,last_products,last_categories)
        VALUES (?,?,?,?,?,?)
        ON CONFLICT(marketplace) DO UPDATE SET
          last_success=excluded.last_success,last_error=NULL,last_attempt=excluded.last_attempt,
          last_products=excluded.last_products,last_categories=excluded.last_categories
      `).run(marketplace, now, null, now, products, categories);
    })();
  }
  sourceFailure(marketplace, error) {
    const row = this.db.query("SELECT failure_count FROM source_health WHERE marketplace=?").get(marketplace);
    const failures = Number(row?.failure_count || 0) + 1;
    const hours = Math.min(48, 6 * 2 ** (failures - 1));
    const until = new Date(Date.now() + hours * 3600000);
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.query(`INSERT INTO source_health (marketplace,failure_count,paused_until,last_error,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(marketplace) DO UPDATE SET failure_count=excluded.failure_count,paused_until=excluded.paused_until,last_error=excluded.last_error,updated_at=excluded.updated_at`).run(marketplace, failures, until.toISOString(), error.slice(0, 500), now);
      this.db.query(`
        INSERT INTO marketplace_status (marketplace,last_success,last_error,last_attempt,last_products,last_categories)
        VALUES (?,?,?,?,0,0)
        ON CONFLICT(marketplace) DO UPDATE SET last_error=excluded.last_error,last_attempt=excluded.last_attempt
      `).run(marketplace, null, error.slice(0, 500), now);
    })();
    return until;
  }
  listMarketplaceStatus() {
    const names = ["trendyol", "hepsiburada", "n11", "amazon"];
    return names.map((marketplace) => {
      const row = this.db.query(`
        SELECT s.last_success,s.last_error,s.last_attempt,s.last_products,s.last_categories,
               h.failure_count,h.paused_until
        FROM (SELECT ? AS marketplace) m
        LEFT JOIN marketplace_status s ON s.marketplace=m.marketplace
        LEFT JOIN source_health h ON h.marketplace=m.marketplace
      `).get(marketplace);
      const pausedUntil = row?.paused_until ? String(row.paused_until) : null;
      const blocked = pausedUntil ? new Date(pausedUntil).getTime() > Date.now() : false;
      return {
        marketplace,
        status: blocked ? "blocked" : row?.last_success ? "healthy" : row?.last_error ? "waiting" : "new",
        lastSuccess: row?.last_success ? String(row.last_success) : null,
        lastError: row?.last_error ? String(row.last_error) : null,
        lastAttempt: row?.last_attempt ? String(row.last_attempt) : null,
        pausedUntil,
        failureCount: Number(row?.failure_count || 0),
        lastProducts: Number(row?.last_products || 0),
        lastCategories: Number(row?.last_categories || 0)
      };
    });
  }
  productHistory(marketplace, externalId, days = 45) {
    const product = this.db.query("SELECT title,url FROM products WHERE marketplace=? AND external_id=?").get(marketplace, externalId);
    if (!product)
      return null;
    const cutoff = new Date(Date.now() - Math.max(1, Math.min(365, days)) * 86400000).toISOString();
    const rows = this.db.query(`
      SELECT price_cents,observed_at FROM price_observations
      WHERE marketplace=? AND external_id=? AND observed_at>=?
      ORDER BY observed_at ASC LIMIT 1000
    `).all(marketplace, externalId, cutoff);
    if (!rows.length)
      return null;
    const points = rows.map((row) => ({ price: Number(row.price_cents) / 100, observedAt: String(row.observed_at) }));
    const values = points.map((point) => point.price).sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    const medianPrice = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
    const currentPrice = points.at(-1).price;
    const lowestPrice = values[0];
    return {
      marketplace,
      externalId,
      title: String(product.title),
      url: String(product.url),
      points,
      currentPrice,
      lowestPrice,
      highestPrice: values.at(-1),
      medianPrice,
      observationCount: points.length,
      isLowestRecorded: currentPrice <= lowestPrice
    };
  }
  addWatch(marketplace, externalId, targetPrice) {
    const product = this.db.query("SELECT title,url FROM products WHERE marketplace=? AND external_id=?").get(marketplace, externalId);
    if (!product)
      throw new Error("Takibe al\u0131nacak \xFCr\xFCn yerel katalogda bulunamad\u0131.");
    const target = targetPrice == null || targetPrice <= 0 ? null : Math.round(targetPrice * 100);
    this.db.query(`
      INSERT INTO watchlist (marketplace,external_id,title,url,target_price_cents,created_at)
      VALUES (?,?,?,?,?,?)
      ON CONFLICT(marketplace,external_id) DO UPDATE SET
        title=excluded.title,url=excluded.url,target_price_cents=excluded.target_price_cents
    `).run(marketplace, externalId, String(product.title), String(product.url), target, new Date().toISOString());
    return this.listWatchlist().find((item) => item.marketplace === marketplace && item.externalId === externalId);
  }
  removeWatch(marketplace, externalId) {
    this.db.transaction(() => {
      this.db.query("DELETE FROM watchlist WHERE marketplace=? AND external_id=?").run(marketplace, externalId);
      this.db.query("DELETE FROM watch_alerts WHERE marketplace=? AND external_id=?").run(marketplace, externalId);
    })();
  }
  /**
   * Hedef fiyata ulaşmış ve bildirilmeyi hak eden izleme kayıtları.
   * Tekrar bildirim koruması: son bildirimden `cooldownHours` geçmediyse
   * ve fiyat önceki bildirilen fiyatın %1 altına inmediyse atlanır.
   */
  pendingWatchAlerts(cooldownHours = 12) {
    const cutoff = new Date(Date.now() - cooldownHours * 3600000).toISOString();
    return this.db.query(`
      SELECT w.marketplace,w.external_id,w.title,w.url,w.target_price_cents,
             (SELECT o.price_cents FROM price_observations o WHERE o.marketplace=w.marketplace AND o.external_id=w.external_id ORDER BY o.id DESC LIMIT 1) AS current_price_cents,
             (SELECT MIN(o.price_cents) FROM price_observations o WHERE o.marketplace=w.marketplace AND o.external_id=w.external_id) AS lowest_price_cents,
             (SELECT COUNT(*) FROM price_observations o WHERE o.marketplace=w.marketplace AND o.external_id=w.external_id) AS observation_count,
             a.price_cents AS alerted_price_cents,a.notified_at
      FROM watchlist w
      LEFT JOIN watch_alerts a ON a.marketplace=w.marketplace AND a.external_id=w.external_id
      WHERE w.target_price_cents IS NOT NULL
    `).all().flatMap((row) => {
      const target = Number(row.target_price_cents);
      if (!Number.isFinite(target) || target <= 0)
        return [];
      if (row.current_price_cents == null)
        return [];
      const current = Number(row.current_price_cents);
      if (!(current > 0) || current > target)
        return [];
      const alertedPrice = row.alerted_price_cents == null ? null : Number(row.alerted_price_cents);
      const notifiedAt = row.notified_at ? String(row.notified_at) : null;
      const cooldownPassed = !notifiedAt || notifiedAt < cutoff;
      const droppedFurther = alertedPrice != null && current < alertedPrice * 0.99;
      if (!cooldownPassed && !droppedFurther)
        return [];
      return [{
        marketplace: String(row.marketplace),
        externalId: String(row.external_id),
        title: String(row.title),
        url: String(row.url),
        currentPrice: current / 100,
        targetPrice: target / 100,
        lowestPrice: row.lowest_price_cents == null ? null : Number(row.lowest_price_cents) / 100,
        observationCount: Number(row.observation_count || 0),
        previouslyNotified: Boolean(notifiedAt)
      }];
    });
  }
  markWatchAlert(marketplace, externalId, price) {
    this.db.query(`
      INSERT INTO watch_alerts (marketplace,external_id,price_cents,notified_at)
      VALUES (?,?,?,?)
      ON CONFLICT(marketplace,external_id) DO UPDATE SET
        price_cents=excluded.price_cents,notified_at=excluded.notified_at
    `).run(marketplace, externalId, Math.round(Number(price) * 100), new Date().toISOString());
  }
  listWatchlist() {
    return this.db.query(`
      SELECT w.marketplace,w.external_id,w.title,w.url,w.target_price_cents,w.created_at,
             (SELECT o.price_cents FROM price_observations o WHERE o.marketplace=w.marketplace AND o.external_id=w.external_id ORDER BY o.id DESC LIMIT 1) AS current_price_cents,
             (SELECT MIN(o.price_cents) FROM price_observations o WHERE o.marketplace=w.marketplace AND o.external_id=w.external_id) AS lowest_price_cents
      FROM watchlist w ORDER BY w.created_at DESC
    `).all().map((row) => {
      const targetPrice = row.target_price_cents == null ? null : Number(row.target_price_cents) / 100;
      const currentPrice = row.current_price_cents == null ? null : Number(row.current_price_cents) / 100;
      return {
        marketplace: String(row.marketplace),
        externalId: String(row.external_id),
        title: String(row.title),
        url: String(row.url),
        targetPrice,
        currentPrice,
        lowestPrice: row.lowest_price_cents == null ? null : Number(row.lowest_price_cents) / 100,
        createdAt: String(row.created_at),
        targetMet: Boolean(targetPrice != null && currentPrice != null && currentPrice <= targetPrice)
      };
    });
  }
  clearLauncherFailures() {
    this.db.query("DELETE FROM source_health WHERE last_error LIKE '%Microsoft Edge ba\u015Flat\u0131lamad\u0131%' OR last_error LIKE '%Tarama i\xE7in Microsoft Edge a\xE7\u0131lamad\u0131%'").run();
  }
  /**
   * Aynı adresin iki farklı kimlikle kaydedildiği eski satırları teker.
   *
   * Hepsiburada kimliği bir dönem URL'den okunamadığı için (adresler `-pm-`
   * taşıyor, eski desen `-p-` arıyordu) DOM kartı URL karmasıyla, gömülü veri
   * ise `HBCV…` sku'suyla kaydedildi. Sonuç: aynı ürün iki satır, iki fiyat
   * geçmişi ve **iki Telegram bildirimi**. Kimlik artık URL'den geliyor; bu
   * geçiş eski çiftleri tek satıra indirir ve gözlemleri hedefe taşır.
   */
  dedupeProductsByUrl(migrationKey = "dedupe-url") {
    // Damga yalnızca bilgi amaçlı yazılır; erken çıkış YOK. Tarama sürerken
    // eski sürümün yazdığı satırlarla yeni satırlar çift oluşturabildiği için
    // kontrol her açılışta tekrarlanır (grup yoksa sorgu boş döner, maliyeti
    // 28k üründe ~50 ms).
    const groups = this.db.query(`
      SELECT marketplace,url FROM products
      GROUP BY marketplace,url HAVING COUNT(DISTINCT external_id)>1
    `).all();
    let merged = 0;
    let removed = 0;
    const countObservations = (marketplace, externalId) =>
      Number(this.db.query("SELECT COUNT(*) c FROM price_observations WHERE marketplace=? AND external_id=?")
        .get(marketplace, externalId)?.c || 0);
    this.db.transaction(() => {
      for (const group of groups) {
        const marketplace = String(group.marketplace);
        const url = String(group.url);
        const rows = this.db.query("SELECT marketplace,external_id,last_seen,image_url FROM products WHERE marketplace=? AND url=?")
          .all(marketplace, url);
        if (rows.length < 2)
          continue;
        // Hedef: URL'den türeyen kimlik (kanonik olan). Eski kayıtlar URL karması
        // taşıyor; gözlem sayısına göre seçmek onları koruyor ve tarama her turda
        // kanonik kimliği yeniden yazdığı için çift sonsuza kadar yeniden doğuyordu.
        const urlCode = String(url).match(/-p(?:m)?-([A-Z0-9]+)/i)?.[1]?.toUpperCase();
        const scored = rows.map((row) => ({
          id: String(row.external_id),
          observations: countObservations(marketplace, String(row.external_id)),
          isUrlCode: urlCode && String(row.external_id).toUpperCase() === urlCode ? 1 : 0,
          lastSeen: String(row.last_seen || "")
        })).sort((a, b) =>
          (b.isUrlCode - a.isUrlCode) || (b.observations - a.observations) || b.lastSeen.localeCompare(a.lastSeen));
        const target = scored[0].id;
        for (const drop of scored.slice(1).map((item) => item.id)) {
          // Bildirim defteri: hedefte olmayan türleri kopyala, sonra düşür.
          this.db.query(`
            INSERT OR IGNORE INTO notification_log (marketplace,external_id,kind,price_cents,notified_at)
            SELECT marketplace,?,kind,price_cents,notified_at FROM notification_log
            WHERE marketplace=? AND external_id=?
          `).run(target, marketplace, drop);
          this.db.query("DELETE FROM notification_log WHERE marketplace=? AND external_id=?").run(marketplace, drop);
          this.db.query("UPDATE price_observations SET external_id=? WHERE marketplace=? AND external_id=?")
            .run(target, marketplace, drop);
          this.db.query("UPDATE local_deals SET external_id=? WHERE marketplace=? AND external_id=?")
            .run(target, marketplace, drop);
          this.db.query(`
            INSERT OR IGNORE INTO watchlist (marketplace,external_id,title,url,target_price_cents,created_at)
            SELECT marketplace,?,title,url,target_price_cents,created_at FROM watchlist
            WHERE marketplace=? AND external_id=?
          `).run(target, marketplace, drop);
          this.db.query("DELETE FROM watchlist WHERE marketplace=? AND external_id=?").run(marketplace, drop);
          this.db.query(`
            INSERT OR IGNORE INTO watch_alerts (marketplace,external_id,price_cents,notified_at)
            SELECT marketplace,?,price_cents,notified_at FROM watch_alerts
            WHERE marketplace=? AND external_id=?
          `).run(target, marketplace, drop);
          this.db.query("DELETE FROM watch_alerts WHERE marketplace=? AND external_id=?").run(marketplace, drop);
          // Grup teklifleri yeniden hesaplanacağı için taşımaya gerek yok.
          this.db.query("DELETE FROM product_group_offers WHERE marketplace=? AND external_id=?")
            .run(marketplace, drop);
          this.db.query("DELETE FROM products WHERE marketplace=? AND external_id=?").run(marketplace, drop);
          removed += 1;
        }
        merged += 1;
      }
      // Aynı anahtar her turda yazıldığı için REPLACE şart.
      this.db.query("INSERT OR REPLACE INTO app_meta (key,value) VALUES (?,?)").run(migrationKey, new Date().toISOString());
    })();
    return { merged, removed };
  }
  resetSourceHealthOnce(migrationKey) {
    const applied = this.db.query("SELECT value FROM app_meta WHERE key=?").get(migrationKey);
    if (applied)
      return;
    this.db.transaction(() => {
      this.db.query("DELETE FROM source_health").run();
      this.db.query("INSERT INTO app_meta (key,value) VALUES (?,?)").run(migrationKey, new Date().toISOString());
    })();
  }
  resetCrawlRotationOnce(migrationKey) {
    const applied = this.db.query("SELECT value FROM app_meta WHERE key=?").get(migrationKey);
    if (applied)
      return;
    this.db.transaction(() => {
      this.db.query("DELETE FROM crawl_state").run();
      this.db.query("INSERT INTO app_meta (key,value) VALUES (?,?)").run(migrationKey, new Date().toISOString());
    })();
  }
  sanitizePriceDataOnce(migrationKey) {
    const applied = this.db.query("SELECT value FROM app_meta WHERE key=?").get(migrationKey);
    if (applied)
      return { observations: 0, deals: 0 };
    const maxCents = MAX_REASONABLE_PRICE_TRY * 100;
    const invalidDealWhere = `
      current_price_cents<=0 OR reference_price_cents<=current_price_cents
      OR current_price_cents>? OR reference_price_cents>?
      OR reference_price_cents>current_price_cents*3
      OR drop_percent<=0 OR drop_percent>67
      OR ABS(drop_percent-((reference_price_cents-current_price_cents)*100.0/reference_price_cents))>1
    `;
    const observationCount = Number(this.db.query("SELECT COUNT(*) AS n FROM price_observations WHERE price_cents<=0 OR price_cents>?").get(maxCents).n);
    const dealCount = Number(this.db.query(`SELECT COUNT(*) AS n FROM local_deals WHERE ${invalidDealWhere}`).get(maxCents, maxCents).n);
    this.db.transaction(() => {
      this.db.query("DELETE FROM price_observations WHERE price_cents<=0 OR price_cents>?").run(maxCents);
      this.db.query(`DELETE FROM local_deals WHERE ${invalidDealWhere}`).run(maxCents, maxCents);
      this.db.query("INSERT INTO app_meta (key,value) VALUES (?,?)").run(migrationKey, new Date().toISOString());
    })();
    return { observations: observationCount, deals: dealCount };
  }
  /**
   * Sıcak takip listesi: bu mağazada ürün sayfası tek tek okunacak adaylar.
   * Öncelik sırası: izlenen ürünler → en az ölçümlü ürünler → en yeni görülenler.
   * Son 1 saat içinde okunmuş ürünler listeye girmez (boşa tarama olmasın).
   */
  hotProducts(marketplace, limit = 60) {
    const recentlyRead = new Date(Date.now() - 3600000).toISOString();
    return this.db.query(`
      SELECT p.marketplace,p.external_id,p.title,p.url,
             (SELECT COUNT(*) FROM price_observations o WHERE o.marketplace=p.marketplace AND o.external_id=p.external_id) AS observation_count,
             (SELECT MAX(o.observed_at) FROM price_observations o WHERE o.marketplace=p.marketplace AND o.external_id=p.external_id) AS last_observed,
             EXISTS(SELECT 1 FROM watchlist w WHERE w.marketplace=p.marketplace AND w.external_id=p.external_id) AS is_watched
      FROM products p
      WHERE p.marketplace=?
    `).all(marketplace).flatMap((row) => {
      const lastObserved = row.last_observed ? String(row.last_observed) : "";
      if (lastObserved && lastObserved >= recentlyRead)
        return [];
      return [{
        marketplace: String(row.marketplace),
        externalId: String(row.external_id),
        title: String(row.title),
        url: String(row.url),
        observationCount: Number(row.observation_count || 0),
        isWatched: Boolean(row.is_watched)
      }];
    }).sort((a, b) => {
      if (a.isWatched !== b.isWatched)
        return a.isWatched ? -1 : 1;
      if (a.observationCount !== b.observationCount)
        return a.observationCount - b.observationCount;
      return a.title.localeCompare(b.title, "tr");
    }).slice(0, limit);
  }
  cleanup() {
    this.db.query("DELETE FROM price_observations WHERE observed_at<?").run(new Date(Date.now() - 45 * 86400000).toISOString());
    this.db.query("DELETE FROM local_deals WHERE found_at<?").run(new Date(Date.now() - 180 * 86400000).toISOString());
  }
  /**
   * Rutin veritabanı bakımı (v0.14.7).
   *
   * Neden gerekliydi: fiyat gözlemleri 45 günde budanıyordu ama `products`
   * tablosu hiç temizlenmiyordu. Günde ~14 bin yeni satır ekleniyor; yıllar
   * içinde milyonlarca satır birikip "Karşılaştır" ve eşleştirme sorgularını
   * yavaşlatırdı (26,5 MB / 3 gün ölçüldü).
   *
   * Kurallar:
   * - **İzleme listesindeki ürün asla silinmez** (kullanıcı onu takip ediyor).
   * - Ürün yalnızca `productRetentionDays` boyunca hiç görülmediyse silinir;
   *   tekrar görünen ürünler `last_seen` güncellendiği için korunur, fiyat
   *   geçmişleri kopmaz.
   * - Ürün silinince ona bağlı gözlemler, bildirim damgaları ve grup teklifleri
   *   de temizlenir (yabancı anahtar yok, elle yapılır).
   * - `VACUUM` yalnızca boş sayfa oranı eşiği geçince çalışır: dosyayı küçültür
   *   ama tabloyu yeniden yazar, her turda çalıştırmak gereksiz I/O olurdu.
   */
  maintain({ productRetentionDays = 90, observationRetentionDays = 45, dealRetentionDays = 180, notificationRetentionDays = 180, vacuumMinFreePercent = 20, force = false } = {}) {
    const iso = (days) => new Date(Date.now() - days * 86400000).toISOString();
    const changes = (result) => Number(result?.changes ?? 0);
    const run = (sql, ...params) => {
      try {
        return changes(this.db.query(sql).run(...params));
      } catch {
        return 0;
      }
    };

    // 1. Süresi dolmuş fiyat gözlemleri ve indirim kayıtları.
    const observations = run("DELETE FROM price_observations WHERE observed_at<?", iso(observationRetentionDays));
    const deals = run("DELETE FROM local_deals WHERE found_at<?", iso(dealRetentionDays));

    // 2. Bayat ürünler: son X gün içinde görülmemiş VE izleme listesinde değil.
    //    Toplu silme: satır satır dolaşmak yerine tek ifade. Çocuk satırlar
    //    (gözlem/teklif/bildirim) 3. adımdaki sahipsiz temizliğinde gider.
    const productCutoff = iso(productRetentionDays);
    const products = run(`
      DELETE FROM products WHERE last_seen < ?
        AND NOT EXISTS (SELECT 1 FROM watchlist w
                        WHERE w.marketplace=products.marketplace AND w.external_id=products.external_id)`,
      productCutoff);

    // 3. Sahipsiz kalmış satırlar (ürünü artık olmayan gözlem/bildirim/teklif).
    const orphanObservations = run(`
      DELETE FROM price_observations WHERE NOT EXISTS (
        SELECT 1 FROM products p WHERE p.marketplace=price_observations.marketplace
          AND p.external_id=price_observations.external_id)`);
    const orphanNotifications = run(`
      DELETE FROM notification_log WHERE NOT EXISTS (
        SELECT 1 FROM products p WHERE p.marketplace=notification_log.marketplace
          AND p.external_id=notification_log.external_id)`);
    const notifications = run("DELETE FROM notification_log WHERE notified_at<?", iso(notificationRetentionDays));
    const orphanOffers = run(`
      DELETE FROM product_group_offers WHERE NOT EXISTS (
        SELECT 1 FROM products p WHERE p.marketplace=product_group_offers.marketplace
          AND p.external_id=product_group_offers.external_id)`);

    // 4. Dosyayı gerçekten küçült — yalnızca kazanç eşiği geçildiyse.
    let pageCount = 0;
    let freePages = 0;
    try {
      pageCount = Number(this.db.query("PRAGMA page_count").get()?.page_count ?? 0);
      freePages = Number(this.db.query("PRAGMA freelist_count").get()?.freelist_count ?? 0);
    } catch {}
    const freePercent = pageCount ? Math.round((freePages / pageCount) * 1000) / 10 : 0;
    let vacuumed = false;
    if (pageCount && (force || freePercent >= vacuumMinFreePercent)) {
      try {
        this.db.exec("VACUUM");
        vacuumed = true;
      } catch {}
    }
    try {
      this.db.exec("PRAGMA optimize");
    } catch {}

    return {
      observations,
      deals,
      products,
      orphanObservations,
      orphanNotifications,
      notifications,
      orphanOffers,
      freePercent,
      vacuumed
    };
  }
  stats() {
    const count = (table) => Number(this.db.query(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
    const watchlist = this.listWatchlist();
    return {
      products: count("products"),
      observations: count("price_observations"),
      deals: count("local_deals"),
      verifiedDeals: Number(this.db.query("SELECT COUNT(*) AS n FROM local_deals WHERE provisional=0").get().n),
      provisionalDeals: Number(this.db.query("SELECT COUNT(*) AS n FROM local_deals WHERE provisional=1").get().n),
      watchlistCount: watchlist.length,
      watchTargetsMet: watchlist.filter((item) => item.targetMet).length
    };
  }
}
