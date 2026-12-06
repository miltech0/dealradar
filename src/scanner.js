// DealRadar — tarama motoru: Edge (headless) + CDP ile pazaryeri gezinme.
// Engel algilama ve ustel geri cekilme (backoff) burada.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "fs";
import { join } from "path";
import { spawn, spawnSync } from "child_process";
import { tmpdir } from "os";
import { MARKETPLACES, parsePrice, normalizeProducts, parseExtraction, parseEmbedded, embeddedExpression, extractionExpression, mergeProductDetails, DETAIL_PRICE_EXPRESSION } from "./marketplaces.js";

var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Pazaryerlerinin bot kontrolu / erisim engeli sayfalarinda gorulen isaretler.
export const BLOCK_MARKERS = [
  "captcha",
  "robot olmad\u0131\u011F\u0131n\u0131z\u0131",
  "robot olmadiginizi",
  "robot check",
  "unusual traffic",
  "eri\u015Fim engellendi",
  "access denied",
  "\xE7ok fazla istek",
  "automated access",
  "api-services-support@amazon.com",
  "al\u0131\u015Fveri\u015Fe devam etmek i\xE7in",
  "continue shopping"
];

export class SourceBlocked extends Error {
}

/**
 * Sayfa başlığı + gövde metnine bakıp engel sayfası olup olmadığını söyler.
 * Saf fonksiyon: tarayıcı açmadan, kaydedilmiş HTML ile test edilebilir.
 */
export function detectBlock(title, bodyText) {
  const sample = `${title || ""} ${bodyText || ""}`.toLowerCase();
  return BLOCK_MARKERS.some((marker) => sample.includes(marker));
}

/**
 * Tek düğmeli "alışverişe devam etmek için" geçiş sayfasında düğmeyi bulup
 * tıklar ve düğme etiketini döner; bulamazsa boş dize. Sayfada çalışan bir
 * ifade olarak tutulur ki testler aynı kodu sahte DOM'da çalıştırabilsin.
 */
export const CONTINUE_INTERSTITIAL_EXPRESSION = `(() => {
  const sample = (document.title + ' ' + ((document.body && document.body.innerText) || '')).toLowerCase();
  if (!/devam etmek|continue shopping|continue/.test(sample)) return "";
  const nodes = [...document.querySelectorAll("button,input[type=submit],a[href]")];
  const wanted = nodes.find((n) => {
    const label = ((n.innerText || n.value || "") + " " + (n.name || "") + " " + (n.id || "") + " " + (n.getAttribute("aria-labelledby") || "")).toLowerCase();
    return /devam|continue/.test(label);
  });
  if (!wanted) return "";
  wanted.click();
  return (wanted.innerText || wanted.value || "clicked").trim().slice(0, 40);
})()`;

export class EdgeLaunchError extends Error {
  detail;
  constructor(message, detail = "") {
    super(message);
    this.detail = detail;
  }
}
export function edgeExecutablePath() {
  const candidates = [
    join(process.env.PROGRAMFILES || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
    join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
    join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "Application", "msedge.exe")
  ];
  const found = candidates.find(existsSync);
  if (!found)
    throw new Error("Microsoft Edge bulunamad\u0131. Edge'i g\xFCncelleyip tekrar deneyin.");
  return found;
}
export function cleanupScannerProfiles(dataDir) {
  try {
    for (const name of readdirSync(dataDir)) {
      if (/^edge-scanner-\d+-\d+$/.test(name)) {
        try {
          rmSync(join(dataDir, name), { recursive: true, force: true });
        } catch {}
      }
    }
  } catch {}
}
export function terminateScannerProcesses(dataDir) {
  if (false)
    ;
  terminateEdgeProcesses(join(dataDir, "edge-scanner"));
}
export function terminateUiProcesses(dataDir) {
  if (false)
    ;
  terminateEdgeProcesses(join(dataDir, "edge-ui"));
}
export function terminateEdgeProcesses(marker) {
  const command = [
    "$marker=$env:DEALRADAR_SCANNER_MARKER;",
    `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue |`,
    "Where-Object { $_.CommandLine -and $_.CommandLine.Contains($marker) } |",
    "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
  ].join(" ");
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    windowsHide: true,
    stdio: "ignore",
    env: { ...process.env, DEALRADAR_SCANNER_MARKER: marker },
    timeout: 1e4
  });
}
/**
 * Ürün adresi gerçekten o pazaryerinin kendi alan adında mı?
 *
 * Neden gerekli: `verifiedPrice(url)` ve sıcak takip, adresi doğrudan
 * `Page.navigate` ile açıyor. Bu adres sayfadan (yani satıcının
 * belirleyebildiği `href`'ten) geliyor. Doğrulanmazsa bir satıcı kartına
 * `http://192.168.1.1/`, `http://127.0.0.1:53245/` gibi bir adres koyup
 * kazıyıcı tarayıcısını iç ağa istek atmaya yönlendirebilir (SSRF); dönen
 * sayfa metni hata mesajıyla birlikte log'a da düşüyor.
 *
 * Kural: yalnız http(s) ve host ya pazaryerinin alan adı ya da alt alanı.
 */
