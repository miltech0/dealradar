// Çift kayıt temizliği testleri.
//
// Telegram'da aynı bildirim iki kez gelmesinin kök nedeni: aynı ürün iki farklı
// kimlikle kaydediliyordu (DOM kartında sku yok → URL karması, gömülü veride
// sku var → HBCV…). Bu dosya hem kimlik düzeltmesini hem de eski çiftleri
// birleştiren geçişi doğrular.
import { describe, expect, test } from "bun:test";

import { DealDatabase } from "../src/database.js";

const now = new Date().toISOString();
const url = "https://www.hepsiburada.com/aqara-titresim-sensoru-pm-HBC000015S2NV";

function makeDb() {
  const db = new DealDatabase(process.env.TMPDIR || ".", true);
  db.migrate();
  return db;
}

function addProduct(db, externalId, extra = {}) {
  db.recordProduct({
    marketplace: "hepsiburada",
    externalId,
    title: "Aqara Titreşim Sensörü",
    url,
    imageUrl: "https://cdn.example.com/a.jpg",
    currentPrice: 1299,
    ...extra
  });
}

function addObservation(db, externalId, price, at = now) {
  db.db.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)")
    .run("hepsiburada", externalId, Math.round(price * 100), at);
}

describe("dedupeProductsByUrl", () => {
  test("aynı adresin iki kimliğini tek satıra indirir", () => {
    const db = makeDb();
    addProduct(db, "HBC000015S2NV");
    addProduct(db, "5775bf3e78818c117430fe35");
    const before = db.db.query("SELECT COUNT(*) c FROM products").get().c;
    expect(before).toBe(2);

    const result = db.dedupeProductsByUrl("test-dedupe");
    expect(result.merged).toBe(1);
    expect(result.removed).toBe(1);
    expect(db.db.query("SELECT COUNT(*) c FROM products").get().c).toBe(1);
  });

  test("gözlemleri tek kimlik altında toplar (geçmiş kaybolmaz)", () => {
    const db = makeDb();
    addProduct(db, "HBC000015S2NV");
    addProduct(db, "5775bf3e78818c117430fe35");
    addObservation(db, "HBC000015S2NV", 1499);
    addObservation(db, "5775bf3e78818c117430fe35", 1299);
    db.dedupeProductsByUrl("test-dedupe");

    const kept = db.db.query("SELECT external_id FROM products").get().external_id;
    const total = db.db.query("SELECT COUNT(*) c FROM price_observations").get().c;
    // Her recordProduct bir gözlem de yazar: 2 kayıt + 2 elle eklenen = 4.
    // Önemli olan: birleştirme gözlem kaybetmez, hepsi tek kimlik altında kalır.
    expect(total).toBe(4);
    const spread = db.db.query("SELECT COUNT(DISTINCT external_id) c FROM price_observations").get().c;
    expect(spread).toBe(1);
    expect(kept).toBe("HBC000015S2NV");
  });

  test("URL'deki kanonik kimlik hedef seçilir (gözlem sayısı değil)", () => {
    const db = makeDb();
    addProduct(db, "HBC000015S2NV");
    addProduct(db, "5775bf3e78818c117430fe35");
    addObservation(db, "5775bf3e78818c117430fe35", 1499);
    addObservation(db, "5775bf3e78818c117430fe35", 1399);
    addObservation(db, "5775bf3e78818c117430fe35", 1299);
    addObservation(db, "HBC000015S2NV", 1299);
    db.dedupeProductsByUrl("test-dedupe");
    // Eski kayıt daha çok gözlem taşısa da kanonik kimlik (adresten gelen)
    // kazanır; yoksa tarama her turda çifti yeniden üretiyordu.
    expect(db.db.query("SELECT external_id FROM products").get().external_id)
      .toBe("HBC000015S2NV");
    // 3 elle eklenen + kayıt sırasında yazılan 3 = 6 gözlem, tek kimlikte.
    expect(db.db.query("SELECT COUNT(*) c FROM price_observations").get().c).toBe(6);
    expect(db.db.query("SELECT COUNT(DISTINCT external_id) c FROM price_observations").get().c).toBe(1);
  });

  test("bildirim defteri hedefte korunur (tekrar bildirim kapısı bozulmaz)", () => {
    const db = makeDb();
    addProduct(db, "HBC000015S2NV");
    addProduct(db, "5775bf3e78818c117430fe35");
    db.recordNotification("hepsiburada", "5775bf3e78818c117430fe35", "deal", 1299);
    db.dedupeProductsByUrl("test-dedupe");
    const rows = db.db.query("SELECT external_id,kind FROM notification_log").all();
    expect(rows.length).toBe(1);
    expect(rows[0].external_id).toBe("HBC000015S2NV");
    expect(rows[0].kind).toBe("deal");
  });

  test("izleme listesi kaydı hedefe taşınır", () => {
    const db = makeDb();
    addProduct(db, "HBC000015S2NV");
    addProduct(db, "5775bf3e78818c117430fe35");
    db.addWatch("hepsiburada", "5775bf3e78818c117430fe35", 900);
    db.dedupeProductsByUrl("test-dedupe");
    const watches = db.db.query("SELECT external_id,target_price_cents FROM watchlist").all();
    expect(watches.length).toBe(1);
    expect(watches[0].external_id).toBe("HBC000015S2NV");
    expect(watches[0].target_price_cents).toBe(90000);
  });

  test("ikinci çalıştırmada iş yapmaz (idempotent)", () => {
    const db = makeDb();
    addProduct(db, "HBC000015S2NV");
    addProduct(db, "5775bf3e78818c117430fe35");
    db.dedupeProductsByUrl("test-dedupe");
    const again = db.dedupeProductsByUrl("test-dedupe");
    expect(again.merged).toBe(0);
    expect(again.removed).toBe(0);
  });

  test("farklı adresler birleştirilmez", () => {
    const db = makeDb();
    addProduct(db, "HBC000015S2NV");
    db.recordProduct({
      marketplace: "hepsiburada",
      externalId: "HBC00004KFSAH",
      title: "Başka ürün",
      url: "https://www.hepsiburada.com/baska-urun-pm-HBC00004KFSAH",
      currentPrice: 4999
    });
    const result = db.dedupeProductsByUrl("test-dedupe");
    expect(result.merged).toBe(0);
    expect(db.db.query("SELECT COUNT(*) c FROM products").get().c).toBe(2);
  });
});
