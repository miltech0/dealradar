// DealRadar — Telegram bildirim kanali (v0.11 eklentisi)
//
// Bir firsat dogrulanip veritabanina yazildiginda Telegram'a mesaj atar.
// Kimlik bilgileri %LOCALAPPDATA%\DealRadar\telegram.json icinde tutulur;
// dosya yoksa DEALRADAR_TELEGRAM_TOKEN / DEALRADAR_TELEGRAM_CHAT_ID
// ortam degiskenlerine dusulur.
//
// Gizlilik: mesaj yalnizca senin belirled𝑖gin sohbete gider. Baska hicbir
// yere veri gonderilmez, ucuncu taraf servis kullanilmaz.

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";

const MAX_QUEUE = 50;
const SEND_TIMEOUT_MS = 15000;

/**
 * Aynı ürün için tekrar bildirim kapısı (saf fonksiyon, test edilebilir).
 *
 * Ürün indirimde kaldığı sürece her turda (25-45 dk) yeni bir "indirim" kaydı
 * oluşur. Bekleme süresi (`cooldownHours`) dolmadan tekrar haber verilmez;
 * ancak fiyat `repeatDropPercent` kadar daha da düştüyse haber verilir — o
 * gerçek bir yeni fırsattır, aynı mesajın tekrarı değil.
 */
export function allowsRepeatNotification({ last, price, cooldownHours = 24, repeatDropPercent = 3, now = Date.now() }) {
  if (!last)
    return true;
  const lastAt = Date.parse(last.at);
  if (!Number.isFinite(lastAt))
    return true;
  const ageHours = (now - lastAt) / 3600000;
  if (!Number.isFinite(ageHours) || ageHours >= Number(cooldownHours))
    return true;
  const lastPrice = Number(last.price);
  const currentPrice = Number(price);
  if (!Number.isFinite(lastPrice) || lastPrice <= 0)
    return true;
  if (!Number.isFinite(currentPrice))
    return false;
  return currentPrice <= lastPrice * (1 - Number(repeatDropPercent) / 100);
}

/**
 * Bildirime fotoğraf eklenecek mi? (saf fonksiyon, test edilebilir)
 *
 * Varsayılan kapalı: fotoğraf sohbette ekranı kaplıyordu, kullanıcı kısa mesaj
 * istedi. Açıksa yalnızca https adresler kullanılır (Telegram başkasını
 * kabul etmez) ve doldurulmamış şablon adresleri (`{size}`) elenir.
 */
export function notificationPhoto(config, imageUrl) {
  if (!config?.notifyPhoto)
    return "";
  const text = String(imageUrl || "").trim();
  if (!/^https:\/\/[^\s]+$/i.test(text))
    return "";
  if (text.includes("{"))
    return "";
  return text.slice(0, 2048);
}

export class TelegramNotifier {
  constructor(dataDir) {
    this.path = join(dataDir, "telegram.json");
    this.queue = [];
    this.sending = false;
    this.lastError = null;
    this.sent = 0;
    this.failed = 0;
    this.config = this.#load();
  }

