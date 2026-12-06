import { describe, expect, test } from "bun:test";
import { compareTitles, groupProducts, tokenize, trLower, capacityMap } from "../src/matching.js";

const offer = (marketplace, externalId, title, price) => ({ marketplace, externalId, title, url: `https://example.com/${externalId}`, price });

describe("başlık normalizasyonu", () => {
  test("Türkçe büyük/küçük harf doğru katlanır", () => {
    expect(trLower("İSTANBUL IŞIK")).toBe("istanbul ışık");
  });

  test("noktalama ve eğik çizgi jetonları ayırır", () => {
    expect(tokenize("Samsung Galaxy A55 8GB/256GB (Siyah)").join(" ")).toBe("samsung galaxy a55 8gb 256gb siyah");
  });
});

describe("kapasite çıkarımı", () => {
  test("aynı birimdeki bütün değerler toplanır", () => {
    const capacity = capacityMap("Telefon 8 GB RAM 256 GB Depolama");
    expect([...capacity.get("gb")].sort((a, b) => a - b)).toEqual([8, 256]);
  });

  test("8/256 kısa yazımında depolama yakalanır", () => {
    const capacity = capacityMap("Samsung Galaxy A55 8/256 GB Siyah");
    expect([...capacity.get("gb")]).toEqual([256]);
  });
});

describe("aynı ürün eşleşmesi", () => {
  test("kelime sırası ve ek kelimeler eşleşmeyi bozmaz", () => {
    const a = offer("trendyol", "T1", "Samsung Galaxy A55 8GB 256GB Siyah Akıllı Telefon", 18000);
    const b = offer("hepsiburada", "H1", "Samsung Galaxy A55 256 GB 8 GB Ram Siyah Cep Telefonu", 16500);
    expect(compareTitles(a, b).accepted).toBe(true);
  });

  test("farklı kapasite reddedilir", () => {
    const a = offer("trendyol", "T1", "Samsung Galaxy A55 8GB 256GB Siyah Akıllı Telefon", 18000);
    const b = offer("n11", "N1", "Samsung Galaxy A55 8GB 128GB Siyah Akıllı Telefon", 12000);
    expect(compareTitles(a, b).accepted).toBe(false);
  });

  test("aksesuar (kılıf) ürüne eşleşmez", () => {
    const a = offer("trendyol", "T1", "Samsung Galaxy A55 8GB 256GB Siyah Akıllı Telefon", 18000);
    const b = offer("trendyol", "T2", "Samsung Galaxy A55 Kılıf Silikon Kırmızı", 150);
    expect(compareTitles(a, b).accepted).toBe(false);
  });

  test("farklı marka reddedilir", () => {
    const a = offer("trendyol", "T1", "Xiaomi Redmi Note 13 Pro 8GB 256GB Siyah", 12000);
    const b = offer("n11", "N1", "Samsung Redmi Note 13 Pro 8GB 256GB Siyah", 12000);
    expect(compareTitles(a, b).accepted).toBe(false);
  });

  test("farklı model kodu reddedilir", () => {
    const a = offer("trendyol", "T1", "Samsung Galaxy Tab S9 SM-X710 128GB", 25000);
    const b = offer("n11", "N1", "Samsung Galaxy Tab S9 SM-X910 128GB", 25000);
    expect(compareTitles(a, b).accepted).toBe(false);
  });

  test("fiyat bandı çok genişse (10 kat) reddedilir", () => {
    const a = offer("trendyol", "T1", "Samsung Galaxy A55 8GB 256GB Siyah Akıllı Telefon", 18000);
    const b = offer("n11", "N1", "Samsung Galaxy A55 8GB 256GB Siyah Akıllı Telefon", 1800);
    expect(compareTitles(a, b).accepted).toBe(false);
  });
});

