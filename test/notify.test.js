// Bildirim kalitesi testleri (adım 7).
//
// Telegram'a hiçbir şey gönderilmez: yalnızca metin üretimi ve tekrar bildirim
// politikası sınanır. Ağ çağrısı yapan gönderim yolu bilinçli olarak test dışı.
import { describe, expect, test } from "bun:test";

import { TelegramNotifier, allowsRepeatNotification, notificationPhoto } from "../src/notify.js";

// Kuyruğu ve ağ çağrısını devre dışı bırakmak için sahte veri dizini; dosya
// yazılmaz çünkü save() çağrılmıyor.
function makeNotifier() {
  const notifier = new TelegramNotifier(process.env.TMPDIR || ".");
  notifier.queue = [];
  return notifier;
}

const baseDeal = {
  marketplace: "trendyol",
  externalId: "123",
  title: "Kablosuz Kulaklık",
  url: "https://www.trendyol.com/urun/123",
  imageUrl: "https://cdn.example.com/a.jpg",
  currentPrice: 749.9,
  referencePrice: 1499,
  dropPercent: 50,
  observationCount: 12,
  trustScore: 88,
  evidence: "verified",
  provisional: false,
  spanHours: 30
};

describe("formatDeal", () => {
  test("temel alanlar yazılır", () => {
    const text = makeNotifier().formatDeal(baseDeal);
    expect(text).toContain("Kablosuz Kulaklık");
    expect(text).toContain("güven 88/100");
    expect(text).toContain("12 ölçüm");
    expect(text).toContain("%50.0");
    expect(text).toContain("749,90 TL");
    expect(text).toContain("trendyol");
  });

  test("kısa: en fazla 4 satır, bağlantı metinde tekrarlanmaz", () => {
    const text = makeNotifier().formatDeal({
      ...baseDeal,
      isLowestRecorded: true,
      history: { lowest: 699.9, highest: 1499, average: 1120.4, observations: 42, days: 90 }
    });
    const lines = text.split(/\n/);
    expect(lines.length).toBeLessThanOrEqual(4);
    // Bağlantı düğmede gider; metinde ikinci kez yer kaplamaz.
    expect(text).not.toContain("http");
    expect(text).not.toContain("<a href");
  });

  test("kayıtlı en düşük rozeti tek satır ayrıntı olarak yazılır", () => {
    const text = makeNotifier().formatDeal({ ...baseDeal, isLowestRecorded: true });
    expect(text).toContain("kaydettiğimiz en düşük fiyat");
  });

  test("rozet yoksa satır da yok", () => {
    const text = makeNotifier().formatDeal({ ...baseDeal, isLowestRecorded: false });
    expect(text).not.toContain("kaydettiğimiz en düşük fiyat");
  });

  test("fiyat geçmişi özeti tek satırda eklenir", () => {
    const text = makeNotifier().formatDeal({
      ...baseDeal,
      history: { lowest: 699.9, highest: 1499, average: 1120.4, observations: 42, days: 90 }
    });
    expect(text).toContain("90g: en düşük");
    expect(text).toContain("ort. 1.120,40");
  });

  test("tek ölçümlü geçmiş gösterilmez (uydurma istatistik yok)", () => {
    const text = makeNotifier().formatDeal({
      ...baseDeal,
      history: { lowest: 749.9, highest: 749.9, average: 749.9, observations: 1, days: 90 }
    });
    expect(text).not.toContain("90g:");
  });

  test("pazaryeri beyanı referansı kısa uyarıyla belirtilir", () => {
    const text = makeNotifier().formatDeal({
      ...baseDeal,
      evidence: "marketplace",
      observationCount: 0,
      declaredReferencePrice: 1999,
      referenceCapped: false
    });
    expect(text).toContain("referans: pazaryeri beyanı");
  });

  test("şişirilmiş liste fiyatı kısa uyarıyla belirtilir", () => {
    const text = makeNotifier().formatDeal({
      ...baseDeal,
      evidence: "marketplace",
      observationCount: 0,
      declaredReferencePrice: 9999,
      referenceCapped: true
    });
    expect(text).toContain("liste fiyatı şişikti");
  });

  test("HTML kaçışı yapılır (başlıkta etiket olamaz)", () => {
    const text = makeNotifier().formatDeal({ ...baseDeal, title: "<script>x</script>" });
    expect(text).not.toContain("<script>");
    expect(text).toContain("&lt;script&gt;");
  });

  test("fotoğraf varsayılan olarak gönderilmez (minimal bildirim)", () => {
    expect(notificationPhoto({ notifyPhoto: false }, "https://cdn.example.com/a.jpg")).toBe("");
    expect(notificationPhoto(undefined, "https://cdn.example.com/a.jpg")).toBe("");
  });

  test("notifyPhoto açıkken fotoğraf eklenir", () => {
    expect(notificationPhoto({ notifyPhoto: true }, "https://cdn.example.com/a.jpg"))
      .toBe("https://cdn.example.com/a.jpg");
  });

  test("açık olsa da geçersiz adres fotoğraf üretmez", () => {
    expect(notificationPhoto({ notifyPhoto: true }, "http://cdn.example.com/a.jpg")).toBe("");
    expect(notificationPhoto({ notifyPhoto: true }, "https://cdn.example.com/{size}/a.jpg")).toBe("");
    expect(notificationPhoto({ notifyPhoto: true }, "")).toBe("");
  });
});

describe("allowsRepeatNotification", () => {
  const now = Date.parse("2026-11-07T12:00:00.000Z");
  const twoHoursAgo = new Date(now - 2 * 3600000).toISOString();

  test("hiç bildirilmediyse izin verilir", () => {
    expect(allowsRepeatNotification({ last: null, price: 100, now })).toBe(true);
  });

  test("bekleme süresi dolmadı, fiyat aynı → tekrar gönderilmez", () => {
    const last = { price: 100, at: twoHoursAgo };
    expect(allowsRepeatNotification({ last, price: 100, cooldownHours: 24, now })).toBe(false);
  });

  test("bekleme süresi dolmadı ama fiyat %3'ten fazla düştü → gönderilir", () => {
    const last = { price: 100, at: twoHoursAgo };
    expect(allowsRepeatNotification({ last, price: 96, cooldownHours: 24, repeatDropPercent: 3, now })).toBe(true);
  });

  test("küçük düşüş (%1) tekrar mesajı hak etmez", () => {
    const last = { price: 100, at: twoHoursAgo };
    expect(allowsRepeatNotification({ last, price: 99, cooldownHours: 24, repeatDropPercent: 3, now })).toBe(false);
  });

  test("bekleme süresi dolduysa aynı fiyatla da gönderilir", () => {
    const last = { price: 100, at: twoHoursAgo };
    expect(allowsRepeatNotification({ last, price: 100, cooldownHours: 1, now })).toBe(true);
  });

  test("bozuk tarih güvenli tarafa düşer (engellemez)", () => {
    const last = { price: 100, at: "bozuk" };
    expect(allowsRepeatNotification({ last, price: 100, now })).toBe(true);
  });

  test("geçersiz fiyat gönderilmez", () => {
    const last = { price: 100, at: twoHoursAgo };
    expect(allowsRepeatNotification({ last, price: NaN, now })).toBe(false);
  });
});
