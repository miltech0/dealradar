// Güvenlik regresyon testleri (v0.14.5).
//
// Denetimde bulunan ve düzeltilen açıklar burada kilitlenir; biri geri gelirse
// test kırmızı yanar. Her testin gerekçesi yorumda.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deactivateCsv, tokenMatches } from "../src/server.js";
import { productUrlAllowed } from "../src/scanner.js";
import { isInternalHost, normalizeProducts } from "../src/marketplaces.js";

const ROOT = join(import.meta.dir, "..");
const SERVER = readFileSync(join(ROOT, "src", "server.js"), "utf8");
const NOTIFY = readFileSync(join(ROOT, "src", "notify.js"), "utf8");
const UI = readFileSync(join(ROOT, "src", "web", "ui.html"), "utf8");

describe("SSRF: ürün adresi kendi pazaryerinde olmalı", () => {
  test("pazaryerinin kendi alan adı geçer", () => {
    expect(productUrlAllowed("https://www.trendyol.com/x-p-123", "trendyol")).toBe(true);
    expect(productUrlAllowed("https://www.hepsiburada.com/x-p-HBC1", "hepsiburada")).toBe(true);
    expect(productUrlAllowed("https://www.n11.com/urun/x-123", "n11")).toBe(true);
    expect(productUrlAllowed("https://www.amazon.com.tr/dp/B08X", "amazon")).toBe(true);
  });

  test("alt alan adları geçer", () => {
    expect(productUrlAllowed("https://m.trendyol.com/x-p-1", "trendyol")).toBe(true);
    expect(productUrlAllowed("https://trendyol.com/x-p-1", "trendyol")).toBe(true);
  });

  test("iç ağ / yerel makine reddedilir", () => {
    for (const url of [
      "http://127.0.0.1:53245/",
      "http://localhost:53245/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/",
      "http://172.16.0.1/",
      "http://[::1]:8080/"
    ])
      expect(productUrlAllowed(url, "trendyol")).toBe(false);
  });

  test("başka alan adı reddedilir (açık yönlendirme ile atlatma dahil)", () => {
    expect(productUrlAllowed("https://evil.example/x", "trendyol")).toBe(false);
    // Alan adı taklidi: "trendyol.com.evil.example" alt alan değildir.
    expect(productUrlAllowed("https://trendyol.com.evil.example/x", "trendyol")).toBe(false);
    // Kullanıcı adı hilesi: burada host evil.example'dır.
    expect(productUrlAllowed("https://www.trendyol.com@evil.example/x", "trendyol")).toBe(false);
  });

  test("http dışı şemalar reddedilir", () => {
    expect(productUrlAllowed("file:///C:/Windows/win.ini", "trendyol")).toBe(false);
    expect(productUrlAllowed("javascript:alert(1)", "trendyol")).toBe(false);
    expect(productUrlAllowed("data:text/html,<script>", "trendyol")).toBe(false);
  });

  test("bozuk / boş adres reddedilir", () => {
    expect(productUrlAllowed("", "trendyol")).toBe(false);
    expect(productUrlAllowed("bozuk", "trendyol")).toBe(false);
    expect(productUrlAllowed("https://www.trendyol.com/x", "bilinmeyen")).toBe(false);
  });

  test("verifiedPrice gezinmeden önce kapıyı uygular", () => {
    const start = SERVER.length; // kullanılmıyor, okunabilirlik için
    void start;
    const scanner = readFileSync(join(ROOT, "src", "scanner.js"), "utf8");
    const body = scanner.slice(scanner.indexOf("async verifiedPrice(url)"));
    const kapi = body.indexOf("productUrlAllowed(url, this.marketplace)");
    const gezinme = body.indexOf("this.page.navigate(url");
    expect(kapi).toBeGreaterThan(0);
    expect(kapi).toBeLessThan(gezinme);
  });
});

