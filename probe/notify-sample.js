// Canlı bildirim biçimini (kısa metin, fotoğrafsız) gerçek yoldan sınar.
// Tek mesaj gönderir; kullanıcının kendi sohbetine düşer.
import { join } from "path";
import { TelegramNotifier } from "../src/notify.js";

const notifier = new TelegramNotifier(join(process.env.LOCALAPPDATA, "DealRadar"));
notifier.config = { ...notifier.config, enabled: true, notifyPhoto: false, minDropPercent: 0, quietHours: [] };
console.log("hazir:", notifier.ready, "| enabled:", notifier.config.enabled, "| token:", Boolean(notifier.config.botToken), "| chat:", Boolean(notifier.config.chatId), "| path:", notifier.path);
const queued = notifier.notifyDeal({
  marketplace: "hepsiburada",
  externalId: "TEST-MINIMAL-1",
  title: "Aqara DJT11LM Akıllı Titreşim Sensörü Apple Home Destek",
  url: "https://www.hepsiburada.com/aqara-titresim-sensoru-pm-HBC000015S2NV",
  imageUrl: "https://productimages.hepsiburada.net/s/777/400/110002934244992.jpg",
  currentPrice: 499,
  referencePrice: 749.9,
  dropPercent: 33.5,
  observationCount: 6,
  trustScore: 94,
  evidence: "verified",
  provisional: false,
  isLowestRecorded: true,
  history: { lowest: 699.9, average: 1120.4, observations: 42, days: 90 }
});
console.log("kuyruga alindi:", queued);
await new Promise((r) => setTimeout(r, 6000));
console.log("gonderilen:", notifier.sent, "hata:", notifier.failed, notifier.lastError || "");