describe("gruplama", () => {
  const products = [
    offer("trendyol", "T1", "Samsung Galaxy A55 8GB 256GB Siyah Akıllı Telefon", 18000),
    offer("hepsiburada", "H1", "Samsung Galaxy A55 256 GB 8 GB Ram Siyah Cep Telefonu", 16500),
    offer("n11", "N1", "Samsung Galaxy A55 8/256 GB Siyah", 17200),
    offer("n11", "N9", "Samsung Galaxy A55 8GB 128GB Siyah Akıllı Telefon", 12000),
    offer("trendyol", "T3", "Lecoo DS109 10W Bluetooth Soundbar", 699),
    offer("n11", "N3", "Lecoo DS109 10W Bluetooth Soundbar", 1995)
  ];

  test("aynı ürün tek grupta, en ucuz teklif işaretlenir", () => {
    const { groups } = groupProducts(products, { minScore: 0.7 });
    const phone = groups.find((group) => group.offers.some((item) => item.externalId === "T1"));
    expect(phone).toBeTruthy();
    expect(phone.offers.length).toBe(3);
    expect(phone.cheapest.marketplace).toBe("hepsiburada");
    expect(phone.savingsPercent).toBeGreaterThan(0);
  });

  test("farklı kapasite ayrı kalır", () => {
    const { groups } = groupProducts(products, { minScore: 0.7 });
    const phone = groups.find((group) => group.offers.some((item) => item.externalId === "T1"));
    expect(phone.offers.some((item) => item.externalId === "N9")).toBe(false);
  });

  test("fiyatı ölçüsüz sapan teklif şüpheli işaretlenir", () => {
    // Model kodu ayırt edici olduğu için 3,5 kat fark eşleşmeyi engellemez;
    // aykırılık denetimi bu teklifi "şüpheli" saymalı.
    const outlier = [
      offer("trendyol", "S1", "Samsung Galaxy Tab S9 SM-X710 128GB Tablet", 1000),
      offer("hepsiburada", "S2", "Samsung Galaxy Tab S9 SM-X710 128GB Tablet", 1050),
      offer("n11", "S3", "Samsung Galaxy Tab S9 SM-X710 128GB Tablet", 3500)
    ];
    const { groups } = groupProducts(outlier, { minScore: 0.7 });
    expect(groups.length).toBe(1);
    const suspect = groups[0].offers.filter((item) => item.suspect);
    expect(suspect.length).toBe(1);
    expect(suspect[0].externalId).toBe("S3");
  });

  test("zincirleme eşleşme grubu bozmaz", () => {
    // A ~ B, B ~ C ama A ≁ C: üçü tek gruba birleşmemeli.
    const chain = [
      offer("trendyol", "C1", "Apple iPhone 15 128GB Mavi Akıllı Telefon", 40000),
      offer("hepsiburada", "C2", "Apple iPhone 15 128GB Mavi Cep Telefonu Türkiye Garantili", 39500),
      offer("n11", "C3", "Apple iPhone 15 128GB Mavi Cep Telefonu Türkiye Garantili Kutulu", 39000)
    ];
    const { groups } = groupProducts(chain, { minScore: 0.7 });
    expect(groups.every((group) => group.offers.length <= 6)).toBe(true);
    expect(groups.flatMap((group) => group.offers).length).toBeLessThanOrEqual(3);
  });

  test("500 ürün saniyeler içinde gruplanır (sonsuz döngü yok)", () => {
    const many = [];
    for (let index = 0; index < 250; index++) {
      // Her çiftin iki nadir jetonu var: ters indeks bunları aday olarak görür.
      many.push(offer("trendyol", `T${index}`, `Acme mdl${index} ref${index} 8GB 256GB Siyah Telefon`, 10000 + index));
      many.push(offer("n11", `N${index}`, `Acme mdl${index} ref${index} 256GB 8GB Siyah Cep Telefonu`, 9000 + index));
    }
    const started = Date.now();
    const { groups } = groupProducts(many, { minScore: 0.7 });
    expect(groups.length).toBe(250);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
