// DealRadar — ayarlar: varsayilanlar, dogrulama, config.json kaliciligi

import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

export const MARKETPLACE_NAMES = ["trendyol", "hepsiburada", "n11", "amazon"];

export const DEFAULT_SETTINGS = {
  // Fırsat kuralları
  dropThresholdPercent: 30,
  minimumPriceTry: 1000,
  // Tarama temposu
  intervalMinMinutes: 25,
  intervalMaxMinutes: 45,
  pagesPerVisit: 2,
  categoriesPerMarketplace: 6,
  // Aynı anda kaç mağaza taranacak. 1 = sırayla (en az RAM), 2 = varsayılan,
  // 3 = en hızlı ama her Edge profili ~1,3 GB yer kaplar.
  scanConcurrency: 2,
  enabledMarketplaces: [...MARKETPLACE_NAMES],
  // Sıcak takip: her turda az ölçümlü ürünlerin ürün sayfası tek tek okunur.
  // 0 = kapalı. Veri derinliğini asıl açan ayar budur.
  hotSweepBudget: 30,
  // Olgunluk kapısı: kendi fiyat geçmişimize dayanan bir fırsatın
  // "doğrulanmış" sayılması için gereken en az ölçüm ve zaman aralığı.
  maturityMinObservations: 3,
  maturityMinSpanHours: 12,
  requireMatureEvidence: true,
  // Bildirim politikası
  notifyMarketplaceDeals: true,
  notifyProvisional: false,
  // Fırsat bildirimleri varsayılan olarak fotoğrafsız ve kısa gider. Fotoğraf
  // sohbeti kaplıyordu; isteyen bu anahtarı açabilir.
  notifyPhoto: false,
  // Aynı ürün için tekrar bildirim bekleme süresi. Ürün indirimde kaldıkça
  // her turda (25-45 dk) yeni mesaj gidiyordu; bu ayar Telegram'ı sessiz tutar.
  notifyCooldownHours: 24,
  // Bekleme süresi dolmadan tekrar haber vermek için gereken ek düşüş (%).
  notifyRepeatDropPercent: 3,
  // Oynaklık testi: düşüş, geçmişin normal dalgalanmasının en az kaç katı olmalı
  volatilityZMin: 3,
  // Şişirilmiş liste fiyatı koruması: pazaryerinin beyan ettiği "eski fiyat",
  // kendi gözlemlediğimiz en yüksek fiyatın bu yüzdeden fazla üstündeyse
  // beyana güvenilmez ve referans kendi ölçümümüze çekilir.
  capDeclaredReference: true,
  declaredReferenceTolerancePercent: 10,
  // Sessiz bozulma alarmı: mağaza üst üste bu kadar boş tur geçirirse veya
  // bu saatten uzun süredir başarılı tarama yoksa Telegram'a haber verilir.
  healthAlertsEnabled: true,
  healthEmptyStreak: 2,
  healthAlertHours: 26,
  // Mağazalar arası ürün eşleştirme: aynı ürünün farklı mağazalardaki
  // kayıtlarını başlık + marka + model kodu + fiyat bandıyla eşleştirir.
  compareMarketplaces: true,
  compareMinScore: 0.7,
  compareMinSavingsPercent: 8,
  // Takip listesindeki bir ürün başka mağazada bu yüzdeden fazla ucuzsa haber ver.
  compareWatchAlerts: true,
  compareAlertMinGapPercent: 15,
  // Veritabanı bakımı (v0.14.7). Ürün tablosu hiç temizlenmiyordu ve günde
  // ~14 bin satır ekleniyordu; yıllar içinde sorgular yavaşlardı. Ürün, bu
  // kadar gün hiç görülmezse ve izleme listesinde değilse silinir. Tekrar
  // görünen ürün `last_seen` güncellendiği için korunur, geçmişi kopmaz.
  productRetentionDays: 90,
  // Fiyat gözlemleri bu kadar gün sonra budanır (45 gün grafikler için yeter).
  observationRetentionDays: 45,
  // Veritabanı dosyası ancak boşalan sayfa oranı bunu geçerse küçültülür
  // (VACUUM tüm tabloyu yeniden yazar; her turda çalıştırmak israf).
  vacuumMinFreePercent: 20,
};

export class SettingsStore {
  path;
  constructor(dataDir) {
    mkdirSync(dataDir, { recursive: true });
    this.path = join(dataDir, "config.json");
  }
  async load() {
    try {
      const stored = JSON.parse(readFileSync(this.path, "utf8"));
      return validateSettings({ ...DEFAULT_SETTINGS, ...stored });
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }
  async save(settings) {
    const clean = validateSettings(settings);
    writeFileSync(this.path, JSON.stringify(clean, null, 2), "utf8");
  }
}
function clampInt(value, min, max, fallback) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number))
    return fallback;
  return Math.max(min, Math.min(max, number));
}
function flag(value, fallback) {
  if (typeof value === "boolean")
    return value;
  if (value === "true" || value === 1 || value === "1")
    return true;
  if (value === "false" || value === 0 || value === "0")
    return false;
  return fallback;
}
/**
 * Mağaza listesini eşzamanlı tarama gruplarına böler.
 *
 * Tur, mağazaları bu gruplar hâlinde paralel tarar; grup bitmeden sonrakine
 * geçilmez. Böylece en fazla `concurrency` kadar Edge profili açık kalır
 * (profil başına ~1,3 GB RAM). 1 verilirse her mağaza tek başına bir grup olur
 * ve tarama eskisi gibi sırayla ilerler.
 */