  #load() {
    const envToken = (process.env.DEALRADAR_TELEGRAM_TOKEN || "").trim();
    const envChat = (process.env.DEALRADAR_TELEGRAM_CHAT_ID || "").trim();
    if (existsSync(this.path)) {
      try {
        const stored = JSON.parse(readFileSync(this.path, "utf8"));
        return {
          enabled: stored.enabled !== false,
          botToken: String(stored.botToken || envToken || ""),
          chatId: String(stored.chatId || envChat || ""),
          minDropPercent: Number(stored.minDropPercent ?? 0),
          quietHours: Array.isArray(stored.quietHours) ? stored.quietHours : []
        };
      } catch {}
    }
    return {
      enabled: Boolean(envToken && envChat),
      botToken: envToken,
      chatId: envChat,
      minDropPercent: 0,
      quietHours: []
    };
  }

  save(patch = {}) {
    this.config = { ...this.config, ...patch };
    // Token dosyaya yazilirken tum alanlar korunur
    writeFileSync(this.path, JSON.stringify(this.config, null, 2), "utf8");
    return this.status();
  }

  get ready() {
    return Boolean(this.config.enabled && this.config.botToken && this.config.chatId);
  }

  /** Token'i maskeleyerek durum raporu dondurur (log/API icin guvenli). */
  status() {
    const t = this.config.botToken || "";
    return {
      enabled: Boolean(this.config.enabled),
      configured: this.ready,
      tokenMasked: t ? `${t.slice(0, 8)}…${t.slice(-4)}` : "",
      chatId: this.config.chatId ? `${String(this.config.chatId).slice(0, 3)}…` : "",
      minDropPercent: this.config.minDropPercent,
      quietHours: this.config.quietHours,
      sent: this.sent,
      failed: this.failed,
      queued: this.queue.length,
      lastError: this.lastError
    };
  }

  /** Sessiz saat kontrolu (TSI). Ornek: [{from:2,to:9}] */
  #inQuietHours(now = new Date()) {
    const hours = this.config.quietHours;
    if (!hours.length) return false;
    const h = now.getHours();
    return hours.some((w) => {
      const from = Number(w.from);
      const to = Number(w.to);
      if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
      return from <= to ? h >= from && h < to : h >= from || h < to;
    });
  }

  #escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      // Tırnaklar da kaçırılır: adres bir <a href="..."> içine giriyor,
      // kaçırılmazsa alıntı işareti taşıyan bir ürün adresi özniteliği kırabilir.
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  /**
   * Hata metninden bot token'ını siler.
   *
   * `fetch` hataları bazen isteğin adresini de taşıyor; adreste token var
   * (`api.telegram.org/bot<token>/sendMessage`). `lastError` ise
   * `/notify/status` ile arayüze açılıyor ve log'a düşüyor — token oradan
   * sızmasın diye her hata metni maskeden geçirilir.
   */
  #redact(text) {
    let message = String(text ?? "");
    const token = this.config?.botToken || "";
    if (token)
      message = message.replaceAll(token, "<token-gizli>");
    return message.replace(/bot\d{6,}:[A-Za-z0-9_-]{10,}/g, "bot<token-gizli>");
  }

  /** Yalnızca https görsel adresi kullanılır; Telegram başkasını kabul etmez. */
  #usableImageUrl(value) {
    const text = String(value || "").trim();
    if (!/^https:\/\/[^\s]+$/i.test(text)) return "";
    // Yer tutucu doldurulmamış adresler (ör. "{size}") 404 verir.
    if (text.includes("{")) return "";
    return text.slice(0, 2048);
  }

  /** Telegram düğmesi yalnızca https/http bağlantısında kabul edilir. */
  #usableLink(value) {
    const text = String(value || "").trim();
    return /^https?:\/\/[^\s]+$/i.test(text) ? text.slice(0, 2048) : "";
  }

  /**
   * Kuyruğa ekler. Aynı ürün kuyrukta zaten varsa eskisi atılır: iki tur üst
   * üste aynı ürünü yakalarsa kullanıcı tek mesaj görsün.
   */
  #enqueue(item) {
    if (item.key) {
      const existing = this.queue.findIndex((entry) => entry.key === item.key);
      if (existing >= 0) this.queue.splice(existing, 1);
    }
    if (this.queue.length >= MAX_QUEUE) this.queue.shift();
    this.queue.push(item);
    void this.#drain();
    return true;
  }

  /**
   * Fırsat metni — **kısa** tutulur.
   *
   * Uzun hâli (başlık + 5-7 satır açıklama + geçmiş + uyarılar) sohbette
   * ekranı kaplıyordu. Artık üç satır: ne olduğu, fiyat hareketi, tek satır
   * ayrıntı. Bağlantı düğmede; metinde ikinci kez yazılmıyor.
   */
  formatDeal(deal) {
    const title = this.#escapeHtml(String(deal.title || "").slice(0, 95));
    const site = this.#escapeHtml(deal.marketplace || "");

    const current = Number(deal.currentPrice);
    const reference = Number(deal.referencePrice);
    const drop = Number(deal.dropPercent || 0);
    const observations = Number(deal.observationCount ?? 0);
    const trust = Number(deal.trustScore ?? 0);

    const fmt = (n) =>
      Number(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const lines = [
      `🔥 <b>${title}</b>`,
      `${site} · <s>${fmt(reference)}</s> → <b>${fmt(current)} TL</b> · %${drop.toFixed(1)}`
    ];

    // Tek satır ayrıntı: en değerli bilgi seçilir, hepsi üst üste yazılmaz.
    if (deal.isLowestRecorded)
      lines.push(`🥇 kaydettiğimiz en düşük fiyat`);
    else if (deal.evidence === "marketplace")
      lines.push(deal.referenceCapped ? `⚠ pazaryeri liste fiyatı şişikti` : `⚠ referans: pazaryeri beyanı`);
    else if (deal.provisional)
      lines.push(`⏳ erken sinyal · ${observations} ölçüm`);
    else
      lines.push(`🎯 güven ${trust}/100 · ${observations} ölçüm`);

    const history = deal.history;
    if (history && Number(history.observations) >= 3)
      lines.push(`📊 90g: en düşük ${fmt(history.lowest)} · ort. ${fmt(history.average)}`);

    return lines.join("\n");
  }

  /**
   * Firsati kuyruga ekler. Donus: kuyruga alindi mi.
   * Gecersiz fiyat, dusuk esik veya sessiz saatte atlanir.
   */
  notifyDeal(deal) {
    if (!this.ready) return false;

    // Savunma: fiyatlar makul degilse hic gonderilmez.
    const current = Number(deal.currentPrice);
    const reference = Number(deal.referencePrice);
    if (!Number.isFinite(current) || current <= 0) {
      this.lastError = `geçersiz fiyat (${deal.currentPrice}) — bildirim atlandı`;
      return false;
    }
    if (!Number.isFinite(reference) || reference <= current) {
      this.lastError = `geçersiz referans fiyat (${deal.referencePrice}) — bildirim atlandı`;
      return false;
    }
    if (Number(deal.dropPercent || 0) < Number(this.config.minDropPercent || 0)) return false;
    if (this.#inQuietHours()) return false;
    const item = {
      text: this.formatDeal(deal),
      // Fotoğraf varsayılan olarak kapalı: sohbette ekranı kaplıyordu.
      // `notifyPhoto` açılırsa gönderilir, reddedilirse metne düşer.
      photo: notificationPhoto(this.config, deal.imageUrl),
      buttonUrl: this.#usableLink(deal.url),
      buttonText: "Ürüne git",
      key: deal.marketplace && deal.externalId ? `${deal.marketplace}:${deal.externalId}` : ""
    };
    return this.#enqueue(item);
  }

  /** İzleme listesi hedef fiyat bildirimi metni (kısa biçim). */
  formatWatchAlert(item) {
    const title = this.#escapeHtml(String(item.title || "").slice(0, 95));
    const site = this.#escapeHtml(item.marketplace || "");
    const current = Number(item.currentPrice);
    const target = Number(item.targetPrice);
    const observations = Number(item.observationCount ?? 0);
    const lowest = item.lowestPrice == null ? null : Number(item.lowestPrice);

    const fmt = (n) =>
      Number(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const lines = [
      `🎯 <b>${title}</b>`,
      `${site} · <b>${fmt(current)} TL</b> · hedef ${fmt(target)}`
    ];
    const notes = [];
    if (lowest != null && current <= lowest * 1.001) notes.push("🏆 en düşük");
    if (item.previouslyNotified) notes.push("🔁 daha da düştü");
    if (observations > 0) notes.push(`${observations} ölçüm`);
    if (notes.length) lines.push(notes.join(" · "));
    return lines.join("\n");
  }

  /**
   * İzleme listesi hedef fiyat bildirimini kuyruğa ekler.
   * Geçersiz fiyat veya sessiz saatte atlanır (false döner, kayıt işaretlenmez).
   */
  notifyWatch(item) {
    if (!this.ready) return false;
    const current = Number(item.currentPrice);
    const target = Number(item.targetPrice);
    if (!Number.isFinite(current) || current <= 0) {
      this.lastError = `geçersiz hedef fiyat bildirimi (${item.currentPrice}) — atlandı`;
      return false;
    }
    if (!Number.isFinite(target) || target <= 0 || target < current) {
      this.lastError = `hedef fiyat tutarsız (${item.targetPrice}) — atlandı`;
      return false;
    }
    if (this.#inQuietHours()) return false;
    return this.#enqueue({
      text: this.formatWatchAlert(item),
      photo: this.#usableImageUrl(item.imageUrl),
      buttonUrl: this.#usableLink(item.url),
      buttonText: "Ürüne git",
      key: `${item.marketplace || ""}:${item.externalId || ""}`
    });
  }

  /**
   * "Aynı ürün başka mağazada daha ucuz" bildirimi.
   * Yalnızca izleme listesindeki ürünler için kullanılır: her eşleşen grup
   * için mesaj atmak Telegram'ı çöplüğe çevirirdi.
   */
  formatPriceGap(group, watchedMarketplace) {
    const fmt = (n) => Number(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const cheapest = group.offers.reduce((best, offer) => (offer.price < best.price ? offer : best), group.offers[0]);
    const mine = group.offers.find((offer) => offer.marketplace === watchedMarketplace) || group.offers[group.offers.length - 1];
    const lines = [
      `🔎 <b>Aynı ürün başka mağazada daha ucuz</b>`,
      ``,
      `<b>${this.#escapeHtml(String(group.title || "").slice(0, 160))}</b>`,
      ``,
      `✅ <b>${this.#escapeHtml(cheapest.marketplace)}</b>: ${fmt(cheapest.price)} TL`,
      `📌 ${this.#escapeHtml(mine.marketplace)}: ${fmt(mine.price)} TL`,
      `💸 Fark: <b>${fmt(mine.price - cheapest.price)} TL</b> (%${group.savingsPercent})`
    ];
    if (cheapest.url)
      lines.push(``, `<a href="${this.#escapeHtml(cheapest.url)}">Ucuz olana git</a>`);
    return lines.join("\n");
  }
  /** Fiyat farkı bildirimini kuyruğa ekler. Sessiz saatte göndermez. */
  notifyPriceGap(group, watchedMarketplace) {
    if (!this.ready) return false;
    if (!Array.isArray(group?.offers) || group.offers.length < 2) return false;
    if (this.#inQuietHours()) return false;
    const cheapest = group.offers.reduce((best, offer) => (offer.price < best.price ? offer : best), group.offers[0]);
    return this.#enqueue({
      text: this.formatPriceGap(group, watchedMarketplace),
      photo: this.#usableImageUrl(cheapest.imageUrl),
      buttonUrl: this.#usableLink(cheapest.url),
      buttonText: "Ucuz olana git",
      key: `gap:${group.key || group.title}`
    });
  }

  /** Sağlık uyarısı metnini kurar (göndermeden). Test edilebilir olması için ayrı. */
  formatHealth({ marketplace, reason, detail = "", stats = null }) {
    const site = this.#escapeHtml(marketplace || "sistem");
    const lines = [`🩺 <b>DealRadar sağlık uyarısı — ${site}</b>`, ``];
    if (reason === "empty") {
      lines.push(`⚠️ Üst üste <b>${stats?.emptyStreak ?? "?"}</b> turdur bu mağazadan <b>hiç ürün</b> alınamadı.`);
    } else if (reason === "stale") {
      const age = stats?.successAgeHours;
      lines.push(`⚠️ <b>${age == null ? "Hiç" : age + " saattir"}</b> başarılı tarama yok.`);
    } else if (reason === "paused") {
      lines.push(`⏸️ Mağaza, engel koruması nedeniyle karantinada.`);
    } else {
      lines.push(`⚠️ ${this.#escapeHtml(reason || "bilinmeyen sorun")}`);
    }
    if (detail) lines.push(``, `<i>${this.#escapeHtml(String(detail).slice(0, 240))}</i>`);
    if (stats) {
      lines.push(``);
      lines.push(`📊 Son ürün: ${stats.lastProducts} · kategori: ${stats.lastCategories}`);
      if (stats.pausedUntil) lines.push(`⏳ Karantina bitişi: ${String(stats.pausedUntil).slice(0, 16).replace("T", " ")}`);
    }
    lines.push(`🔁 Tarama çalışmayı sürdürüyor; müdahale gerekebilir.`);
    return lines.join("\n");
  }

  /**
   * Sağlık uyarısı: indirim değil, sistemin kendisiyle ilgili mesaj.
   * Sessiz saatte gönderilmez; false dönerse çağıran taraf uyarıyı
   * "gönderildi" saymamalı, sessiz saat bitince tekrar denemeli.
   */
  notifyHealth(payload) {
    if (!this.ready) return false;
    if (this.#inQuietHours()) return false;
    return this.#enqueue({ text: this.formatHealth(payload), key: `health:${payload.marketplace || "system"}:${payload.reason || ""}` });
  }

  async #drain() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.queue.length) {
        const item = this.queue[0];
        // Fotoğraflı mesaj Telegram'ı daha okunur yapar; görsel reddedilirse
        // (bozuk adres, CDN engeli) aynı metin normal mesaj olarak gider.
        let ok = false;
        if (item.photo) {
          const outcome = await this.#sendPhoto(item);
          // Fotoğraf yolu yalnızca Telegram AÇIKÇA reddettiğinde metne düşülür.
          // Zaman aşımı/ağ hatasında mesaj çoktan gitmiş olabilir; tekrar
          // göndermek kullanıcıya aynı bildirimi iki kez gösteriyordu.
          ok = outcome === "sent" || outcome === "unknown";
          if (outcome === "rejected") ok = await this.#sendRaw(item);
        } else {
          ok = await this.#sendRaw(item);
        }
        this.queue.shift();
        if (ok) {
          this.sent++;
          this.lastError = null;
        } else {
          // Kalici hatada kuyruk bosaltilir ki sonsuz dongu olmasin.
          this.failed++;
        }
        if (this.queue.length) await new Promise((r) => setTimeout(r, 1200));
      }
    } finally {
      this.sending = false;
    }
  }

  /** Telegram sendMessage / sendPhoto için ortak gövde. */
  #payload(item, extra = {}) {
    const payload = {
      chat_id: this.config.chatId,
      parse_mode: "HTML",
      ...extra
    };
    if (item.buttonUrl)
      payload.reply_markup = { inline_keyboard: [[{ text: item.buttonText || "Aç", url: item.buttonUrl }]] };
    return payload;
  }

  /**
   * Fotoğraflı gönderim.
   * Dönüş: "sent" (kabul edildi) | "rejected" (Telegram reddetti — metne
   * düşülebilir) | "unknown" (zaman aşımı/ağ hatası — mesaj gitmiş olabilir,
   * tekrar göndermek çift bildirim üretir).
   */
  async #sendPhoto(item) {
    const url = `https://api.telegram.org/bot${this.config.botToken}/sendPhoto`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(this.#payload(item, {
          photo: item.photo,
          // Fotoğraf açıklaması 1024 karakterle sınırlı.
          caption: String(item.text || "").slice(0, 1000)
        })),
        signal: controller.signal
      });
      if (response.ok) return "sent";
      const body = await response.text().catch(() => "");
      this.lastError = this.#redact(`HTTP ${response.status} ${body.slice(0, 200)}`);
      // 5xx sunucu tarafı geçici hatadır: istek işlenmiş olabilir.
      return response.status >= 500 ? "unknown" : "rejected";
    } catch (error) {
      this.lastError = error?.name === "AbortError" ? "zaman aşımı" : this.#redact(error?.message || error);
      return "unknown";
    } finally {
      clearTimeout(timer);
    }
  }

  async #sendRaw(item) {
    const url = `https://api.telegram.org/bot${this.config.botToken}/sendMessage`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(this.#payload(item, {
          text: String(item.text || ""),
          // Düğme varsa önizleme gereksiz yer kaplar.
          disable_web_page_preview: Boolean(item.buttonUrl)
        })),
        signal: controller.signal
      });
      if (response.ok) return true;
      const body = await response.text().catch(() => "");
      this.lastError = this.#redact(`HTTP ${response.status} ${body.slice(0, 200)}`);
      return false;
    } catch (error) {
      this.lastError = error?.name === "AbortError" ? "zaman aşımı" : this.#redact(error?.message || error);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Elle test mesaji gonderir (kuyrugu atlar, aninda sonuc doner). */
  async test() {
    if (!this.ready) return { ok: false, error: "Telegram yapılandırılmamış (token veya chat ID eksik)." };
    const ok = await this.#sendRaw({
      text: "✅ <b>DealRadar bağlandı</b>\n\nYeni doğrulanmış indirimler bu sohbete düşecek."
    });
    return ok ? { ok: true } : { ok: false, error: this.lastError };
  }
}
