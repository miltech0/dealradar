// v0.14.9 — açılış sırası kilidi.
//
// Kullanıcı belirtisi: "siyah pencere geldi, ~1 dakika hiçbir şey olmadı."
// Kök neden: ağır veritabanı bakımı `Bun.serve`den önce çalışıyordu; pencere
// 29 saniye sonra doğuyor, sonra arayüz veri gelene kadar karanlık kalıyordu.
// Bu test sıranın geri dönmesini engeller.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const server = readFileSync(join(root, "src", "server.js"), "utf8");
const ui = readFileSync(join(root, "src", "web", "ui.html"), "utf8");

// Yalnız `start()` gövdesine bak: metin arama tüm dosyada yanlış eşleşme verir.
function startBody() {
  const start = server.indexOf("async start()");
  assert.ok(start > 0, "async start() bulunamadı");
  const end = server.indexOf("prepareData()", start);
  assert.ok(end > start, "prepareData() çağrısı bulunamadı");
  return server.slice(start, end + 40);
}

test("açılış: sunucu ve pencere ağır bakımdan ÖNCE", () => {
  const body = startBody();
  const serve = body.indexOf("Bun.serve(");
  const edge = body.indexOf("this.launchEdgeFallback()");
  const prepare = body.indexOf("this.prepareData()");
  assert.ok(serve > 0 && edge > 0 && prepare > 0, "açılış adımları eksik");
  assert.ok(serve < prepare, "Bun.serve ağır bakımdan sonra çağrılıyor (siyah pencere geri döndü)");
  assert.ok(edge < prepare, "Edge penceresi ağır bakımdan sonra açılıyor (boş bekleme geri döndü)");
});

test("açılış: bakım hazırlığı hata verirse tarama yine planlanır", () => {
  const body = server.slice(server.indexOf("prepareData() {"));
  assert.ok(body.includes("try {") && body.includes("catch (error)"), "prepareData try/catch ile sarılı değil");
  assert.ok(body.indexOf("this.scheduleFirstScan()") > body.indexOf("catch (error)"), "tarama planı catch'ten sonra değil");
});

test("arayüz: açılış perdesi ilk karede var ve veri gelince kaldırılıyor", () => {
  assert.match(ui, /id="bootSplash"/, "bootSplash katmanı yok");
  assert.match(ui, /#bootSplash\{position:fixed/, "bootSplash stili yok");
  assert.match(ui, /function hideSplash\(\)/, "hideSplash() yok");
  assert.match(ui, /initialize\(\)\.then\(hideSplash\)/, "hideSplash initialize'e bağlı değil");
  // Perde saf HTML/CSS olmalı: script'e bağımlı olsaydı yine boş ekran görünürdü.
  const splashIdx = ui.indexOf('id="bootSplash"');
  const scriptIdx = ui.indexOf("<script");
  assert.ok(splashIdx < scriptIdx, "perde script'ten sonra tanımlı");
});