describe("SSRF: iç ağ adresleri ürün olarak kaydedilmez", () => {
  test("isInternalHost özel aralıkları yakalar", () => {
    expect(isInternalHost("http://127.0.0.1/")).toBe(true);
    expect(isInternalHost("http://localhost/")).toBe(true);
    expect(isInternalHost("http://192.168.0.1/")).toBe(true);
    expect(isInternalHost("http://172.20.1.1/")).toBe(true);
    expect(isInternalHost("http://10.1.2.3/")).toBe(true);
    expect(isInternalHost("http://169.254.169.254/")).toBe(true);
    expect(isInternalHost("http://sunucu.local/")).toBe(true);
    expect(isInternalHost("http://[::1]/")).toBe(true);
    expect(isInternalHost("bozuk")).toBe(true);
  });

  test("normal genel adresler geçer", () => {
    expect(isInternalHost("https://www.trendyol.com/x")).toBe(false);
    expect(isInternalHost("https://www.amazon.com.tr/dp/B1")).toBe(false);
    expect(isInternalHost("http://8.8.8.8/")).toBe(false);
  });

  test("iç ağ adresli ürün listeye alınmaz", () => {
    const items = [
      { title: "Kötü ürün", url: "http://127.0.0.1:53245/", price: "1.000 TL" },
      { title: "İyi ürün", url: "https://www.trendyol.com/x-p-123", price: "1.000 TL" }
    ];
    const products = normalizeProducts(items, "trendyol");
    expect(products.length).toBe(1);
    expect(products[0].title).toBe("İyi ürün");
  });
});

describe("CSV formül enjeksiyonu", () => {
  test("formül başlangıçları etkisizleştirilir", () => {
    expect(deactivateCsv("=cmd|'/c calc'!A1")).toBe("'=cmd|'/c calc'!A1");
    expect(deactivateCsv("=HYPERLINK(\"http://x\",\"t\")")).toStartWith("'=");
    expect(deactivateCsv("+90 532")).toStartWith("'+");
    expect(deactivateCsv("-2+3")).toStartWith("'-");
    expect(deactivateCsv("@SUM(A1)")).toStartWith("'@");
    expect(deactivateCsv("\t=1")).toStartWith("'\t");
  });

  test("normal başlıklar dokunulmadan geçer", () => {
    expect(deactivateCsv("Samsung 980 PRO 1TB")).toBe("Samsung 980 PRO 1TB");
    expect(deactivateCsv("Fiyat: 1.299 TL")).toBe("Fiyat: 1.299 TL");
    expect(deactivateCsv("")).toBe("");
    expect(deactivateCsv(null)).toBe("");
  });

  test("dışa aktarma bu kapıdan geçer", () => {
    expect(SERVER).toContain("deactivateCsv(value)");
    expect(SERVER).not.toMatch(/escapeCsv = \(value\) => `"\$\{String\(value/);
  });
});

describe("Telegram: token ve HTML kaçışı", () => {
  test("hata metinleri token'dan arındırılır", () => {
    expect(NOTIFY).toContain("#redact(");
    // fetch hataları doğrudan lastError'a yazılmamalı.
    expect(NOTIFY).not.toContain('this.lastError = error?.name === "AbortError" ? "zaman aşımı" : String(');
  });

  test("HTML kaçışı tırnakları da kapatır (href kırılmasın)", () => {
    const start = NOTIFY.indexOf("#escapeHtml(value)");
    const body = NOTIFY.slice(start, start + 500);
    expect(body).toContain('replaceAll(\'"\', "&quot;")');
    expect(body).toContain("replaceAll(\"'\", \"&#39;\")");
  });

  test("bot token ve sohbet kimliği doğrulanır", () => {
    expect(SERVER).toContain("[A-Za-z0-9_-]{30,50}");
    expect(SERVER).toContain("Sohbet kimli");
  });
});

describe("Arayüz sertleştirme", () => {
  test("CSP gönderilir", () => {
    expect(SERVER).toContain("content-security-policy");
    expect(SERVER).toContain("connect-src 'self'");
    expect(SERVER).toContain("frame-ancestors 'none'");
  });

  test("token sabit zamanlı karşılaştırılır", () => {
    expect(tokenMatches("a".repeat(64), "a".repeat(64))).toBe(true);
    expect(tokenMatches("a".repeat(64), "b".repeat(64))).toBe(false);
    expect(tokenMatches("kisa", "a".repeat(64))).toBe(false);
    expect(tokenMatches("", "")).toBe(false);
  });

  test("arayüzde kaçışsız innerHTML yok", () => {
    // Ürün başlığı pazaryerinden geliyor; esc() kullanılmadan basılırsa XSS.
    expect(UI).toContain("esc=value=>String(value??'')");
    expect(UI).not.toContain("innerHTML=x.title");
    expect(UI).not.toContain("innerHTML=item.title");
  });
});
