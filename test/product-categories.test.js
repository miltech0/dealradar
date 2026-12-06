// Kategori kolonu, backfill ve kategoriye göre ürün listeleme testleri.
// Amaç: "sadece ekran kartlarını göster" isteğinin uçtan uca çalıştığını
// kanıtlamak — sınıflandırma, kolon, indeks, filtre ve sayım.
import { describe, expect, test } from "bun:test";

import { DealDatabase } from "../src/database.js";

function makeDb() {
  return new DealDatabase(process.env.TMPDIR || ".", true);
}

function urun(db, externalId, title, { marketplace = "trendyol", category = null } = {}) {
  const at = new Date().toISOString();
  db.db.query("INSERT INTO products (marketplace,external_id,title,url,first_seen,last_seen,category) VALUES (?,?,?,?,?,?,?)")
    .run(marketplace, externalId, title, `https://ornek.test/${externalId}`, at, at, category);
  db.db.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)")
    .run(marketplace, externalId, 10000, at);
}

describe("şema", () => {
  test("products tablosunda category kolonu var", () => {
    const db = makeDb();
    const columns = db.db.query("PRAGMA table_info(products)").all().map((r) => String(r.name));
    expect(columns).toContain("category");
    db.close();
  });

  test("category indeksi kurulu", () => {
    const db = makeDb();
    const indexes = db.db.query("PRAGMA index_list(products)").all().map((r) => String(r.name));
    expect(indexes).toContain("idx_products_category");
    db.close();
  });
});

describe("recordProduct kategori yazar", () => {
  test("ekran kartı başlığı kategoriye işlenir", () => {
    const db = makeDb();
    db.recordProduct({
      marketplace: "trendyol", externalId: "ek1",
      title: "MSI GeForce RTX 4070 Ti SUPER 16GB GDDR6X", url: "https://ornek.test/ek1",
      currentPrice: 30000
    });
    const row = db.db.query("SELECT category FROM products WHERE external_id='ek1'").get();
    expect(String(row.category)).toBe("ekran-karti");
    db.close();
  });

  test("laptop içindeki GPU laptop olarak kalır", () => {
    const db = makeDb();
    db.recordProduct({
      marketplace: "trendyol", externalId: "lp1",
      title: "Lenovo LOQ i7-13650HX 16GB 512GB SSD RTX 4060 15.6\"", url: "https://ornek.test/lp1",
      currentPrice: 40000
    });
    const row = db.db.query("SELECT category FROM products WHERE external_id='lp1'").get();
    expect(String(row.category)).toBe("laptop");
    db.close();
  });
});

describe("backfillCategories", () => {
  test("kategorisiz ürünleri doldurur", () => {
    const db = makeDb();
    urun(db, "b1", "SAPPHIRE Radeon RX 9070 XT 16GB GDDR6");
    urun(db, "b2", "Samsung 990 PRO 2TB NVMe SSD");
    const filled = db.backfillCategories();
    expect(filled).toBe(2);
    const rows = db.db.query("SELECT external_id, category FROM products ORDER BY external_id").all();
    expect(String(rows[0].category)).toBe("ekran-karti");
    expect(String(rows[1].category)).toBe("ssd");
    db.close();
  });

  test("ikinci çağrıda tekrar çalışmaz (damga)", () => {
    const db = makeDb();
    urun(db, "b1", "Razer Kulaklık");
    expect(db.backfillCategories()).toBe(1);
    expect(db.backfillCategories()).toBe(0);
    db.close();
  });

  test("force ile damga yok sayılır", () => {
    const db = makeDb();
    urun(db, "b1", "Razer Kulaklık", { category: null });
    db.backfillCategories();
    db.db.query("UPDATE products SET category=NULL").run();
    expect(db.backfillCategories(true)).toBe(1);
    db.close();
  });

  test("damga yoksa eski yanlış etiketler düzeltilir", () => {
    // Kural seti değiştiğinde damga artırılır; eski sürümün etiketleri
    // (ör. laptop sanılan monitör) yeniden hesaplanmalı. Sadece NULL
    // satırları doldurmak bu düzeltmeyi engellerdi.
    const db = makeDb();
    urun(db, "m1", "BenQ MA320U 32'' 4K IPS MacBook Pro/Air Destekli Pivot Monitör", { category: "laptop" });
    expect(db.backfillCategories()).toBe(1);
    const row = db.db.query("SELECT category FROM products WHERE external_id='m1'").get();
    expect(String(row.category)).not.toBe("laptop");
    db.close();
  });
});

describe("listRecentProducts kategori filtresi", () => {
  test("yalnızca istenen kategoriyi döndürür", () => {
    const db = makeDb();
    urun(db, "ek1", "ASUS Dual RTX 4060 Ti 8GB", { category: "ekran-karti" });
    urun(db, "ek2", "Sapphire Pulse RX 7800 XT 16GB", { category: "ekran-karti" });
    urun(db, "ss1", "Samsung 990 PRO 2TB SSD", { category: "ssd" });
    const items = db.listRecentProducts(50, undefined, "ekran-karti");
    expect(items.length).toBe(2);
    for (const item of items)
      expect(item.category).toBe("ekran-karti");
    db.close();
  });

  test("kategori verilmezse hepsi gelir", () => {
    const db = makeDb();
    urun(db, "a", "RTX 4060", { category: "ekran-karti" });
    urun(db, "b", "SSD 1TB", { category: "ssd" });
    expect(db.listRecentProducts(50).length).toBe(2);
    db.close();
  });

  test("\"hepsi\" özel değeri filtre uygulamaz", () => {
    const db = makeDb();
    urun(db, "a", "RTX 4060", { category: "ekran-karti" });
    urun(db, "b", "SSD 1TB", { category: "ssd" });
    expect(db.listRecentProducts(50, undefined, "hepsi").length).toBe(2);
    db.close();
  });

  test("sonuç nesnesinde category alanı var", () => {
    const db = makeDb();
    urun(db, "a", "RTX 4060", { category: "ekran-karti" });
    const [item] = db.listRecentProducts(10);
    expect(item.category).toBe("ekran-karti");
    db.close();
  });
});

describe("categoryCounts", () => {
  test("kategori başına sayım verir", () => {
    const db = makeDb();
    urun(db, "a", "RTX 4060", { category: "ekran-karti" });
    urun(db, "b", "RX 7800", { category: "ekran-karti" });
    urun(db, "c", "SSD 1TB", { category: "ssd" });
    const counts = db.categoryCounts();
    const byKey = Object.fromEntries(counts.map((c) => [c.category, c.count]));
    expect(byKey["ekran-karti"]).toBe(2);
    expect(byKey.ssd).toBe(1);
    db.close();
  });

  test("kategorisi NULL olan ürün 'diger' sayılır", () => {
    const db = makeDb();
    urun(db, "a", "Bilinmeyen şey", { category: null });
    const counts = db.categoryCounts();
    expect(counts).toContainEqual({ category: "diger", count: 1 });
    db.close();
  });
});
