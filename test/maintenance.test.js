// Rutin veritabanı bakımı testleri (v0.14.7).
//
// Bakımın üç işi var: süresi dolmuş fiyat geçmişini budamak, aylardır
// görülmeyen ürünleri silmek ve dosyayı gerektiğinde küçültmek. En kritik
// değişmez: İZLEME LİSTESİNDEKİ ÜRÜN ASLA SİLİNMEZ — kullanıcı onu takip
// ediyor. İkincisi: hâlâ görülen ürünün fiyat geçmişi kopmamalı.
import { describe, expect, test } from "bun:test";

import { DealDatabase } from "../src/database.js";

const gun = 86400000;
const iso = (ms) => new Date(ms).toISOString();

function makeDb() {
  return new DealDatabase(process.env.TMPDIR || ".", true);
}

function urun(db, externalId, { lastSeenDaysAgo = 0, marketplace = "trendyol" } = {}) {
  const at = iso(Date.now() - lastSeenDaysAgo * gun);
  db.db.query("INSERT INTO products (marketplace,external_id,title,url,first_seen,last_seen) VALUES (?,?,?,?,?,?)")
    .run(marketplace, externalId, `Ürün ${externalId}`, `https://www.trendyol.com/${externalId}`, at, at);
}

function gozlem(db, externalId, { daysAgo = 0, marketplace = "trendyol", price = 10000 } = {}) {
  db.db.query("INSERT INTO price_observations (marketplace,external_id,price_cents,observed_at) VALUES (?,?,?,?)")
    .run(marketplace, externalId, price, iso(Date.now() - daysAgo * gun));
}