export function marketplaceBatches(names, concurrency) {
  const size = Math.max(1, Math.min(Number(concurrency) || 1, 3, Math.max(1, names.length)));
  const batches = [];
  for (let index = 0; index < names.length; index += size)
    batches.push(names.slice(index, index + size));
  return batches;
}

export function validateSettings(value) {
  const settings = {
    dropThresholdPercent: Number(value.dropThresholdPercent),
    minimumPriceTry: Number(value.minimumPriceTry),
    intervalMinMinutes: Number(value.intervalMinMinutes),
    intervalMaxMinutes: Number(value.intervalMaxMinutes),
    pagesPerVisit: Math.max(1, Math.min(3, Number(value.pagesPerVisit || 2))),
    categoriesPerMarketplace: Math.max(1, Math.min(8, Number(value.categoriesPerMarketplace || 6))),
    scanConcurrency: clampInt(value.scanConcurrency, 1, 3, DEFAULT_SETTINGS.scanConcurrency),
    enabledMarketplaces: (value.enabledMarketplaces || DEFAULT_SETTINGS.enabledMarketplaces).filter((name) => MARKETPLACE_NAMES.includes(name)),
    hotSweepBudget: clampInt(value.hotSweepBudget, 0, 120, DEFAULT_SETTINGS.hotSweepBudget),
    maturityMinObservations: clampInt(value.maturityMinObservations, 1, 20, DEFAULT_SETTINGS.maturityMinObservations),
    maturityMinSpanHours: clampInt(value.maturityMinSpanHours, 0, 168, DEFAULT_SETTINGS.maturityMinSpanHours),
    requireMatureEvidence: flag(value.requireMatureEvidence, DEFAULT_SETTINGS.requireMatureEvidence),
    notifyMarketplaceDeals: flag(value.notifyMarketplaceDeals, DEFAULT_SETTINGS.notifyMarketplaceDeals),
    notifyProvisional: flag(value.notifyProvisional, DEFAULT_SETTINGS.notifyProvisional),
    notifyPhoto: flag(value.notifyPhoto, DEFAULT_SETTINGS.notifyPhoto),
    notifyCooldownHours: clampInt(value.notifyCooldownHours, 1, 168, DEFAULT_SETTINGS.notifyCooldownHours),
    notifyRepeatDropPercent: Math.max(0, Math.min(50, Number(value.notifyRepeatDropPercent ?? DEFAULT_SETTINGS.notifyRepeatDropPercent))),
    volatilityZMin: Math.max(0, Math.min(10, Number(value.volatilityZMin ?? DEFAULT_SETTINGS.volatilityZMin))),
    capDeclaredReference: flag(value.capDeclaredReference, DEFAULT_SETTINGS.capDeclaredReference),
    declaredReferenceTolerancePercent: Math.max(0, Math.min(100, Number(value.declaredReferenceTolerancePercent ?? DEFAULT_SETTINGS.declaredReferenceTolerancePercent))),
    healthAlertsEnabled: flag(value.healthAlertsEnabled, DEFAULT_SETTINGS.healthAlertsEnabled),
    healthEmptyStreak: clampInt(value.healthEmptyStreak, 1, 20, DEFAULT_SETTINGS.healthEmptyStreak),
    healthAlertHours: clampInt(value.healthAlertHours, 2, 720, DEFAULT_SETTINGS.healthAlertHours),
    compareMarketplaces: flag(value.compareMarketplaces, DEFAULT_SETTINGS.compareMarketplaces),
    compareMinScore: Math.max(0.5, Math.min(0.95, Number(value.compareMinScore ?? DEFAULT_SETTINGS.compareMinScore))),
    compareMinSavingsPercent: clampInt(value.compareMinSavingsPercent, 0, 90, DEFAULT_SETTINGS.compareMinSavingsPercent),
    compareWatchAlerts: flag(value.compareWatchAlerts, DEFAULT_SETTINGS.compareWatchAlerts),
    compareAlertMinGapPercent: clampInt(value.compareAlertMinGapPercent, 1, 90, DEFAULT_SETTINGS.compareAlertMinGapPercent),
    productRetentionDays: clampInt(value.productRetentionDays, 7, 3650, DEFAULT_SETTINGS.productRetentionDays),
    observationRetentionDays: clampInt(value.observationRetentionDays, 7, 3650, DEFAULT_SETTINGS.observationRetentionDays),
    vacuumMinFreePercent: clampInt(value.vacuumMinFreePercent, 5, 90, DEFAULT_SETTINGS.vacuumMinFreePercent),
  };
  if (!(settings.dropThresholdPercent >= 5 && settings.dropThresholdPercent <= 90))
    throw new Error("\u0130ndirim e\u015Fi\u011Fi %5 ile %90 aras\u0131nda olmal\u0131.");
  if (!(settings.minimumPriceTry >= 0))
    throw new Error("Minimum fiyat negatif olamaz.");
  if (!(settings.intervalMinMinutes >= 10 && settings.intervalMinMinutes <= 1440))
    throw new Error("En k\u0131sa bekleme en az 10 dakika olmal\u0131.");
  if (!(settings.intervalMaxMinutes >= settings.intervalMinMinutes && settings.intervalMaxMinutes <= 2880))
    throw new Error("En uzun bekleme, en k\u0131sa beklemeden k\xFC\xE7\xFCk olamaz.");
  if (!settings.enabledMarketplaces.length)
    throw new Error("En az bir pazaryeri etkin olmal\u0131.");
  return settings;
}
