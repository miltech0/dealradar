// Tarayıcı kaynak bayrakları (v0.14.3).
//
// Kullanıcı şikâyeti: tarama sırasında 40-52 Edge süreci / RAM %67.
// Kök neden sızıntı değil, kazıyıcı için gereğinden ağır tarayıcı: Edge
// varsayılan olarak sekme başına renderer, güncelleyici, eşitleme, phishing
// servisi ve eklenti süreçleri açar. Bunlar bir kazıyıcıda tamamen gereksiz.
//
// Bu test bayrakların sessizce kaybolmasını engeller: biri silinirse RAM
// kazancı da sessizce geri gider, kimse fark etmez.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = readFileSync(join(import.meta.dir, "..", "src", "scanner.js"), "utf8");

// startAttempt içindeki spawn argüman bloğunu çıkar.
function launchArgs() {
  const start = SOURCE.indexOf("this.child = spawn(edgeExecutablePath(), [");
  if (start < 0) throw new Error("spawn çağrısı bulunamadı");
  const end = SOURCE.indexOf("], { windowsHide: true", start);
  if (end < 0) throw new Error("spawn argüman bloğu kapanmadı");
  return SOURCE.slice(start, end);
}

// Yorumları ayıkla: bir bayrağın yalnızca yorumda geçmesi "argüman var" demek
// değildir. Bu ayrım olmadan güvenlik testi yanlış yeşil yanıyordu.
const ARGS = launchArgs()
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith("//"))
  .join("\n");

describe("Edge kazıyıcı bayrakları", () => {
  test("tek renderer süreciyle sınırlanır", () => {
    expect(ARGS).toContain("--renderer-process-limit=1");
  });

  test("site başına süreç ayrımı kapatılır", () => {
    expect(ARGS).toContain("--process-per-site");
  });

  test("arka plan güncelleyici ve eşitleme kapalı", () => {
    expect(ARGS).toContain("--disable-component-update");
    expect(ARGS).toContain("--disable-sync");
    expect(ARGS).toContain("--disable-background-networking");
  });

  test("renderer JS belleği sınırlı", () => {
    expect(ARGS).toContain("--max-old-space-size=384");
  });

  test("Edge'e özgü gereksiz servisler kapatılır", () => {
    expect(ARGS).toContain("EdgeStartupBoost");
    expect(ARGS).toContain("EdgeShoppingAssistant");
    expect(ARGS).toContain("msImplicitSignin");
  });

  test("tarama için zorunlu bayraklar duruyor", () => {
    // Bunlar kaybolursa tarama ya açılmaz ya da bot korumasına takılır.
    expect(ARGS).toContain("--remote-debugging-port=0");
    expect(ARGS).toContain("--user-data-dir=");
    expect(ARGS).toContain("--disable-blink-features=AutomationControlled");
    expect(ARGS).toContain("--lang=tr-TR");
  });

  test("CDP Origin kapısı AÇILMAZ (v0.14.5 güvenlik)", () => {
    // --remote-allow-origins=* herhangi bir web sayfasının yerel DevTools
    // soketine bağlanmasına izin verir: sayfa sekmeyi okur/yönlendirir.
    // Ölçüldü: bayrakla "Origin: https://evil.example" bağlanıyor, bayraksız
    // reddediliyor; kendi istemcimiz Origin göndermediği için etkilenmiyor.
    expect(ARGS).not.toContain("remote-allow-origins");
    expect(SOURCE).toContain("--remote-allow-origins=*\" BURADAN KALDIRILDI");
  });

  test("profil adı mağazaya göre ayrı kalır (oturum çakışmasın)", () => {
    expect(SOURCE).toContain("edge-scanner-${this.marketplace}");
  });
});
