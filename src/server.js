// DealRadar — yerel HTTP sunucusu ve API (127.0.0.1, rastgele port).

import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { spawn, spawnSync } from "child_process";
import { randomBytes, timingSafeEqual } from "crypto";

import { MARKETPLACES } from "./marketplaces.js";
import { DEFAULT_SETTINGS, SettingsStore, marketplaceBatches, validateSettings } from "./settings.js";
import { DealDatabase } from "./database.js";
import { EdgeFetcher, EdgeLaunchError, SourceBlocked, cleanupScannerProfiles, edgeExecutablePath, parseDevToolsActivePort, terminateEdgeProcesses, terminateScannerProcesses, terminateUiProcesses } from "./scanner.js";
import { TelegramNotifier, allowsRepeatNotification } from "./notify.js";
import { groupProducts } from "./matching.js";

// Bun, type:"text" importlarini derleme aninda EXE'ye gömer.
// Boylece tek dosya calisirken harici dosya aramaz.
import HTML_UI from "./web/ui.html" with { type: "text" };
import LOGO_SVG from "./web/logo.svg" with { type: "text" };
export { HTML_UI, LOGO_SVG };



var sleep3 = (ms) => new Promise((resolve3) => setTimeout(resolve3, ms));

/** Takip edilen teklif, grubun en ucuzu mu? (o zaman uyarı gereksiz) */
function offerIsCheapest(group, offer) {
  const cheapest = group.offers.reduce((best, item) => (item.price < best.price ? item : best), group.offers[0]);
  return cheapest.marketplace === offer.marketplace && cheapest.externalId === offer.externalId;
}

/**
 * Kilitlenme koruması: bir söz verilen süre içinde bitmezse reddeder.
 * Tarama motoru ara sıra sayfada kilitlenip turu saatlerce askıda
 * bırakabildiği için her kategori ve mağaza bu sınırla sarılır.
 */
export function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} ${Math.round(ms / 60000)} dakikada bitmedi (kilitlenme koruması).`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function appDataDir() {
  return join(process.env.LOCALAPPDATA || join(process.env.USERPROFILE || ".", "AppData", "Local"), "DealRadar");
}
export const dataDir = appDataDir();
mkdirSync(dataDir, { recursive: true });
var logPath = join(dataDir, "dealradar.log");
export function log(message) {
  try {
    // Aynı mesajın 2 saniye içinde tekrarı (ör. iki yerden çağrılan seçici
    // raporu) log'u şişirmesin.
    const now = Date.now();
    if (message === lastLoggedMessage && now - lastLoggedAt < 2000)
      return;
    lastLoggedMessage = message;
    lastLoggedAt = now;
    appendFileSync(logPath, `${new Date().toISOString()} ${message}
