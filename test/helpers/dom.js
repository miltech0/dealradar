// Test yardımcıları: kaydedilmiş HTML parçalarını sahte DOM'a yükleyip
// üretimde tarayıcıda çalışan ifadeleri (extractionExpression, ...) burada
// çalıştırır. İnternet gerekmez, tarayıcı açılmaz.
import { readFileSync } from "fs";
import { join } from "path";
import { parseHTML } from "linkedom";

export const fixturePath = (name) => join(import.meta.dir, "..", "fixtures", name);
export const readFixture = (name) => readFileSync(fixturePath(name), "utf8");
export const readJsonFixture = (name) => JSON.parse(readFixture(name));

/**
 * HTML'i yükler ve `location` global'ini kurar; ifadelerin ihtiyaç duyduğu
 * tarayıcı ortamını taklit eder. Dönen: { document, location }.
 */
export function loadPage(html, href = "https://www.amazon.com.tr/s?k=test&page=1") {
  const { document, window } = parseHTML(html);
  const location = { href, origin: new URL(href).origin, hostname: new URL(href).hostname, pathname: new URL(href).pathname, search: new URL(href).search };
  return { document, window, location };
}

/** Tarayıcı ifadesini (JSON.stringify(...) döndüren) sahte DOM'da çalıştırır. */
export function evaluateExpression(expression, page) {
  const fn = new Function("document", "location", "window", `return ${expression};`);
  return fn(page.document, page.location, page.window);
}

/** İfade JSON döndürüyorsa ayrıştırılmış hâlini verir. */
export function evaluateJsonExpression(expression, page) {
  const raw = evaluateExpression(expression, page);
  return typeof raw === "string" ? JSON.parse(raw) : raw;
}

/** Sayfadaki düz metin (engel tespiti için; tarayıcıda innerText'e denk). */
export function pageText(page) {
  const title = page.document.title || "";
  const body = page.document.body?.textContent || "";
  return { title, body };
}
