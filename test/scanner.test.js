// Engel tespiti ve "devam et" geçiş sayfası testleri.
//
// amazon-robot-check.html ve amazon-continue-shopping.html SENTETİK: bu iki
// sayfa canlıda yakalanamadığı için metinleri scanner.js içindeki imzalardan
// kuruldu. Amaç gerçek sayfayı taklit etmek değil, tespit mantığını kilitlemek.
import { describe, expect, test } from "bun:test";

import { BLOCK_MARKERS, CONTINUE_INTERSTITIAL_EXPRESSION, detectBlock } from "../src/scanner.js";
import { evaluateExpression, loadPage, pageText, readFixture } from "./helpers/dom.js";

describe("engel tespiti", () => {
  test("robot kontrol sayfası engel sayılır", () => {
    const page = loadPage(readFixture("amazon-robot-check.html"), "https://www.amazon.com.tr/errors/validateCaptcha");
    const { title, body } = pageText(page);
    expect(detectBlock(title, body)).toBe(true);
  });

  test("her imza tek başına yakalanır", () => {
    // İmzalar Türkçe küçük harf içeriyor (ı, ş, ğ); büyük harfe çevirip geri
    // küçültmek "ı"yı "i" yapıp eşleşmeyi bozar, bu yüzden metin olduğu gibi
    // veriliyor — canlı sayfada da olduğu gibi geçiyor.
    for (const marker of BLOCK_MARKERS)
      expect(detectBlock("Başlık", `... ${marker} ...`)).toBe(true);
  });

  test("gerçek amazon arama sayfası engel SAYILMAZ", () => {
    const page = loadPage(readFixture("amazon-search.html"), "https://www.amazon.com.tr/s?k=bluetooth+kulaklik");
    const { title, body } = pageText(page);
    expect(detectBlock(title, body)).toBe(false);
  });

  test("gerçek amazon ürün sayfası engel SAYILMAZ", () => {
    const page = loadPage(readFixture("amazon-product.html"), "https://www.amazon.com.tr/dp/B0CDMB5ZQW");
    const { title, body } = pageText(page);
    expect(detectBlock(title, body)).toBe(false);
  });

  test("gerçek hepsiburada arama sayfası engel SAYILMAZ", () => {
    const page = loadPage(readFixture("hepsiburada-search.html"), "https://www.hepsiburada.com/ara?q=bluetooth+kulaklik");
    const { title, body } = pageText(page);
    expect(detectBlock(title, body)).toBe(false);
  });

  test("boş sayfa engel sayılmaz", () => {
    expect(detectBlock("", "")).toBe(false);
    expect(detectBlock(undefined, undefined)).toBe(false);
  });
});

describe("'devam et' geçiş sayfası", () => {
  test("düğme bulunup tıklanıyor", () => {
    const page = loadPage(readFixture("amazon-continue-shopping.html"), "https://www.amazon.com.tr/gp/bot");
    let clicked = false;
    // linkedom click() gerçek gezinme yapmaz; tıklamanın çağrıldığını
    // gözlemlemek için olay dinleyicisi ekliyoruz.
    for (const node of page.document.querySelectorAll("input[type=submit]"))
      node.addEventListener("click", () => { clicked = true; });
    const result = evaluateExpression(CONTINUE_INTERSTITIAL_EXPRESSION, page);
    expect(String(result).length).toBeGreaterThan(0);
    expect(clicked).toBe(true);
  });

  test("geçiş sayfası olmayan normal sayfada boş döner", () => {
    const page = loadPage(readFixture("amazon-product.html"), "https://www.amazon.com.tr/dp/B0CDMB5ZQW");
    expect(evaluateExpression(CONTINUE_INTERSTITIAL_EXPRESSION, page)).toBe("");
  });

  test("düğme yoksa boş döner (tıklama uydurmaz)", () => {
    const html = `<!doctype html><html><head><title>Amazon</title></head><body>
      <p>Alışverişe devam etmek için buraya tıklayın</p><p>Düğme yok.</p></body></html>`;
    const page = loadPage(html, "https://www.amazon.com.tr/gp/bot");
    expect(evaluateExpression(CONTINUE_INTERSTITIAL_EXPRESSION, page)).toBe("");
  });
});