`, "utf8");
  } catch {}
}
let lastLoggedMessage = "";
let lastLoggedAt = 0;
// Yerel API başlıkları. Joker CORS bilinçli olarak yoktur: tarayıcıdaki
// başka bir sayfa bu API'yi okuyamasın diye access-control-allow-origin
// hiç gönderilmez. Kimlik doğrulama oturum token'ı ile yapılır.
export const API_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer"
};
/**
 * CSV/Excel formül enjeksiyonunu etkisizleştirir.
 *
 * `"=HYPERLINK(...)"` gibi bir hücre, çift tırnak içine alınmış olsa da
 * Excel/Sheets tarafından formül olarak çalıştırılır (tırnak yalnız alan
 * sınırıdır, içerik koruması değildir). Baştaki = + - @ TAB CR karakterleri
 * tek tırnakla metne çevrilir; Excel bunu düz metin sayar.
 */
export function deactivateCsv(value) {
  const text = String(value ?? "");
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

// Arayüz HTML'ine gömülen token yer tutucusu.
export const TOKEN_PLACEHOLDER = "%%DEALRADAR_TOKEN%%";
function json(value, status = 200) {
  return Response.json(value, { status, headers: API_HEADERS });
}
/** Sabit zamanlı token karşılaştırması (zamanlama sızıntısını kapatır). */
export function tokenMatches(provided, expected) {
  const a = Buffer.from(String(provided || ""), "utf8");
  const b = Buffer.from(String(expected || ""), "utf8");
  if (!a.length || !b.length || a.length !== b.length)
    return false;
  return timingSafeEqual(a, b);
}
function timeText(date) {
  return new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
}
export function acquireSingleInstance() {
  const lockPath = join(dataDir, "dealradar.pid");
  if (existsSync(lockPath)) {
    const oldPid = Number(readFileSync(lockPath, "utf8"));
    if (Number.isInteger(oldPid) && oldPid > 0) {
      try {
        process.kill(oldPid, 0);
        return false;
      } catch {}
    }
  }
  writeFileSync(lockPath, String(process.pid), "utf8");
  process.on("exit", () => {
    try {
      unlinkSync(lockPath);
    } catch {}
  });
  return true;
}
export function showAlreadyRunning() {
  spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Windows.Forms;[Windows.Forms.MessageBox]::Show('DealRadar zaten \xE7al\u0131\u015F\u0131yor.','DealRadar')"], { windowsHide: false, stdio: "ignore" });
}

/**
 * Hata gerçekten ağ kaynaklı mı? Bu hatalar mağaza karantinası açmaz.
 * Chrome net hata kodları, DNS/soket hataları ve zaman aşımı mesajları.
 */
export function isNetworkFailure(error) {
  if (error instanceof SourceBlocked || error instanceof EdgeLaunchError)
    return false;
  // DİKKAT: toLocaleLowerCase("tr-TR") ASCII "I" harfini noktasız "ı" yapar ve
  // "net::ERR_INTERNET_DISCONNECTED" gibi Chrome hata kodları eşleşmez.
  // Bu yüzden burada yerel ayarsız toLowerCase() kullanılır.
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return [
    "net::err_internet_disconnected",
    "net::err_name_not_resolved",
    "net::err_name_resolution_failed",
    "net::err_connection_reset",
    "net::err_connection_closed",
    "net::err_connection_timed_out",
    "net::err_connection_refused",
    "net::err_network_changed",
    "net::err_network_access_denied",
    "net::err_timed_out",
    "net::err_address_unreachable",
    "net::err_proxy_connection_failed",
    "err_empty_response",
    "zaman a\u015f\u0131m\u0131na u\u011frad\u0131",
    "fetch failed",
    "econnreset",
    "econnrefused",
    "etimedout",
    "enotfound",
    "network error"
  ].some((marker) => message.includes(marker));
}

export class App {
  store = new SettingsStore(dataDir);
  db = new DealDatabase(dataDir);
  // Kategori kolonu sonradan eklendi; mevcut ürünler ilk açılışta bir kez
  // sınıflandırılır (app_meta damgası sayesinde sonraki açılışlarda atlanır).
  categoriesBackfilled = (() => { const n = this.db.backfillCategories(); if (n) log(`${n} urun kategorilere ayrildi.`); return n; })();
  settings;
  state = {
    status: "Haz\u0131rlan\u0131yor...",
    activity: [],
    scanning: false,
    paused: false,
    nextRun: null,
    products: 0,
    observations: 0,
    deals: 0,
    progressPercent: 0,
    cycleProducts: 0,
    cycleDeals: 0,
    cycleSitesCompleted: 0,
    cycleSitesTotal: 0,
    cycleCategoriesCompleted: 0,
    cycleCategoriesTotal: 0,
    hotCompleted: 0,
    hotTotal: 0,
    catalogCategories: 0,
    watchlistCount: 0,
    watchTargetsMet: 0
  };
  timer = null;
  // Mağaza başına tarama bağlamı: { name, fetcher, drift }. Paralel taramada
  // her mağaza KENDİ Edge motorunu kullanır; tek bir paylaşılan `fetcher`
  // kullanılsaydı iki mağaza aynı tarayıcıyı ezip birbirinin sayfasını
  // kapatırdı ve turlar birbirini bozardı.
  contexts = new Map();
  ui = null;
  server = null;
  heartbeatTimer = null;
  uiConnected = false;
  uiLaunchAt = 0;
  fallbackOpened = false;
  stopping = false;
  scanQueued = false;
  // Her açılışta rastgele oturum token'ı. Arayüz HTML'ine gömülür ve her
  // API isteğinde x-dealradar-token başlığıyla geri gönderilir.
  token = randomBytes(32).toString("hex");
  notifier = null;
  cycleSeenProducts = new Set;
  sessionStartedAt = new Date().toISOString();

  /**
   * İsteğin gerçekten bu uygulamanın kendi penceresinden geldiğini doğrular.
   * - Host başlığı 127.0.0.1:<port> veya localhost:<port> olmalı (DNS rebinding)
   * - Origin başlığı varsa aynı kaynak olmalı
   * - Sec-Fetch-Site varsa same-origin veya none olmalı
   */
  sameOrigin(request) {
    const port = this.server?.port;
    const hosts = port ? [`127.0.0.1:${port}`, `localhost:${port}`] : [];
    const host = String(request.headers.get("host") || "").toLowerCase();
    if (hosts.length && !hosts.includes(host))
      return false;
    const site = String(request.headers.get("sec-fetch-site") || "").toLowerCase();
    if (site && site !== "same-origin" && site !== "none")
      return false;
    const origin = request.headers.get("origin");
    if (origin) {
      const allowed = hosts.map((item) => `http://${item}`);
      if (!allowed.includes(String(origin).toLowerCase()))
        return false;
    }
    return true;
  }
  authorized(request) {
    const header = request.headers.get("x-dealradar-token") || "";
    if (tokenMatches(header, this.token))
      return true;
    const cookie = String(request.headers.get("cookie") || "");
    const match = cookie.match(/(?:^|;\s*)dealradar_session=([^;]+)/);
    return Boolean(match && tokenMatches(decodeURIComponent(match[1]), this.token));
  }
  /** Hedef fiyata ulaşan izleme kayıtları için Telegram bildirimi gönderir. */
  notifyWatchTargets() {
    if (!this.notifier?.ready)
      return 0;
    let sent = 0;
    let pending = [];
    try {
      pending = this.db.pendingWatchAlerts(12);
    } catch (error) {
      log(`İzleme bildirimi sorgusu başarısız: ${error?.message || error}`);
      return 0;
    }
    for (const item of pending) {
      try {
        if (!this.notifier.notifyWatch(item))
          continue;
        this.db.markWatchAlert(item.marketplace, item.externalId, item.currentPrice);
        this.setStatus(`Hedef fiyat bildirimi gönderildi: ${item.title.slice(0, 60)} (${item.currentPrice.toFixed(2)} TL).`);
        sent++;
      } catch (error) {
        log(`İzleme bildirimi atlandı: ${error?.message || error}`);
      }
    }
    return sent;
  }

  async start() {
    this.settings = await this.store.load();
    this.notifier = new TelegramNotifier(dataDir);
    await this.store.save(this.settings);
    terminateScannerProcesses(dataDir);
    terminateUiProcesses(dataDir);
    cleanupScannerProfiles(dataDir);
    this.state.catalogCategories = Object.values(MARKETPLACES).reduce((total, item) => total + item.seeds.length, 0);
    for (const oldUi of ["ui-0.2.0.ps1", "ui-0.3.0.ps1"]) {
      try {
        unlinkSync(join(dataDir, oldUi));
      } catch {}
    }
    // v0.14.9 — ÖNCE sunucu, SONRA ağır bakım.
    //
    // Eskiden sıra tersti: veritabanı bakımı (çift kayıt birleştirme, fiyat
    // temizliği, istatistik) bitmeden `Bun.serve` çağrılmıyordu. 66 bin üründe
    // bu 25-30 saniye sürüyor ve o süre boyunca ekranda HİÇBİR ŞEY olmuyordu;
    // ardından pencere açılıp veri gelene kadar karanlık kalıyordu. Kullanıcı
    // bunu "siyah pencere, bir dakika hiçbir şey olmadı" diye görüyordu.
    // Artık pencere ~2 saniyede açılıyor, arayüz açılış perdesini gösteriyor,
    // bakım arka planda bitiyor ve tarama ondan sonra başlıyor.
    this.server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => this.handle(request) });
    this.uiLaunchAt = Date.now();
    // v0.14.5 — açılış: yalnız Edge arayüzü.
    //
    // Eskiden her açılışta önce gömülü Neutralino (yerel kabuk) penceresi
    // deneniyordu: beyaz, boş bir pencere açılıyor, arayüz hiç bağlanmıyor,
    // 12 saniye sonra öldürülüp Edge arayüzü açılıyordu. v0.14.4'te bu yol
    // varsayılan olarak kapatıldı; v0.14.5'te tamamen söküldü (ölü kod +
    // exe'ye gömülen 1,8 MB ikili dosya). Artık tek açılış yolu var.
    this.launchEdgeFallback();
    this.heartbeatTimer = setInterval(() => {
      const elapsed = Date.now() - this.uiLaunchAt;
      // Pencere hiç açılmadıysa bir kez daha dene (Edge süreci erken öldüyse).
      if (!this.uiConnected && !this.fallbackOpened && elapsed > 6000) {
        log("Aray\xFCz penceresi a\xE7\u0131lmad\u0131; yeniden deneniyor.");
        this.launchEdgeFallback();
        return;
      }
      if (!this.uiConnected && elapsed > 30000) {
        log("Aray\xFCz 30 saniye i\xE7inde ba\u011Flant\u0131 kuramad\u0131.");
        spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Windows.Forms;[Windows.Forms.MessageBox]::Show('DealRadar aray\xFCz\xFC a\xE7\u0131lamad\u0131. dealradar.log dosyas\u0131n\u0131 kontrol edin.','DealRadar')"], { windowsHide: false, stdio: "ignore" });
        this.stop();
      }
    }, 3000);
    this.setStatus("Program a\xE7\u0131ld\u0131; veriler haz\u0131rlan\u0131yor.");
    // Ağır bakım: pencere çizildikten sonra, arayüzü kilitlemesin diye kısa
    // gecikmeyle. Bitince ilk tarama planlanır.
    setTimeout(() => this.prepareData(), 200);
  }
  /**
   * Açılış bakımı + ilk tarama planı.
   *
   * Ayrı metot: `start()` içinde senkron çalıştırılsaydı pencere geç açılırdı
   * (v0.14.9 öncesi davranış). Arayüz bu sırada açılış perdesini gösterir.
   */
  prepareData() {
    try {
      this.db.resetSourceHealthOnce("full-cycle-v1");
      this.db.resetSourceHealthOnce("browser-profile-v0100");
      this.db.resetCrawlRotationOnce("catalog-v071");
      const sanitized = this.db.sanitizePriceDataOnce("price-sanity-v080");
      if (sanitized.observations || sanitized.deals) {
        this.setStatus(`Hatal\u0131 fiyat verileri temizlendi: ${sanitized.observations} \xF6l\xE7\xFCm, ${sanitized.deals} yanl\u0131\u015F indirim.`);
      }
      const inflated = this.db.sanitizeInflatedReferencesOnce("declared-reference-v0113", this.settings);
      if (inflated.removed || inflated.capped) {
        this.setStatus(`\u015Ei\u015Firilmi\u015F liste fiyat\u0131 temizli\u011Fi: ${inflated.capped} referans d\xFCzeltildi, ${inflated.removed} uydurma indirim silindi.`);
        log(`\u015Ei\u015Firilmi\u015F liste fiyat\u0131 temizli\u011Fi: ${inflated.capped} d\xFCzeltme, ${inflated.removed} silme.`);
      }
      // Aynı ürünün iki kimlikle kaydedildiği eski satırları birleştir: bu
      // çiftler hem ürün sayısını hem bildirimleri ikiye katlıyordu.
      const deduped = this.db.dedupeProductsByUrl("dedupe-url-v0141");
      if (deduped.merged) {
        this.setStatus(`Çift kayıt temizliği: ${deduped.merged} ürün tekilleştirildi (${deduped.removed} fazla satır silindi).`);
        log(`Çift kayıt temizliği: ${deduped.merged} ürün birleşti, ${deduped.removed} satır silindi.`);
      }
      this.refreshStats();
      // Açılışta bir kez bakım: tarama duraklatılmış olsa bile veri şişmesin.
      // 6 saatlik damga yüzünden çoğu açılışta anında döner.
      this.runMaintenance();
    } catch (error) {
      log(`Açılış bakımı hata verdi: ${error?.message || error}`);
    }
    this.setStatus("Program a\xE7\u0131ld\u0131; ilk tarama haz\u0131rlan\u0131yor.");
    this.scheduleFirstScan();
  }
  /**
   * İlk turu arayüz bağlandıktan sonra başlatır (en fazla 9 sn bekler).
   *
   * v0.14.4: eskiden tur açılıştan 1,5 sn sonra başlıyordu — tam da pencere
   * çizilirken. 4 mağazanın Edge motorları CPU/disk kapasitesini doldurduğu için
   * arayüz geç açılıyordu. Artık pencere kendini çizip /heartbeat gönderdikten
   * sonra tarama başlar; arayüz gelmezse 9 sn sonra yine de başlar (tarama
   * arayüzden bağımsız çalışmalı).
   */
  scheduleFirstScan() {
    const startedAt = Date.now();
    const tick = () => {
      if (this.stopping)
        return;
      if (this.uiConnected || Date.now() - startedAt > 9000) {
        void this.runNext();
        return;
      }
      this.timer = setTimeout(tick, 300);
    };
    this.timer = setTimeout(tick, 400);
  }
  launchEdgeFallback() {
    if (this.fallbackOpened)
      return;
    this.fallbackOpened = true;
    this.uiLaunchAt = Date.now();
    const profile = join(dataDir, "edge-ui");
    mkdirSync(profile, { recursive: true });
    this.ui = spawn(edgeExecutablePath(), [
      `--app=http://127.0.0.1:${this.server.port}/`,
      `--user-data-dir=${profile}`,
      "--disable-background-mode",
      "--disable-extensions",
      "--no-first-run",
      "--no-default-browser-check",
      // v0.14.4 — pencere açılışı hızlı olsun: arka plan güncelleyici/eşitleme
      // ve Edge'e özgü başlangıç servisleri kapatılır, pencere süreci tek
      // renderer ile sınırlanır. Görsel kalite etkilenmez.
      "--disable-component-update",
      "--disable-sync",
      "--disable-default-apps",
      "--no-service-autorun",
      "--password-store=basic",
      "--process-per-site",
      "--disable-features=EdgeStartupBoost,msEdgeIdentityExperience,msImplicitSignin,EdgeCollections"
    ], { windowsHide: false, stdio: "ignore" });
    this.ui.on("error", (error) => {
      log(`G\xFCvenli aray\xFCz ba\u015Flat\u0131lamad\u0131: ${error.message}`);
      this.stop();
    });
    this.ui.on("exit", () => {
      this.ui = null;
      if (this.uiConnected && !this.stopping)
        this.stop();
    });
  }
  setStatus(message) {
    this.state.status = message;
    const stamp = new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date);
    this.state.activity = [`${stamp}  ${message}`, ...this.state.activity.filter((item) => !item.endsWith(message))].slice(0, 200);
    log(message);
  }
  refreshStats() {
    Object.assign(this.state, this.db.stats());
  }
  async body(request) {
    try {
      return await request.json();
    } catch {
      return {};
    }
  }
  async handle(request) {
    const url = new URL(request.url);
    try {
      // 1. Kapı: istek gerçekten bu pencereden mi geliyor?
      if (!this.sameOrigin(request))
        return json({ error: "Bu kaynaktan erişim kapalı." }, 403);
      if (request.method === "OPTIONS") {
        // Joker CORS yok: tarayıcı çapraz kaynak istekleri burada biter.
        return new Response(null, { status: 405, headers: API_HEADERS });
      }
      // 2. Arayüz ve statik varlıklar token gerektirmez; token'ı kendileri taşır.
      if (request.method === "GET" && url.pathname === "/") {
        const html = HTML_UI.replaceAll(TOKEN_PLACEHOLDER, this.token);
        return new Response(html, {
          headers: {
            ...API_HEADERS,
            "content-type": "text/html; charset=utf-8",
            "set-cookie": `dealradar_session=${this.token}; HttpOnly; SameSite=Strict; Path=/`,
            "x-frame-options": "DENY",
            // Sayfa kendi token'ını taşıdığı için CSP ikinci savunma hattı:
            // bir enjeksiyon olsa bile dışarı veri gönderemez (connect-src self),
            // çerçeveye alınamaz, form gönderemez. Satır içi script/stil
            // kullanıldığı için 'unsafe-inline' gerekli.
            "content-security-policy":
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
              + "img-src 'self' data: https:; connect-src 'self'; base-uri 'none'; "
              + "form-action 'none'; frame-ancestors 'none'"
          }
        });
      }
      if (request.method === "GET" && url.pathname === "/favicon.svg") {
        return new Response(LOGO_SVG, { headers: { ...API_HEADERS, "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
      }
      if (request.method === "GET" && url.pathname === "/manifest.webmanifest") {
        return json({
          name: "DealRadar",
          short_name: "DealRadar",
          start_url: "/",
          display: "standalone",
          background_color: "#07111f",
          theme_color: "#172554",
          icons: [{ src: "/favicon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }]
        });
      }
      // 3. Kapı: bundan sonraki tüm API uçları oturum token'ı ister.
      if (!this.authorized(request))
        return json({ error: "Yetkisiz istek; arayüzü DealRadar penceresinden açın." }, 401);
      if (request.method === "GET" && url.pathname === "/config")
        return json(this.settings);
      if (request.method === "GET" && url.pathname === "/notify/status")
        return json(this.notifier ? this.notifier.status() : { configured: false });
      if (request.method === "POST" && url.pathname === "/notify/test") {
        const result = await this.notifier.test();
        return json(result, result.ok ? 200 : 502);
      }
      if (request.method === "POST" && url.pathname === "/notify/config") {
        const body = await request.json().catch(() => ({}));
        const patch = {};
        if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
        // Girdi sınırları: token biçimi ve uzunluğu doğrulanır. Telegram bot
        // token'ı "<botid>:<35 karakter>" biçimindedir; sınırsız metin kabul
        // etmek config dosyasını şişirmeye ve adres enjeksiyonuna açıktı.
        if (typeof body.botToken === "string" && body.botToken.trim()) {
          const token = body.botToken.trim();
          if (!/^\d{6,}:[A-Za-z0-9_-]{30,50}$/.test(token))
            return json({ error: "Telegram bot token bi\u00E7imi ge\u00E7ersiz." }, 400);
          patch.botToken = token;
        }
        if (typeof body.chatId === "string" && body.chatId.trim()) {
          const chatId = body.chatId.trim();
          if (!/^-?\d{3,20}$/.test(chatId))
            return json({ error: "Sohbet kimli\u011Fi say\u0131 olmal\u0131." }, 400);
          patch.chatId = chatId;
        }
        if (body.minDropPercent != null) patch.minDropPercent = Math.max(0, Math.min(90, Number(body.minDropPercent)));
        if (Array.isArray(body.quietHours)) patch.quietHours = body.quietHours;
        const status = this.notifier.save(patch);
        log(`Telegram ayarlari guncellendi: enabled=${status.enabled} configured=${status.configured}`);
        return json(status);
      }
      if (request.method === "GET" && url.pathname === "/status") {
        this.refreshStats();
        return json(this.state);
      }
      if (request.method === "GET" && url.pathname === "/deals")
        return json({ items: this.db.listDeals() });
      if (request.method === "GET" && url.pathname === "/products/recent") {
        // Kategori filtresi: ?category=ekran-karti
        // all=1 → yalnızca bu oturumun değil, tüm veritabanının ürünleri.
        const category = url.searchParams.get("category");
        const since = url.searchParams.get("all") === "1" ? undefined : this.sessionStartedAt;
        return json({
          items: this.db.listRecentProducts(300, since, category),
          categories: this.db.categoryCounts()
        });
      }
      if (request.method === "GET" && url.pathname === "/categories")
        return json({ items: this.db.categoryCounts() });
      if (request.method === "GET" && url.pathname === "/compare") {
        const minimum = Number(url.searchParams.get("min") ?? this.settings.compareMinSavingsPercent ?? 8);
        const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit") || 200)));
        return json({
          items: this.db.listProductGroups(Number.isFinite(minimum) ? minimum : 0, limit),
          stats: this.db.compareStats()
        });
      }
      if (request.method === "POST" && url.pathname === "/compare/refresh") {
        if (this.state.scanning)
          return json({ error: "Tarama sürerken eşleştirme yenilenemez." }, 409);
        const result = await this.refreshMatches();
        return result ? json({ ok: true, ...result, stats: this.db.compareStats() }) : json({ error: "Eşleştirme kapalı veya başarısız." }, 400);
      }
      if (request.method === "GET" && url.pathname === "/health") {
        return json({ items: this.db.healthReport(Number(this.settings.healthAlertHours || 26)) });
      }
      if (request.method === "GET" && url.pathname === "/dashboard") {
        const watchlist = this.db.listWatchlist();
        const marketplaces = this.db.listMarketplaceStatus();
        return json({
          marketplaces,
          health: this.db.healthReport(Number(this.settings.healthAlertHours || 26)),
          drift: marketplaces.map((item) => this.db.marketplaceDrift(item.marketplace)).filter(Boolean),
          watchlistCount: watchlist.length,
          watchTargetsMet: watchlist.filter((item) => item.targetMet).length,
          topDeals: this.db.listDeals(5)
        });
      }
      if (request.method === "GET" && url.pathname === "/product/history") {
        const marketplace = url.searchParams.get("marketplace");
        const externalId = url.searchParams.get("externalId") || "";
        if (!["trendyol", "hepsiburada", "n11", "amazon"].includes(marketplace) || !externalId)
          return json({ error: "Ge\xE7ersiz \xFCr\xFCn kimli\u011Fi." }, 400);
        const item = this.db.productHistory(marketplace, externalId);
        if (!item)
          return json({ error: "Bu \xFCr\xFCn i\xE7in fiyat ge\xE7mi\u015Fi bulunamad\u0131." }, 404);
        // Ayni urun baska magazada daha ucuzsa gecmis ekraninda da gosterilir.
        return json({ ...item, group: this.db.productGroupFor(marketplace, externalId) });
      }
      if (request.method === "GET" && url.pathname === "/watchlist")
        return json({ items: this.db.listWatchlist() });
      if (request.method === "POST" && url.pathname === "/watchlist") {
        const body = await this.body(request);
        const marketplace = body.marketplace;
        if (!["trendyol", "hepsiburada", "n11", "amazon"].includes(marketplace) || !String(body.externalId || ""))
          return json({ error: "Ge\xE7ersiz \xFCr\xFCn kimli\u011Fi." }, 400);
        const item = this.db.addWatch(marketplace, String(body.externalId), body.targetPrice == null ? null : Number(body.targetPrice));
        // Hedef fiyat şu an zaten sağlanıyorsa bildirim hemen gitsin.
        this.notifyWatchTargets();
        return json({ item });
      }
      if (request.method === "DELETE" && url.pathname === "/watchlist") {
        const body = await this.body(request);
        const marketplace = body.marketplace;
        if (!["trendyol", "hepsiburada", "n11", "amazon"].includes(marketplace) || !String(body.externalId || ""))
          return json({ error: "Ge\xE7ersiz \xFCr\xFCn kimli\u011Fi." }, 400);
        this.db.removeWatch(marketplace, String(body.externalId));
        return json({ ok: true });
      }
      if (request.method === "POST" && url.pathname === "/maintenance") {
        // Elle bakım: arayüzden/curl'den tetiklenebilir. Tarama sürerken
        // VACUUM veritabanını kilitler; bu yüzden tarama sırasında reddedilir.
        if (this.state.scanning)
          return json({ error: "Tarama s\u00FCrerken bak\u0131m \u00E7al\u0131\u015Ft\u0131r\u0131lamaz." }, 409);
        const body = await request.json().catch(() => ({}));
        const result = this.runMaintenance({ force: true, vacuum: Boolean(body.vacuum) });
        return json(result ?? { error: "Bak\u0131m \u00E7al\u0131\u015Ft\u0131r\u0131lamad\u0131." });
      }
      if (request.method === "GET" && url.pathname === "/export/deals.csv") {
        // Excel formül enjeksiyonu (CSV injection): tırnak içine almak korumaz.
        // Ürün başlığı "=HYPERLINK(...)" veya "=cmd|'/c calc'!A1" ile başlarsa
        // Excel/Sheets hücreyi formül olarak çalıştırır. Baştaki = + - @ TAB CR
        // karakterleri tek tırnakla etkisizleştirilir (Excel metin sayar).
        const escapeCsv = (value) => `"${deactivateCsv(value).replaceAll('"', '""')}"`;
        const lines = [["Tarih", "Ma\u011Faza", "\xDCr\xFCn", "\xD6nceki fiyat", "Yeni fiyat", "\u0130ndirim (%)", "G\xFCven", "URL"].map(escapeCsv).join(";")];
        for (const item of this.db.listDeals(5000)) {
          lines.push([item.foundAt, item.marketplace, item.title, item.referencePrice, item.currentPrice, item.dropPercent, item.confidenceScore, item.url].map(escapeCsv).join(";"));
        }
        return new Response(`\uFEFF${lines.join(`\r
`)}`, {
          headers: {
            ...API_HEADERS,
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="DealRadar-indirimler-${new Date().toISOString().slice(0, 10)}.csv"`
          }
        });
      }
      if (request.method === "POST" && url.pathname === "/heartbeat") {
        this.uiConnected = true;
        return json({ ok: true });
      }
      if (request.method === "POST" && url.pathname === "/shutdown") {
        setTimeout(() => void this.stop(), 100);
        return json({ ok: true });
      }
      if (request.method === "POST" && url.pathname === "/config") {
        this.settings = validateSettings(await this.body(request));
        await this.store.save(this.settings);
        this.setStatus("Ayarlar kaydedildi.");
        return json({ ok: true });
      }
      if (request.method === "POST" && url.pathname === "/scan") {
        this.state.paused = false;
        if (this.state.scanning) {
          this.scanQueued = true;
          this.setStatus("Mevcut tam tur s\xFCr\xFCyor; bitince yeni bir tam tur daha ba\u015Flat\u0131lacak.");
          return json({ ok: true, queued: true });
        }
        this.setStatus("T\xFCm ma\u011Fazalar i\xE7in elle tam tarama istendi; haz\u0131rlan\u0131yor.");
        if (this.timer)
          clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.runNext(), 0);
        return json({ ok: true, queued: false });
      }
      if (request.method === "POST" && url.pathname === "/pause") {
        this.state.paused = !this.state.paused;
        this.setStatus(this.state.paused ? "Yeni taramalar duraklat\u0131ld\u0131; devam eden sayfa g\u00fcvenle tamamlanacak." : "Tarama devam ediyor.");
        // Duraklatilinca acik tarayicilari kapat: saatlerce bosta RAM tutmasinlar.
        if (this.state.paused)
          this.releaseFetchers("duraklatma");
        if (!this.state.paused && !this.state.scanning)
          this.schedule(1);
        return json({ paused: this.state.paused });
      }
      return json({ error: "Bulunamad\u0131." }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`API hatas\u0131: ${message}`);
      return json({ error: message }, 400);
    }
  }
  schedule(seconds) {
    if (this.stopping)
      return;
    if (this.timer)
      clearTimeout(this.timer);
    const delaySeconds = seconds ?? (this.settings.intervalMinMinutes + Math.random() * (this.settings.intervalMaxMinutes - this.settings.intervalMinMinutes)) * 60;
    const next = new Date(Date.now() + delaySeconds * 1000);
    this.state.nextRun = next.toISOString();
    if (!this.state.paused)
      this.setStatus(`Beklemede; s\u0131radaki tarama yakla\u015F\u0131k ${timeText(next)} tarihinde.`);
    this.timer = setTimeout(() => void this.runNext(), delaySeconds * 1000);
  }
  async runNext() {
    if (this.stopping || this.state.scanning)
      return;
    if (this.state.paused) {
      this.schedule(60);
      return;
    }
    const enabled = [...this.settings.enabledMarketplaces];
    this.state.scanning = true;
    this.state.nextRun = null;
    this.state.progressPercent = 0;
    this.state.cycleProducts = 0;
    this.state.cycleDeals = 0;
    this.state.cycleSitesCompleted = 0;
    this.state.cycleSitesTotal = enabled.length;
    this.state.cycleCategoriesCompleted = 0;
    this.state.cycleCategoriesTotal = enabled.length * this.settings.categoriesPerMarketplace;
    this.state.hotCompleted = 0;
    this.state.hotTotal = enabled.length * Number(this.settings.hotSweepBudget || 0);
    this.cycleSeenProducts.clear();
    // Mağazalar arası eşzamanlılık: 4 mağaza sırayla taranınca tur süresi
    // toplanıyordu. Aynı anda 2 mağaza taranınca süre yaklaşık yarıya iner.
    // Her mağaza kendi Edge profilini açtığı için sınır RAM'dir (profil başına
    // ~1,3 GB); bu yüzden üst sınır 3, varsayılan 2.
    const concurrency = Math.max(1, Math.min(Number(this.settings.scanConcurrency || 1), enabled.length, 3));
    const batchText = concurrency > 1 ? `${concurrency} mağaza eşzamanlı` : "sırayla";
    this.setStatus(`Tam tarama turu ba\u015Flad\u0131: ${enabled.length} ma\u011Faza, ${batchText} taranacak.`);
    try {
      let siteIndex = 0;
      for (const batch of marketplaceBatches(enabled, concurrency)) {
        if (this.stopping || this.state.paused)
          break;
        // Her mağaza kendi bağlamında (kendi Edge motoru) çalışır; biri
        // çökerse diğerleri etkilenmez.
        await Promise.all(batch.map((name, offset) => this.runMarketplace(name, siteIndex + offset)));
        siteIndex += batch.length;
        if (siteIndex < enabled.length && !this.state.paused)
          await sleep3(4000 + Math.random() * 4000);
      }
      // v0.14.7 — rutin bakım: eski gözlemleri/indirimleri budar, aylardır
      // görülmeyen ürünleri (izleme listesindekiler hariç) siler ve dosya
      // yeterince boşaldıysa VACUUM ile küçültür. En fazla 6 saatte bir
      // çalışır: sorgular tüm tabloları taradığı için her turda çalıştırmak
      // gereksiz; 6 saatte bir bedeli ölçüldü, ~160 ms.
      this.runMaintenance();
      // Tur içinde de çift oluşabilir (aynı ürün iki kimlikle yakalanırsa);
      // eşleştirmeden önce tekilleştir ki bildirim ve gruplar şişmesin.
      const cycleDeduped = this.db.dedupeProductsByUrl("dedupe-url-cycle");
      if (cycleDeduped.merged)
        log(`Tur içi çift kayıt: ${cycleDeduped.merged} ürün tekilleştirildi.`);
      await this.refreshMatches();
      if (this.state.paused) {
        this.setStatus(`Tam tarama turu duraklat\u0131ld\u0131: ${this.state.cycleProducts} \xFCr\xFCn i\u015Flendi.`);
      } else {
        this.state.progressPercent = 100;
        this.setStatus(`Tam tarama turu tamamland\u0131: ${this.state.cycleProducts} \xFCr\xFCn i\u015Flendi, ${this.state.cycleDeals} indirim kaydedildi.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus(`Tam tarama turunda beklenmeyen hata: ${message}`);
    } finally {
      this.state.scanning = false;
      this.refreshStats();
      // Tur bitti: tarayıcıları serbest bırak. Sıraya alınmış yeni tur varsa
      // kapatma (2 sn sonra yeniden açmak israf), ama normal aralıkta beklerken
      // 4 Edge örneği boşta RAM tutmasın.
      if (!(this.scanQueued && !this.state.paused))
        this.releaseFetchers("tur sonu");
      if (this.scanQueued && !this.state.paused) {
        this.scanQueued = false;
        this.setStatus("S\u0131raya al\u0131nan yeni tam tarama turu ba\u015Flat\u0131l\u0131yor.");
        this.schedule(2);
      } else {
        this.schedule();
      }
    }
  }
  /**
   * Rutin veritabanı bakımını çalıştırır (v0.14.7).
   * En fazla `maintenanceIntervalHours` saatte bir gerçekten çalışır; aradaki
   * çağrılar anında döner. Neden: bakım sorguları tüm ürün/gözlem tablolarını
   * tarar, her 25-45 dakikalık turda tekrarlamak boşa I/O. Damga veritabanında
   * (`app_meta`) tutulur, böylece program yeniden başlasa da sıklık korunur.
   */
  runMaintenance({ force = false, vacuum = false } = {}) {
    const intervalHours = 6;
    const stamp = this.db.metaGet("maintenance_at");
    if (!force && stamp) {
      const last = Date.parse(stamp);
      if (Number.isFinite(last) && Date.now() - last < intervalHours * 3600000)
        return null;
    }
    try {
      const bakim = this.db.maintain({
        productRetentionDays: this.settings.productRetentionDays,
        observationRetentionDays: this.settings.observationRetentionDays,
        vacuumMinFreePercent: this.settings.vacuumMinFreePercent,
        force: vacuum
      });
      this.db.metaSet("maintenance_at", new Date().toISOString());
      const silinen = bakim.products + bakim.observations + bakim.deals
        + bakim.orphanObservations + bakim.orphanNotifications + bakim.notifications + bakim.orphanOffers;
      if (silinen || bakim.vacuumed)
        log(`Bak\u0131m: ${bakim.products} eski \u00FCr\u00FCn, ${bakim.observations + bakim.orphanObservations} fiyat g\u00F6zlemi, ${bakim.deals} eski indirim silindi${bakim.vacuumed ? `; dosya k\u00FC\u00E7\u00FClt\u00FCld\u00FC (bo\u015F oran %${bakim.freePercent})` : ""}.`);
      return bakim;
    } catch (error) {
      log(`Bak\u0131m atland\u0131: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
  /**
   * Mağazalar arası eşleştirme. Tur bittiğinde tüm ürünlerin son fiyatları
   * alınır, aynı ürünün farklı mağazalardaki kayıtları gruplanır ve sonuç
   * veritabanına yazılır. Tamamen yerel: dış servis yok.
   *
   * Uyarı politikası: yalnızca TAKİP LİSTESİNDEKİ ürünler için Telegram'a
   * haber verilir ve aynı ürün 72 saatte bir uyarır. Her grubu bildirmek
   * bildirim çöplüğü olurdu.
   */
  async refreshMatches() {
    if (this.settings.compareMarketplaces === false)
      return null;
    try {
      this.setStatus("Mağazalar arası ürün eşleştirmesi hesaplanıyor.");
      const products = this.db.productsWithLatestPrice();
      const started = Date.now();
      const { groups, stats } = groupProducts(products, {
        minScore: Number(this.settings.compareMinScore || 0.7),
        minPrice: Number(this.settings.minimumPriceTry || 0)
      });
      const kept = groups.filter((group) => group.savingsPercent >= Number(this.settings.compareMinSavingsPercent || 0));
      this.db.replaceProductGroups(kept);
      log(`Ürün eşleştirme: ${stats.products} ürün, ${stats.pairsCompared} çift, ${kept.length} grup (${Date.now() - started} ms).`);
      this.notifyMatchGaps(kept);
      this.state.compareGroups = kept.length;
      this.state.compareLastRun = new Date().toISOString();
      return { ...stats, kept: kept.length };
    } catch (error) {
      log(`Ürün eşleştirme atlandı: ${error?.message || error}`);
      return null;
    }
  }
  /** Takip listesindeki ürünler için "başka mağazada daha ucuz" uyarısı. */
  notifyMatchGaps(groups) {
    if (this.settings.compareWatchAlerts === false || !this.notifier?.ready)
      return 0;
    const minimumGap = Number(this.settings.compareAlertMinGapPercent || 15);
    const watched = new Map(this.db.listWatchlist().map((item) => [`${item.marketplace}:${item.externalId}`, item]));
    if (!watched.size)
      return 0;
    const cutoff = new Date(Date.now() - 72 * 3600000).toISOString();
    let sent = 0;
    for (const group of groups) {
      if (group.savingsPercent < minimumGap)
        continue;
      const watchedOffer = group.offers.find((offer) => watched.has(`${offer.marketplace}:${offer.externalId}`));
      if (!watchedOffer)
        continue;
      if (offerIsCheapest(group, watchedOffer))
        continue;
      const key = `compare_alert:${group.key}`;
      const last = this.db.metaGet(key);
      if (last && last >= cutoff)
        continue;
      if (this.notifier.notifyPriceGap(group, watchedOffer.marketplace)) {
        this.db.metaSet(key, new Date().toISOString());
        sent += 1;
      }
    }
    if (sent)
      log(`Fiyat farkı uyarısı gönderildi: ${sent} ürün.`);
    return sent;
  }
  /**
   * Sessiz bozulma alarmı. Bir mağaza "çalışıyor" görünürken hiç ürün
   * getirmiyorsa (seçici kayması, sessiz engel, boş kategori) kimse fark
   * etmiyordu — Amazon hatası günlerce böyle saklandı. Burada üç durum
   * Telegram'a bildirilir: karantina, üst üste boş tur, uzun süre başarısızlık.
   * Aynı mağaza için 6 saatte bir uyarı gönderilir; sessiz saatte gönderim
   * ertelenir (gönderilemediği için damga konmaz, sonra tekrar denenir).
   */
  checkMarketplaceHealth(name) {
    if (this.settings.healthAlertsEnabled === false || !this.notifier?.ready)
      return null;
    let report;
    try {
      report = this.db.healthReport(Number(this.settings.healthAlertHours || 26)).find((item) => item.marketplace === name);
    } catch (error) {
      log(`Sağlık raporu okunamadı: ${error?.message || error}`);
      return null;
    }
    // Hiç denenmemiş mağaza için alarm üretilmez (açılışta hepsi "bayat" görünür).
    if (!report || !report.lastAttempt)
      return null;
    const minStreak = Math.max(1, Number(this.settings.healthEmptyStreak || 2));
    let reason = "";
    if (report.paused)
      reason = "paused";
    else if (report.emptyStreak >= minStreak)
      reason = "empty";
    else if (report.stale)
      reason = "stale";
    if (!reason)
      return null;
    const key = `health_alert:${name}`;
    const lastAlert = this.db.metaGet(key);
    if (lastAlert && Date.now() - Date.parse(lastAlert) < 6 * 3600000)
      return null;
    const detail = report.lastError
      || (reason === "empty"
        ? "Seçiciler değişmiş veya sayfa boş dönüyor olabilir."
        : reason === "paused"
          ? "Tekrarlanan engel sonrası bekleme süresi dolana kadar taranmıyor."
          : "Son başarılı tarama çok eski.");
    const sent = this.notifier.notifyHealth({ marketplace: name, reason, detail, stats: report });
    if (!sent)
      return null;
    this.db.metaSet(key, new Date().toISOString());
    const summary = `${name} sağlık uyarısı gönderildi (${reason}).`;
    log(summary);
    this.setStatus(summary);
    return reason;
  }
  /** Mağaza başına tarama bağlamı (kendi Edge motoru + piyasa kayması). */
  context(name) {
    let ctx = this.contexts.get(name);
    if (!ctx) {
      ctx = { name, fetcher: null, drift: null };
      this.contexts.set(name, ctx);
    }
    return ctx;
  }
  /** Bağlamın tarama motorunu kapatır; bağlam kalır, sonraki kategori yeniden açar. */
  dropFetcher(ctx) {
    try {
      ctx?.fetcher?.stop();
    } catch {}
    if (ctx)
      ctx.fetcher = null;
  }
  /**
   * Tur sonunda tüm tarama motorlarını kapatır. Tarayıcılar kategori arasında
   * yeniden kullanılmalı (açmak 3-5 sn + profil ısınması), ama tur bitince
   * boşta beklemeleri RAM'i 3 GB'a kadar şişiriyordu: 4 mağaza × ~700 MB
   * süresiz açık kalıyordu. Profil dizinleri korunur, oturum/çerez kaybolmaz;
   * sonraki tur aynı profili yeniden açar.
   */
  releaseFetchers(reason) {
    let closed = 0;
    for (const [name, ctx] of this.contexts.entries()) {
      if (!ctx?.fetcher)
        continue;
      this.dropFetcher(ctx);
      closed++;
      this.contexts.delete(name);
    }
    if (closed > 0)
      log(`Tarama tarayıcıları kapatıldı (${closed} mağaza${reason ? `, ${reason}` : ""}).`);
    return closed;
  }
  /**
   * Sıcak tarayıcı penceresi (v0.14.3).
   *
   * Kategori geçişinde motoru kapatmıyoruz (açmak 3-5 sn + profil ısınması).
   * Ama bu "sıcak tut" politikası tüm tur boyunca birikiyordu: 4 mağaza paralel
   * akışta sırayla işlense de, her biri kendi Edge profilini açık bırakıyor ve
   * tur ortasında 4 profil × ~900 MB = ~3.6 GB RAM'e çıkıyordu (ölçüldü: 46
   * süreç / 4148 MB).
   *
   * Bu metot en fazla `scanConcurrency` kadar motoru açık tutar: en uzun süredir
   * kullanılmayanı kapatır, az önce kullanılanı korur. Böylece ısınma avantajı
   * paralel çalışan mağazalar için korunur, boşta duranlar RAM yemez.
   */
  trimWarmFetchers(activeName = "") {
    const limit = Math.max(2, Number(this.settings.scanConcurrency) || 2);
    const warm = [...this.contexts.entries()]
      .filter(([name, ctx]) => ctx?.fetcher && name !== activeName)
      .sort((a, b) => (a[1].lastUsed || 0) - (b[1].lastUsed || 0));
    let closed = 0;
    while (warm.length >= limit) {
      const [name, ctx] = warm.shift();
      this.dropFetcher(ctx);
      this.contexts.delete(name);
      closed++;
    }
    if (closed > 0)
      log(`Sıcak tarayıcı penceresi: ${closed} mağaza kapatıldı (açık kalan ${this.contexts.size}).`);
    return closed;
  }
  /** Bağlamın tarama motorunu kapatır (hata sonrası temiz başlangıç). */
  dropContext(name) {
    const ctx = this.contexts.get(name);
    if (!ctx)
      return;
    try {
      ctx.fetcher?.stop();
    } catch {}
    ctx.fetcher = null;
    this.contexts.delete(name);
  }
  /**
   * Tek mağazanın turunu baştan sona yürütür: tarama, sağlık kontrolü,
   * tamamlanma sayacı. Eşzamanlı turda her mağaza için ayrı çağrılır, bu
   * yüzden paylaşılan duruma dokunurken sırayı bozmamalı.
   */
  async runMarketplace(name, siteIndex) {
    if (this.stopping || this.state.paused)
      return;
    this.setStatus(`Tam tur ${siteIndex + 1}/${this.state.cycleSitesTotal}: ${name} taraması hazırlanıyor.`);
    try {
      await withTimeout(this.visit(name, siteIndex), 22 * 60000, `${name} turu`);
    } catch (error) {
      // Tek mağazanın kilitlenmesi tüm turu durdurmamalı.
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus(`${name} turu yarıda kesildi: ${message}`);
      log(`${name} turu yarıda kesildi: ${message}`);
      this.dropContext(name);
    }
    this.state.cycleSitesCompleted++;
    this.state.progressPercent = Math.round(this.state.cycleSitesCompleted / Math.max(1, this.state.cycleSitesTotal) * 100);
    // Sessiz bozulma kontrolü: tur bittikten sonra mağaza gerçekten
    // ürün getirdi mi, karantinada mı, yoksa saatlerdir sessiz mi?
    try {
      this.checkMarketplaceHealth(name);
    } catch (error) {
      log(`Sağlık kontrolü atlandı (${name}): ${error?.message || error}`);
    }
  }
  async visit(name, siteIndex) {
    const pausedUntil = this.db.pausedUntil(name);
    if (pausedUntil && pausedUntil.getTime() > Date.now()) {
      this.setStatus(`${name}, ${timeText(pausedUntil)} tarihine kadar engel korumas\u0131nda bekliyor.`);
      return;
    }
    const definition = MARKETPLACES[name];
    const ctx = this.context(name);
    try {
      ctx.drift = this.db.marketplaceDrift(name);
    } catch {
      ctx.drift = null;
    }
    const startSeedIndex = (this.db.getPage(name, "__seed_index__") - 1) % definition.seeds.length;
    let marketplaceProducts = 0;
    let marketplaceDeals = 0;
    let successfulCategories = 0;
    if (!ctx.fetcher)
      ctx.fetcher = new EdgeFetcher(dataDir, name);
    ctx.lastUsed = Date.now();
    try {
      if (!ctx.fetcher.isReady()) {
        this.setStatus(`Microsoft Edge arka planda ba\u015Flat\u0131l\u0131yor; hedef: ${name}.`);
        await ctx.fetcher.start();
      } else {
        this.setStatus(`A\xE7\u0131k tarama motoru yeniden kullan\u0131l\u0131yor; hedef: ${name}.`);
      }
      // v0.14.3: 4 profil birikmesin — bu mağaza artık aktif, diğerleri LRU'ya düşer.
      this.trimWarmFetchers(name);
      for (let categoryOffset = 0;categoryOffset < this.settings.categoriesPerMarketplace; categoryOffset++) {
        if (this.state.paused || this.stopping)
          break;
        const seedIndex = (startSeedIndex + categoryOffset) % definition.seeds.length;
        const seed = definition.seeds[seedIndex];
        try {
          const result = await withTimeout(this.scanCategory(name, seed, ctx), 6 * 60000, `${name} > ${seed.key}`);
          marketplaceProducts += result.products;
          marketplaceDeals += result.deals;
          successfulCategories++;
        } catch (error) {
          if (error instanceof SourceBlocked || error instanceof EdgeLaunchError)
            throw error;
          const message = error instanceof Error ? error.message : String(error);
          this.setStatus(`${name} > ${seed.key} kategorisi atlandı: ${message}`);
          log(`${name} > ${seed.key} kategorisi atlandı: ${message}`);
          // Kilitlenmeden çıkan motor güvenilmez: kapatılır, sonraki kategori
          // temiz bir Edge ile başlar.
          if (String(message).includes("kilitlenme koruması")) {
            this.dropFetcher(ctx);
          }
        }
        this.db.setPage(name, "__seed_index__", (seedIndex + 1) % definition.seeds.length + 1);
        this.state.cycleCategoriesCompleted++;
        const partialSite = Math.min(1, (categoryOffset + 1) / this.settings.categoriesPerMarketplace);
        this.state.progressPercent = Math.round((siteIndex + partialSite) / this.state.cycleSitesTotal * 100);
        if (categoryOffset + 1 < this.settings.categoriesPerMarketplace && !this.state.paused) {
          this.setStatus(`${name}: s\u0131radaki elektronik kategorisinden \xF6nce k\u0131sa ara veriliyor.`);
          await sleep3(3500 + Math.random() * 3500);
        }
      }
      if (successfulCategories > 0) {
        this.db.sourceSuccess(name, marketplaceProducts, successfulCategories);
        this.db.noteEmptyStreak(name, marketplaceProducts);
        this.setStatus(`${name} taramas\u0131 tamamland\u0131: ${successfulCategories} kategori, ${marketplaceProducts} \u00FCr\u00FCn, ${marketplaceDeals} indirim.`);
      } else if (!this.state.paused) {
        // Hiç ürün alınamadı: ya kategori boş ya seçiciler kaydı. Sayaç
        // artırılır; üst üste boş turlar sessiz bozulma sayılır.
        const streak = this.db.noteEmptyStreak(name, 0);
        this.setStatus(`${name} turunda \u00FCr\u00FCn al\u0131nabilen kategori olmad\u0131 (${streak}. bo\u015F tur); sonraki ma\u011Fazaya ge\u00E7iliyor.`);
        log(`${name}: bo\u015F tur (streak=${streak}).`);
      }
      // Kategori taramasından sonra aynı motorla sıcak takip turu:
      // az ölçümlü ürünlerin fiyat geçmişi burada derinleşir.
      if (!this.state.paused && !this.stopping)
        await this.sweepHotProducts(name, ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof EdgeLaunchError) {
        log(`Edge ba\u015Flatma ayr\u0131nt\u0131s\u0131: ${error.detail || message}`);
        this.dropFetcher(ctx);
        this.setStatus(`${name} taramas\u0131 ba\u015Flat\u0131lamad\u0131: ${message} Bir sonraki turda tekrar denenecek.`);
        return;
      }
      // Ağ kaynaklı kısa kesintiler mağazayı cezalandırmamalı: internet
      // yoğunken (Steam indirmesi, hat doygunluğu) alınan timeout'lar
      // yüzünden 6-48 saatlik karantina açmak yanlış. Sadece gerçek engel
      // (CAPTCHA / 403 / 429) ve kalıcı site hataları backoff'u hak eder.
      if (this.isNetworkError(error)) {
        log(`${name} a\u011F hatas\u0131 (karantina yok): ${message}`);
        this.setStatus(`${name}: a\u011F ba\u011Flant\u0131s\u0131 karars\u0131z (${message}). Karantina uygulanmad\u0131; sonraki turda tekrar denenecek.`);
        this.dropFetcher(ctx);
        return;
      }
      const until = this.db.sourceFailure(name, message);
      this.setStatus(`${name} durduruldu: ${message}. Yeniden deneme ${timeText(until)}.`);
      if (error instanceof SourceBlocked)
        this.dropFetcher(ctx);
      if (!(error instanceof SourceBlocked))
        log(`${name} tarama hatas\u0131: ${message}`);
    }
  }
  async scanCategory(name, seed, ctx) {
    let page = this.db.getPage(name, seed.key);
    let productCount = 0;
    let dealCount = 0;
    for (let pageOffset = 0;pageOffset < this.settings.pagesPerVisit; pageOffset++) {
      if (this.state.paused || this.stopping)
        break;
      let url = seed.template.replace("{page}", String(page));
      this.setStatus(`${name} > ${seed.key} > ${page}. sayfa y\xFCkleniyor.`);
      let products = await this.loadProductsWithRecovery(url, name, ctx);
      if (!products.length && page > 1) {
        page = 1;
        url = seed.template.replace("{page}", "1");
        this.setStatus(`${name} > ${seed.key}: sayfa sonuna gelindi; 1. sayfa yeniden deneniyor.`);
        await sleep3(2000 + Math.random() * 1500);
        products = await this.loadProductsWithRecovery(url, name, ctx);
      }
      if (!products.length)
        throw new Error("\xDCr\xFCn kart\u0131 bulunamad\u0131 veya kategori \u015Fu anda bo\u015F.");
      this.setStatus(`${name} > ${seed.key} > ${page}. sayfa: ${products.length} \xFCr\xFCn bulundu.`);
      for (const product of products) {
        const cycleKey = `${product.marketplace}:${product.externalId}`;
        if (this.cycleSeenProducts.has(cycleKey))
          continue;
        this.cycleSeenProducts.add(cycleKey);
        const deal = this.db.evaluate(product, this.settings);
        productCount++;
        this.state.cycleProducts++;
        if (productCount % 20 === 0)
          this.setStatus(`${name} > ${seed.key}: ${productCount} \xFCr\xFCn i\u015Flendi; fiyat ge\xE7mi\u015Fi kar\u015F\u0131la\u015Ft\u0131r\u0131l\u0131yor.`);
        if (!deal)
          continue;
        this.setStatus(`Olas\u0131 %${deal.dropPercent.toFixed(1)} indirim bulundu; \xFCr\xFCn sayfas\u0131nda do\u011Frulan\u0131yor.`);
        const confirmed = await ctx.fetcher.verifiedPrice(product.url);
        if (confirmed == null) {
          this.setStatus("Olas\u0131 f\u0131rsat detay sayfas\u0131nda do\u011Frulanamad\u0131; kay\u0131t yap\u0131lmad\u0131.");
          continue;
        }
        if (Math.abs(confirmed - product.currentPrice) / product.currentPrice > 0.02) {
          this.setStatus("Liste ve \u00FCr\u00FCn sayfas\u0131 fiyat\u0131 uyu\u015Fmad\u0131; yanl\u0131\u015F alarm engellendi.");
          continue;
        }
        if (this.persistDeal(product, deal, ctx.drift))
          dealCount++;
        await sleep3(1000 + Math.random() * 1500);
      }
      page = page >= seed.maxPages ? 1 : page + 1;
      this.db.setPage(name, seed.key, page);
      if (pageOffset + 1 < this.settings.pagesPerVisit && !this.state.paused) {
        this.setStatus(`${name} > ${seed.key}: siteyi yormamak i\xE7in sayfalar aras\u0131nda bekleniyor.`);
        await sleep3(3000 + Math.random() * 3000);
      }
    }
    // Her sayfa turundan sonra izleme listesi hedeflerini kontrol et.
    this.notifyWatchTargets();
    return { products: productCount, deals: dealCount };
  }
  /** Bir fırsatı kaydeder, durumu günceller ve politikaya uygunsa Telegram'a bildirir. */
  persistDeal(product, deal, drift = null) {
    this.db.recordDeal(deal);
    this.state.cycleDeals++;
    this.refreshStats();
    const kind = deal.provisional ? "Erken sinyal" : "Doğrulanmış indirim";
    this.setStatus(`${kind}: ${product.title.slice(0, 70)} (%${deal.dropPercent.toFixed(1)}, ${deal.observationCount} ölçüm).`);
    if (this.shouldNotify(deal) && this.repeatAllowed(product)) {
      try {
        const queued = this.notifier?.notifyDeal({
          marketplace: product.marketplace,
          externalId: product.externalId,
          title: product.title,
          url: product.url,
          imageUrl: product.imageUrl || null,
          currentPrice: Number(product.currentPrice),
          referencePrice: Number(deal.referencePrice),
          dropPercent: Number(deal.dropPercent),
          observationCount: Number(deal.observationCount ?? 0),
          trustScore: this.db.confidenceScore(Number(deal.observationCount ?? 0)),
          evidence: deal.evidence,
          declaredReferencePrice: deal.declaredReferencePrice ?? null,
          referenceCapped: Boolean(deal.referenceCapped),
          provisional: Boolean(deal.provisional),
          spanHours: deal.spanHours ?? 0,
          marketDrift: drift ?? null,
          // Bildirim zenginliği: "kayıtlı en düşük" rozeti ve geçmiş özeti.
          isLowestRecorded: this.db.isLowestRecorded(product),
          history: this.db.priceHistorySummary(product, 90)
        });
        // Yalnızca gerçekten kuyruğa girdiyse deftere işlenir; sessiz saatte
        // veya ayar kapalıyken atlanan mesaj bekleme süresini başlatmamalı.
        if (queued)
          this.db.recordNotification(product.marketplace, product.externalId, "deal", product.currentPrice);
      } catch (notifyError) {
        log(`Telegram bildirimi atlandi: ${notifyError?.message || notifyError}`);
      }
    }
    return true;
  }
  /**
   * Aynı ürün için tekrar bildirim kapısı.
   *
   * Ürün indirimde kaldığı sürece her turda yeni bir "indirim" kaydı oluşuyor
   * ve bildirim gitseydi 25-45 dakikada bir aynı mesaj düşerdi. Bekleme süresi
   * (varsayılan 24 saat) dolmadan tekrar haber verilmez; ancak fiyat belirgin
   * biçimde daha da düştüyse (varsayılan %3) haber verilir — o gerçek bir yeni
   * fırsattır.
   */
  repeatAllowed(product) {
    return allowsRepeatNotification({
      last: this.db.lastNotification(product.marketplace, product.externalId, "deal"),
      price: Number(product.currentPrice),
      cooldownHours: Number(this.settings.notifyCooldownHours ?? 24),
      repeatDropPercent: Number(this.settings.notifyRepeatDropPercent ?? 3)
    });
  }
  /**
   * Bildirim politikası:
   * - Pazaryerinin beyan ettiği eski fiyat  → notifyMarketplaceDeals
   * - Kendi geçmişimiz ama henüz olgunlaşmamış → notifyProvisional
   * - Olgun ve doğrulanmış                   → her zaman
   */
  shouldNotify(deal) {
    if (deal.evidence === "marketplace")
      return this.settings.notifyMarketplaceDeals !== false;
    return deal.provisional ? this.settings.notifyProvisional === true : true;
  }
  /**
   * Sıcak takip: aynı mağazanın açık tarama motoruyla, az ölçümlü ürünlerin
   * ürün sayfası tek tek okunup fiyat geçmişi derinleştirilir. Programın
   * "gerçek indirim" üretebilmesi için gereken veri buradan gelir.
   */
  async sweepHotProducts(name, ctx) {
    const budget = Number(this.settings.hotSweepBudget || 0);
    if (!(budget > 0) || !ctx?.fetcher?.isReady())
      return { products: 0, deals: 0 };
    const candidates = this.db.hotProducts(name, budget);
    if (!candidates.length)
      return { products: 0, deals: 0 };
    let products = 0;
    let deals = 0;
    this.setStatus(`${name} > s\u0131cak takip: ${candidates.length} \u00FCr\u00FCn\u00FCn g\u00FCncel fiyat\u0131 okunuyor.`);
    for (const item of candidates) {
      if (this.state.paused || this.stopping)
        break;
      try {
        const price = await ctx.fetcher.verifiedPrice(item.url);
        if (price == null)
          continue;
        const product = { marketplace: item.marketplace, externalId: item.externalId, title: item.title, url: item.url, currentPrice: price };
        const deal = this.db.evaluate(product, this.settings);
        products++;
        this.state.cycleProducts++;
        this.state.hotCompleted++;
        if (deal && this.persistDeal(product, deal, ctx.drift))
          deals++;
      } catch (error) {
        if (error instanceof SourceBlocked || error instanceof EdgeLaunchError)
          throw error;
        log(`S\u0131cak takip atland\u0131 (${item.title.slice(0, 40)}): ${error?.message || error}`);
      }
      await sleep3(1200 + Math.random() * 1800);
    }
    this.setStatus(`${name} s\u0131cak takip tamamland\u0131: ${products} \u00FCr\u00FCn fiyat\u0131 g\u00FCncellendi, ${deals} f\u0131rsat.`);
    return { products, deals };
  }
  selectorSeen = new Map();
  /**
   * Kazanan kart seçicisi beklenenden farklıysa bir kez raporlar.
   * Pazaryeri sınıf adı değiştirdiğinde tarama durmaz; hangi seçicinin
   * kazandığı loglanır ve marketplaces.js güncellenebilir.
   */
  reportSelector(name, ctx) {
    const selector = ctx?.fetcher?.lastSelector || "";
    if (!selector || this.selectorSeen.get(name) === selector)
      return;
    this.selectorSeen.set(name, selector);
    const expected = String(MARKETPLACES[name].selectors.cards).split(",")[0].trim();
    if (selector === expected)
      return;
    const message = `${name}: kart seçicisi beklenenden farklı, kazanan "${selector}". marketplaces.js listesini bu seçiciyle başlatmak taramayı hızlandırır.`;
    log(message);
    this.setStatus(message);
  }
  /**
   * Hata gerçekten ağ kaynaklı mı? Bu hatalar mağaza karantinası açmaz.
   * Chrome net hata kodları, DNS/soket hataları ve zaman aşımı mesajları.
   */
  isNetworkError(error) {
    return isNetworkFailure(error);
  }
  isRecoverableBrowserError(error) {
    const message = (error instanceof Error ? error.message : String(error)).toLocaleLowerCase("tr-TR");
    return [
      "edge ba\u011Flant\u0131s\u0131 kapand\u0131",
      "edge haz\u0131r de\u011Fil",
      "denetim ba\u011Flant\u0131s\u0131",
      "page.navigate zaman a\u015F\u0131m\u0131na",
      "runtime.evaluate zaman a\u015F\u0131m\u0131na",
      "websocket"
    ].some((marker) => message.includes(marker));
  }
  async loadProductsWithRecovery(url, name, ctx) {
    for (let attempt = 0;attempt < 2; attempt++) {
      try {
        if (!ctx?.fetcher?.isReady())
          throw new Error("Edge ba\u011Flant\u0131s\u0131 kapand\u0131.");
        const items = await ctx.fetcher.products(url, name);
        this.reportSelector(name, ctx);
        return items;
      } catch (error) {
        const canRetry = attempt === 0 && this.isRecoverableBrowserError(error) && !this.state.paused && !this.stopping;
        if (!canRetry)
          throw error;
        const message = error instanceof Error ? error.message : String(error);
        this.setStatus(`Tarama motoru ba\u011Flant\u0131s\u0131 yenileniyor: ${message}`);
        this.dropFetcher(ctx);
        ctx.fetcher = new EdgeFetcher(dataDir, name);
        await sleep3(800);
        this.setStatus(`Microsoft Edge arka planda yeniden ba\u015Flat\u0131l\u0131yor; hedef: ${name}.`);
        await ctx.fetcher.start();
        this.setStatus(`${name} sayfas\u0131 yeni tarama motoruyla bir kez daha deneniyor.`);
      }
    }
    throw new Error("Tarama motoru yeniden ba\u015Flat\u0131lamad\u0131.");
  }
  async stop() {
    if (this.stopping)
      return;
    this.stopping = true;
    if (this.timer)
      clearTimeout(this.timer);
    if (this.heartbeatTimer)
      clearInterval(this.heartbeatTimer);
    for (const name of [...this.contexts.keys()])
      this.dropContext(name);
    if (this.ui?.pid)
      spawn("taskkill.exe", ["/PID", String(this.ui.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    this.db.close();
    await this.server?.stop(true);
    process.exit(0);
  }
}