function indirim(db, externalId, { daysAgo = 0 } = {}) {
  db.db.query("INSERT INTO local_deals (marketplace,external_id,title,url,current_price_cents,reference_price_cents,drop_percent,observation_count,found_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("trendyol", externalId, `Ürün ${externalId}`, `https://www.trendyol.com/${externalId}`, 10000, 20000, 50, 3, iso(Date.now() - daysAgo * gun));
}

function say(db, table) {
  return db.db.query(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
}

describe("bakım: bayat ürünler", () => {
  test("aylardır görülmeyen ürün silinir, yeni görülen kalır", () => {
    const db = makeDb();
    urun(db, "ESKI", { lastSeenDaysAgo: 200 });
    urun(db, "YENI", { lastSeenDaysAgo: 1 });
    const r = db.maintain({ productRetentionDays: 90 });
    expect(r.products).toBe(1);
    expect(say(db, "products")).toBe(1);
    expect(db.db.query("SELECT external_id FROM products").get().external_id).toBe("YENI");
  });

  test("sınır gününden genç ürün silinmez", () => {
    const db = makeDb();
    urun(db, "SINIRDA", { lastSeenDaysAgo: 89 });
    expect(db.maintain({ productRetentionDays: 90 }).products).toBe(0);
    expect(say(db, "products")).toBe(1);
  });

  test("İZLEME LİSTESİNDEKİ ürün yaşlı olsa da silinmez", () => {
    const db = makeDb();
    urun(db, "TAKIPTE", { lastSeenDaysAgo: 400 });
    db.db.query("INSERT INTO watchlist (marketplace,external_id,title,url,target_price_cents,created_at) VALUES (?,?,?,?,?,?)")
      .run("trendyol", "TAKIPTE", "Takip Ürünü", "https://www.trendyol.com/TAKIPTE", 5000, iso(Date.now()));
    const r = db.maintain({ productRetentionDays: 90 });
    expect(r.products).toBe(0);
    expect(say(db, "products")).toBe(1);
    expect(say(db, "watchlist")).toBe(1);
  });

  test("ürün silinince gözlem, bildirim ve grup teklifi de silinir", () => {
    const db = makeDb();
    urun(db, "GIDEN", { lastSeenDaysAgo: 300 });
    gozlem(db, "GIDEN", { daysAgo: 300 });
    db.db.query("INSERT INTO notification_log (marketplace,external_id,kind,price_cents,notified_at) VALUES (?,?,?,?,?)")
      .run("trendyol", "GIDEN", "deal", 10000, iso(Date.now()));
    db.db.query("INSERT INTO product_group_offers (marketplace,external_id,group_key,price_cents) VALUES (?,?,?,?)")
      .run("trendyol", "GIDEN", "g1", 10000);

    db.maintain({ productRetentionDays: 90 });
    expect(say(db, "price_observations")).toBe(0);
    expect(say(db, "notification_log")).toBe(0);
    expect(say(db, "product_group_offers")).toBe(0);
  });
});

describe("bakım: süreli kayıtlar", () => {
  test("süresi dolmuş fiyat gözlemleri budanır", () => {
    const db = makeDb();
    urun(db, "A");
    gozlem(db, "A", { daysAgo: 60 });
    gozlem(db, "A", { daysAgo: 3 });
    const r = db.maintain({ observationRetentionDays: 45 });
    expect(r.observations).toBe(1);
    expect(say(db, "price_observations")).toBe(1);
  });

  test("süresi dolmuş indirim kayıtları budanır", () => {
    const db = makeDb();
    urun(db, "A");
    indirim(db, "A", { daysAgo: 200 });
    indirim(db, "A", { daysAgo: 5 });
    const r = db.maintain({ dealRetentionDays: 180 });
    expect(r.deals).toBe(1);
    expect(say(db, "local_deals")).toBe(1);
  });

  test("sahipsiz gözlemler temizlenir", () => {
    const db = makeDb();
    // Ürünü hiç olmayan gözlem (bozulma artığı).
    gozlem(db, "HAYALET", { daysAgo: 1 });
    const r = db.maintain({});
    expect(r.orphanObservations).toBe(1);
    expect(say(db, "price_observations")).toBe(0);
  });
});

describe("bakım: güvenlik ve davranış", () => {
  test("boş veritabanında hata vermez", () => {
    const db = makeDb();
    const r = db.maintain({});
    expect(r.products).toBe(0);
    expect(r.observations).toBe(0);
    expect(r.vacuumed).toBe(false);
  });

  test("VACUUM yalnızca eşik geçilince çalışır", () => {
    const db = makeDb();
    urun(db, "A");
    // Eşiği %99'a çekip zorlamıyoruz: boş oran düşükse VACUUM atlanmalı.
    const sakin = db.maintain({ vacuumMinFreePercent: 99 });
    expect(sakin.vacuumed).toBe(false);
    const zorla = db.maintain({ force: true });
    expect(zorla.vacuumed).toBe(true);
  });

  test("bakım sonrası veritabanı hâlâ sorgulanabilir (VACUUM bozmadı)", () => {
    const db = makeDb();
    urun(db, "A");
    gozlem(db, "A");
    db.maintain({ force: true });
    expect(db.maintain({}).products).toBe(0);
    expect(say(db, "products")).toBe(1);
  });

  test("iki kez çalıştırmak ikinci turda hiçbir şey silmez", () => {
    const db = makeDb();
    urun(db, "A", { lastSeenDaysAgo: 200 });
    urun(db, "B");
    expect(db.maintain({}).products).toBe(1);
    const ikinci = db.maintain({});
    expect(ikinci.products).toBe(0);
    expect(ikinci.observations).toBe(0);
    expect(ikinci.deals).toBe(0);
  });
});

describe("bakım: zamanlama (sunucu tarafı)", () => {
  const SERVER = require("node:fs").readFileSync(
    require("node:path").join(import.meta.dir, "..", "src", "server.js"), "utf8");

  test("6 saatlik damga veritabanında tutulur (yeniden başlatma sıklığı bozmaz)", () => {
    expect(SERVER).toContain('metaGet("maintenance_at")');
    expect(SERVER).toContain('metaSet("maintenance_at"');
    expect(SERVER).toContain("intervalHours = 6");
  });

  test("açılışta ve tur sonunda çalışır", () => {
    // Açılış: tarama duraklatılmış olsa bile bakım yapılsın.
    expect(SERVER.match(/this\.runMaintenance\(\)/g)?.length).toBeGreaterThanOrEqual(2);
  });

  test("elle tetikleme ucu var, tarama sürerken reddeder", () => {
    expect(SERVER).toContain('url.pathname === "/maintenance"');
    expect(SERVER).toContain("runMaintenance({ force: true");
    expect(SERVER).toContain("Tarama s");
  });
});
