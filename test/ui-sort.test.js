// Arayüz yardımcı testleri (adım 8).
//
// Buradaki fonksiyonlar tarayıcıda çalışır, import edilemez. Bu yüzden
// ui.html'in İÇİNDEN çıkarılıp değerlendiriliyor: test edilen kod, gerçekten
// gönderilen kod. Kopyala-yapıştır bir kopya test edilmiş olmuyor.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

const html = readFileSync(join(import.meta.dir, "..", "src", "web", "ui.html"), "utf8");

/** ui.html içinden bir fonksiyon tanımını kabaca çıkarır (ilk kapanışa kadar). */
function extractFunction(name) {
  const start = html.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} ui.html içinde bulunamadı`);
  let depth = 0;
  let index = html.indexOf("{", start);
  const bodyStart = index;
  for (; index < html.length; index++) {
    if (html[index] === "{") depth++;
    else if (html[index] === "}") {
      depth--;
      if (depth === 0) return html.slice(start, index + 1);
    }
  }
  throw new Error(`${name} gövdesi kapanmadı (${bodyStart})`);
}

const source = ["parseCellNumber", "parseCellDate", "headerKind", "cellValue"].map(extractFunction).join("\n");
const ui = new Function(`${source}; return { parseCellNumber, parseCellDate, headerKind, cellValue };`)();

describe("ui.html: sayı çözümleyici", () => {
  test("Türkçe para biçimi", () => {
    expect(ui.parseCellNumber("1.234,56 TL")).toBeCloseTo(1234.56, 2);
    expect(ui.parseCellNumber("749,90 ₺")).toBeCloseTo(749.9, 2);
    expect(ui.parseCellNumber("16.200,00 TL")).toBeCloseTo(16200, 2);
  });

  test("yüzde ve düz sayı", () => {
    expect(ui.parseCellNumber("%12,5")).toBeCloseTo(12.5, 2);
    expect(ui.parseCellNumber("88")).toBe(88);
  });

  test("binlik ayırıcısız değer bozulmaz", () => {
    expect(ui.parseCellNumber("1234")).toBe(1234);
  });

  test("eksi değer korunur", () => {
    expect(ui.parseCellNumber("-45,5")).toBeCloseTo(-45.5, 2);
  });

  test("veri yoksa null döner (sıralamada sona düşer)", () => {
    expect(ui.parseCellNumber("—")).toBeNull();
    expect(ui.parseCellNumber("")).toBeNull();
    expect(ui.parseCellNumber("Henüz yok")).toBeNull();
  });
});

describe("ui.html: tarih çözümleyici", () => {
  test("tr-TR tarih-saat", () => {
    const value = ui.parseCellDate("7.11.2026 03:14:22");
    expect(Number.isFinite(value)).toBe(true);
    const date = new Date(value);
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(10); // Kasım
    expect(date.getDate()).toBe(7);
    expect(date.getHours()).toBe(3);
    expect(date.getMinutes()).toBe(14);
  });

  test("saatsiz tarih de çözülür", () => {
    const date = new Date(ui.parseCellDate("01.02.2026"));
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(1);
    expect(date.getDate()).toBe(1);
  });

  test("tarih değilse null", () => {
    expect(ui.parseCellDate("Kablosuz Kulaklık")).toBeNull();
    expect(ui.parseCellDate("—")).toBeNull();
  });
});

describe("ui.html: sütun türü", () => {
  test("para sütunları sayı olarak sıralanır", () => {
    for (const title of ["Fiyat", "Güncel", "Hedef", "En düşük", "Önceki", "Yeni", "Fark"])
      expect(ui.headerKind(title)).toBe("number");
  });

  test("indirim ve güven sayı", () => {
    expect(ui.headerKind("İndirim")).toBe("number");
    expect(ui.headerKind("Güven puanı")).toBe("number");
  });

  test("tarih sütunları", () => {
    expect(ui.headerKind("Tarih")).toBe("date");
    expect(ui.headerKind("Ölçüm")).toBe("date");
  });

  test("metin sütunları metin kalır", () => {
    expect(ui.headerKind("Mağaza")).toBe("text");
    expect(ui.headerKind("Ürün")).toBe("text");
    expect(ui.headerKind("Durum")).toBe("text");
  });
});

describe("ui.html: hücre değeri", () => {
  const cell = (text) => ({ textContent: text });

  test("para hücresi sayıya döner", () => {
    expect(ui.cellValue(cell("1.299,00 TL"), "number")).toBeCloseTo(1299, 2);
  });

  test("tarih hücresi zaman damgasına döner", () => {
    expect(Number.isFinite(ui.cellValue(cell("7.11.2026 03:14:22"), "date"))).toBe(true);
  });

  test("metin hücresi Türkçe küçük harfe iner", () => {
    expect(ui.cellValue(cell("İSTANBUL"), "text")).toBe("istanbul");
  });

  test("metin sütununda sayı varsa sayı olarak kalır", () => {
    expect(ui.cellValue(cell("42"), "text")).toBe(42);
  });
});

describe("ui.html: kısayol ve durum öğeleri yerinde", () => {
  test("yükleme çubuğu ve kısayol penceresi tanımlı", () => {
    expect(html).toContain('id="busyBar"');
    expect(html).toContain('id="shortcutModal"');
    expect(html).toContain('id="closeShortcuts"');
  });

  test("kısayol tuşları bağlanmış", () => {
    expect(html).toContain("const TAB_ORDER=['dashboard','scan','products','watchlist','deals','compare']");
    expect(html).toContain("addEventListener('keydown'");
  });

  test("dar pencere için min-width kaldırıldı", () => {
    // Eski kural body{min-width:760px} idi; 760px altına inen pencerede
    // yatay kaydırma çıkıyordu.
    expect(html).not.toContain("min-width:760px");
    expect(html).toContain("@media(max-width:720px)");
  });

  test("sıralama seçimi veri yenilenince korunur (gözlemci var)", () => {
    expect(html).toContain("new MutationObserver(()=>applyStoredSort(table))");
  });
});