export function productUrlAllowed(url, marketplace) {
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    return false;
  const base = MARKETPLACES[marketplace]?.baseUrl;
  if (!base)
    return false;
  let baseHost;
  try {
    baseHost = new URL(base).hostname.toLowerCase();
  } catch {
    return false;
  }
  // "www.trendyol.com" → kök "trendyol.com"
  const root = baseHost.replace(/^www\./, "");
  const host = parsed.hostname.toLowerCase();
  return host === root || host.endsWith(`.${root}`);
}

export function parseDevToolsActivePort(value) {
  const port = Number(value.split(/\r?\n/, 1)[0]);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

export class CdpPage {
  socket;
  closed = true;
  nextId = 1;
  pending = new Map;
  static async connect(url) {
    const page = new CdpPage;
    await new Promise((resolve, reject) => {
      page.socket = new WebSocket(url);
      page.socket.onopen = () => {
        page.closed = false;
        resolve();
      };
      page.socket.onerror = () => reject(new Error("Edge denetim ba\u011Flant\u0131s\u0131 kurulamad\u0131."));
      page.socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data));
        if (!message.id)
          return;
        const waiter = page.pending.get(message.id);
        if (!waiter)
          return;
        page.pending.delete(message.id);
        message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result);
      };
      page.socket.onclose = () => {
        page.closed = true;
        for (const waiter of page.pending.values())
          waiter.reject(new Error("Edge ba\u011Flant\u0131s\u0131 kapand\u0131."));
        page.pending.clear();
      };
    });
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    await page.send("Network.setBlockedURLs", { urls: ["*.png", "*.jpg", "*.jpeg", "*.gif", "*.webp", "*.woff", "*.woff2", "*.mp4", "*.avi"] });
    return page;
  }
  isOpen() {
    return !this.closed && this.socket?.readyState === WebSocket.OPEN;
  }
  send(method, params = {}) {
    if (!this.isOpen())
      return Promise.reject(new Error("Edge ba\u011Flant\u0131s\u0131 kapand\u0131."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      setTimeout(() => {
        if (!this.pending.delete(id))
          return;
        reject(new Error(`${method} zaman a\u015F\u0131m\u0131na u\u011Frad\u0131.`));
      }, 65000);
    });
  }
  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails)
      throw new Error(result.exceptionDetails.text || "Sayfa komutu ba\u015Far\u0131s\u0131z.");
    return result.result?.value;
  }
  async navigate(url, options = {}) {
    const result = await this.send("Page.navigate", { url });
    if (result.errorText)
      throw new Error(result.errorText);
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      const ready = await this.evaluate("document.readyState").catch(() => "loading");
      if (ready === "interactive" || ready === "complete")
        break;
      await sleep(300);
    }
    // light modu: sadece fiyat okunacaksa kaydırma beklemesi gereksiz.
    // Ürün sayfası fiyatı (JSON-LD) ilk HTML'de gelir; ~3-4 sn kazanılır.
    if (options.light) {
      await sleep(900);
    } else {
      await sleep(2500);
      await this.evaluate("window.scrollBy(0, 1400)");
      await sleep(900 + Math.random() * 700);
      await this.evaluate("window.scrollBy(0, 1400)");
      await sleep(900 + Math.random() * 700);
    }
    const sample = String(await this.evaluate("(document.title+' '+(document.body?.innerText||'').slice(0,4000)).toLowerCase()"));
    if (detectBlock("", sample)) {
      // Amazon'un "alisverise devam etmek icin" ara sayfasi gercek bir
      // engel degil, tek dugmeli bir gecis. Dugmeye basip devam ediyoruz;
      // edemezsek engel sayilir.
      if (await this.passContinueInterstitial())
        return;
      throw new SourceBlocked("CAPTCHA veya eri\u015Fim engeli alg\u0131land\u0131");
    }
    const status = Number(await this.evaluate("performance.getEntriesByType('navigation')[0]?.responseStatus||0"));
    if (status === 403 || status === 429)
      throw new SourceBlocked(`HTTP ${status}`);
  }
  // Tek dugmeli "devam et" gecis sayfasini gecer. Basariliysa true.
  async passContinueInterstitial() {
    const clicked = await this.evaluate(CONTINUE_INTERSTITIAL_EXPRESSION).catch(() => "");
    if (!clicked)
      return false;
    await sleep(2500 + Math.random() * 1500);
    const after = String(await this.evaluate("(document.title+' '+(document.body?.innerText||'').slice(0,4000)).toLowerCase()")).catch(() => "");
    const stillBlocked = detectBlock("", after);
    if (!stillBlocked) {
      await sleep(1200 + Math.random() * 900);
      return true;
    }
    return false;
  }
  close() {
    this.socket.close();
  }
}

export class EdgeFetcher {
  dataDir;
  marketplace;
  child = null;
  page = null;
  port = 0;
  warmed = false;
  // Son ayıklamada kazanan kart seçicisi (kendini onaran seçici raporu).
  lastSelector = "";
  // Son taramada kullanılan kaynak: "embedded" (gömülü veri) veya "dom".
  lastSource = "";
  // Isınma (ana sayfa) turu bot kontrolüne takıldı mı?
  lastWarmupBlocked = false;
  constructor(dataDir, marketplace) {
    this.dataDir = dataDir;
    this.marketplace = marketplace;
  }
  isReady() {
    return this.page?.isOpen() ?? false;
  }
  async start() {
    const failures = [];
    const modes = [
      { label: "headless-new", args: ["--headless=new"] },
      { label: "headless-legacy", args: ["--headless"] }
    ];
    for (const [index, mode] of modes.entries()) {
      try {
        await this.startAttempt(mode.label, mode.args, index + 1);
        return;
      } catch (error) {
        const detail = error instanceof EdgeLaunchError ? error.detail : String(error);
        failures.push(detail || String(error));
        this.stopChild();
        terminateScannerProcesses(this.dataDir);
        await sleep(750);
      }
    }
    throw new EdgeLaunchError("Tarama i\xE7in Microsoft Edge a\xE7\u0131lamad\u0131.", failures.filter(Boolean).join(" | "));
  }
  async startAttempt(modeLabel, modeArgs, attempt) {
    this.port = 0;
    const profile = join(this.dataDir, `edge-scanner-${this.marketplace}`);
    mkdirSync(profile, { recursive: true });
    const activePortPath = join(profile, "DevToolsActivePort");
    try {
      rmSync(activePortPath, { force: true });
    } catch {}
    let diagnostics = "";
    let exitDescription = "";
    let spawnError = "";
    this.child = spawn(edgeExecutablePath(), [
      ...modeArgs,
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--disable-gpu",
      "--disable-extensions",
      "--disable-background-networking",
      "--no-first-run",
      "--no-default-browser-check",
      // --- Kaynak disiplini (v0.14.3) -------------------------------------
      // Tarayıcı bir kazıyıcı: sekmeler, eklentiler, güncelleyiciler ve çoklu
      // renderer süreçleri gereksiz. Bu bayraklar profil başına süreç sayısını
      // ~20'den ~7'ye indirir; RAM'de tur başına ~1-1.5 GB kazanç.
      "--renderer-process-limit=1",   // tek renderer yeter (tek sekme geziliyor)
      "--process-per-site",           // aynı site için ayrı süreç açma
      "--disable-dev-shm-usage",      // paylaşımlı belleğe yüklenme
      "--disable-component-update",   // arka plan güncelleyici yok
      "--disable-sync",               // hesap eşitleme yok
      "--disable-default-apps",
      "--disable-client-side-phishing-detection",
      "--no-service-autorun",
      "--password-store=basic",
      "--js-flags=--max-old-space-size=384",  // renderer başına JS tavanı
      "--disable-features=EdgeStartupBoost,msEdgeIdentityExperience,"
        + "msImplicitSignin,EdgeCollections,msEdgeSplitScreen,EdgeShoppingAssistant",
      "--disable-blink-features=AutomationControlled",
      // GÜVENLİK: "--remote-allow-origins=*" BURADAN KALDIRILDI (v0.14.5).
      // O bayrak CDP'nin Origin kapısını tamamen açıyordu: tarayıcı açıkken
      // herhangi bir web sayfası ws://127.0.0.1:<port>/devtools/... adresine
      // bağlanıp sekmeyi okuyabiliyor/yönlendirebiliyordu. Ölçüldü: bayrakla
      // "Origin: https://evil.example" BAĞLANDI, bayraksız REDDEDİLDİ; buna
      // karşılık kendi istemcimiz (Origin başlığı göndermez) her iki durumda da
      // bağlanıyor. Yani bayrak güvenlik dışında hiçbir şey sağlamıyordu.
      "--lang=tr-TR",
      "--window-size=1365,900",
      "about:blank"
    ], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    this.child.stderr?.setEncoding("utf8");
    this.child.stderr?.on("data", (chunk) => {
      diagnostics = (diagnostics + String(chunk)).slice(-1200);
    });
    this.child.once("error", (error) => {
      spawnError = error.message;
    });
    this.child.once("exit", (code, signal) => {
      exitDescription = `\xE7\u0131k\u0131\u015F=${code ?? "?"}, sinyal=${signal ?? "yok"}`;
    });
    let version;
    for (let i = 0;i < 100; i++) {
      try {
        const port = parseDevToolsActivePort(readFileSync(activePortPath, "utf8"));
        if (port) {
          this.port = port;
          const response = await fetch(`http://127.0.0.1:${port}/json/version`);
          if (response.ok) {
            version = await response.json();
            break;
          }
        }
      } catch {}
      if (spawnError)
        break;
      await sleep(200);
    }
    if (!version || !this.port) {
      const detail = [modeLabel, spawnError, exitDescription, diagnostics.trim()].filter(Boolean).join(" \u2014 ");
      throw new EdgeLaunchError("Tarama i\xE7in Microsoft Edge a\xE7\u0131lamad\u0131.", detail);
    }
    const endpoint = `http://127.0.0.1:${this.port}`;
    const targets = await fetch(`${endpoint}/json/list`).then((r) => r.json());
    let target = targets.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
    if (!target) {
      target = await fetch(`${endpoint}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" }).then((r) => r.json());
    }
    this.page = await CdpPage.connect(target.webSocketDebuggerUrl);
    const realUserAgent = String(version["User-Agent"] || "").replaceAll("HeadlessChrome/", "Chrome/");
    if (realUserAgent) {
      await this.page.send("Network.setUserAgentOverride", {
        userAgent: realUserAgent,
        acceptLanguage: "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
        platform: "Windows"
      });
    }
  }
  async navigateWithRetry(url, options = {}) {
    try {
      await this.page.navigate(url, options);
    } catch (error) {
      if (!(error instanceof SourceBlocked))
        throw error;
      // Tek seferlik yumuşak tekrar: bot kontrolü sıklıkla geçicidir
      // (taze profil, anlık hız sınırı). Kalıcı engelde ikinci deneme de
      // düşer ve mağaza normal karantina akışına girer.
      await sleep(6000 + Math.random() * 6000);
      await this.page.navigate(url, options);
    }
  }
  async products(url, marketplace) {
    if (!this.page)
      throw new Error("Edge haz\u0131r de\u011Fil.");
    if (!this.warmed) {
      try {
        await this.page.navigate(MARKETPLACES[marketplace].baseUrl);
      } catch (error) {
        // Isınma turu en iyi çaba: ana sayfa taze profilde bot kontrolüne
        // takılabiliyor ama gerçek arama sayfası genelde açılıyor. Burada
        // durmak mağazayı haksız yere 6+ saat karantinaya alıyordu.
        if (!(error instanceof SourceBlocked))
          throw error;
        this.lastWarmupBlocked = true;
      }
      this.warmed = true;
      await sleep(1800 + Math.random() * 1800);
    }
    // Gömülü veri sunucu tarafında render edildiği için sayfa kaydırma
    // beklemesine gerek yok: hafif gezinme ile ~3-4 sn kazanılır.
    const definition = MARKETPLACES[marketplace];
    const hasEmbedded = Boolean(definition.embedded?.pick);
    // Birleşik mod: bazı mağazalarda gömülü veri sayfanın yalnızca ilk partisini
    // tutar (Hepsiburada'da 36 ürün, DOM'da 72+ kart). O mağazalarda kapsam
    // DOM'dan alınır ve gömülü veri yalnızca eksik alanları doldurur; bu yüzden
    // kaydırma kısayolu kullanılamaz.
    const mergeEmbedded = hasEmbedded && definition.embedded?.merge === true;
    await this.navigateWithRetry(url, { light: hasEmbedded && !mergeEmbedded });
    const expression0 = embeddedExpression(definition);
    // 1) Gömülü yapısal veri (varsa): hızlı, seçici kırılganlığı yok, marka verir.
    let embedded = hasEmbedded ? parseEmbedded(await this.page.evaluate(expression0), marketplace) : { products: [], source: "" };
    if (!mergeEmbedded && embedded.products.length >= 5) {
      this.lastSelector = `embedded:${embedded.source || "?"}`;
      this.lastSource = "embedded";
      return embedded.products;
    }
    // 2) DOM kazıma (yedek yol). Gömülü veri yoksa sayfa kaydırma gerekir.
    this.lastSource = "dom";
    if (hasEmbedded) {
      await this.page.evaluate("window.scrollTo(0, Math.max(document.body.scrollHeight * 0.45, 1800))");
      await sleep(2200 + Math.random() * 1200);
      embedded = parseEmbedded(await this.page.evaluate(expression0), marketplace);
      if (!mergeEmbedded && embedded.products.length >= 5) {
        this.lastSelector = `embedded:${embedded.source || "?"}`;
        this.lastSource = "embedded";
        return embedded.products;
      }
    }
    const expression = extractionExpression(definition);
    let extracted = parseExtraction(await this.page.evaluate(expression), marketplace);
    this.lastSelector = extracted.selector;
    let products = extracted.products;
    if (!products.length) {
      await this.page.evaluate("window.scrollTo(0, Math.max(document.body.scrollHeight * 0.45, 1800))");
      await sleep(2200 + Math.random() * 1200);
      extracted = parseExtraction(await this.page.evaluate(expression), marketplace);
      this.lastSelector = extracted.selector;
      products = extracted.products;
    }
    if (!products.length) {
      // DOM çöktü ama gömülü veri varsa onunla devam et: seçici kırılması
      // mağazayı komple düşürmesin.
      if (embedded.products.length) {
        this.lastSource = "embedded-fallback";
        this.lastSelector = `embedded:${embedded.source || "?"}`;
        return embedded.products;
      }
      const context = await this.page.evaluate(`JSON.stringify({
        title: document.title || "",
        url: location.href,
        text: (document.body?.innerText || "").replace(/\\s+/g, " ").slice(0, 260)
      })`);
      let detail = {};
      try {
        detail = JSON.parse(String(context || "{}"));
      } catch {}
      const summary = [detail.title, detail.text].filter(Boolean).join(" \u2014 ").slice(0, 320);
      throw new Error(`\xDCr\xFCn kart\u0131 bulunamad\u0131${summary ? ` (${summary})` : ""}.`);
    }
    if (mergeEmbedded) {
      // Kapsam DOM'dan, eksik alanlar gömülü veriden.
      const merged = mergeProductDetails(products, embedded.products);
      this.lastSource = "dom+embedded";
      return merged;
    }
    return products;
  }
  async verifiedPrice(url) {
    if (!this.page)
      throw new Error("Edge haz\u0131r de\u011Fil.");
    // SSRF kapısı: adres sayfadan geliyor, kendi pazaryerimiz olmalı.
    if (!productUrlAllowed(url, this.marketplace))
      throw new Error(`\xDCr\xFCn adresi bu pazaryerine ait de\u011Fil; atland\u0131.`);
    await this.page.navigate(url, { light: true });
    const serialized = await this.page.evaluate(DETAIL_PRICE_EXPRESSION);
    const candidates = JSON.parse(String(serialized || "[]"));
    for (const candidate of candidates) {
      const price = parsePrice(candidate);
      if (price)
        return price;
    }
    return null;
  }
  stop() {
    this.page?.close();
    this.page = null;
    this.stopChild();
    terminateScannerProcesses(this.dataDir);
  }
  stopChild() {
    if (this.child?.pid) {
      spawn("taskkill.exe", ["/PID", String(this.child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    }
    this.child = null;
  }
}
