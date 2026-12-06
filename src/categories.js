// DealRadar — ürün kategorisi sınıflandırıcı.
//
// Amaç: "sadece ekran kartlarını göster" gibi istekleri karşılayabilmek.
//
// Neden başlıktan? Pazaryerlerinin kategori alanı güvenilmez ve zaten
// kaydedilmiyor: aynı ürün farklı aramalarda çıkar, "elektronik" gibi geniş
// sayfalarda her şey karışır. Başlık ise satıcının ürünü tanımladığı yer ve
// 4 mağazada da benzer kalıplar kullanılıyor ("SAPPHIRE Nitro+ RX 9070 XT 16GB").
//
// Neden kural sırası değil de SKOR? Sıralı yaklaşımı canlı 46.687 üründe
// denedik ve kırıldı: "HP250 G10 i7 1355U 32GB 1TB SSD 15.6''" markası listede
// olmadığı için "işlemci"ye düştü, UPS'ler "güç kaynağı" sayıldı, "RTX 3050
// laptop" ekran kartı oldu. Skorda her sinyal puan verir, en yüksek toplam
// kazanır; tek bir kelime sonucu belirlemez.
//
// Üç katman:
//   1. AKSESUAR kapısı — "kılıf, ped, sünger, tutucu, kağıt, yedek" gibi
//      ürünün kendisi değil parçası olan başlıklar "diger"e yönelir.
//   2. Kap ürünler — laptop/tablet/telefon/hazır sistem, içindeki parçadan
//      (ekran kartı, işlemci) ÖNCE puanlanır ve eşitlikte öncelik kazanır.
//   3. Parçalar — ekran kartı, işlemci, anakart, ram, ssd, psu, kasa...
//
// Yeni mağaza/ürün tipi eklerken: anahtarı TAXONOMY'ye, sinyali SIGNALS'a ekle.
// Kalıplar normalize edilmiş başlıkta çalışır: "kulaklık" değil "kulaklik".

/** Arayüzde gösterilecek kategoriler; sıra arayüzdeki sıradır. */
export const TAXONOMY = [
  ["laptop", "Laptop"],
  ["masaustu", "Masaüstü / Hazır Sistem"],
  ["ekran-karti", "Ekran Kartı"],
  ["islemci", "İşlemci"],
  ["anakart", "Anakart"],
  ["ram", "RAM Bellek"],
  ["ssd", "SSD"],
  ["hard-disk", "Hard Disk"],
  ["power-supply", "Güç Kaynağı"],
  ["ups", "Kesintisiz Güç (UPS)"],
  ["kasa", "Kasa"],
  ["sogutucu", "Soğutucu / Fan"],
  ["monitor", "Monitör"],
  ["telefon", "Cep Telefonu"],
  ["tablet", "Tablet"],
  ["televizyon", "Televizyon"],
  ["kulaklik", "Kulaklık"],
  ["hoparlor", "Hoparlör / Ses"],
  ["klavye", "Klavye"],
  ["mouse", "Mouse"],
  ["konsol", "Oyun Konsolu"],
  ["akilli-saat", "Akıllı Saat"],
  ["kamera", "Kamera / Fotoğraf"],
  ["yazici", "Yazıcı / Tarayıcı"],
  ["ag", "Modem / Ağ"],
  ["projeksiyon", "Projeksiyon"],
  ["diger", "Diğer / Aksesuar"]
];

export const CATEGORY_LABELS = Object.fromEntries(TAXONOMY);

/** Türkçe + büyük/küçük harf normalizasyonu: "Ekran Kartı" → "ekran karti". */
export function normalizeTitle(title) {
  return String(title || "")
    .toLocaleLowerCase("tr")
    .replace(/ı/g, "i").replace(/İ/g, "i")
    .replace(/ş/g, "s").replace(/ğ/g, "g").replace(/ü/g, "u")
    .replace(/ö/g, "o").replace(/ç/g, "c").replace(/â/g, "a")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[-_/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// 1) Aksesuar kapısı
// ---------------------------------------------------------------------------
// Bu kelimeler tek başına kural değil: "kulaklık pedi" bir kulaklık değil,
// yedek parça. "Monitör tutucu kol" monitör değil, aksesuar.
// Uyumluluk ifadeleri: "MacBook Pro/Air Destekli Pivot Monitör" bir monitördür,
// "MacBook" kelimesi hedef cihazı anlatır. Aynı mantık iPad/iPhone için de geçerli.
const COMPATIBILITY = /\b(?:macbook|ipad|iphone|galaxy tab|laptop|notebook)\b.*\b(?:destekli|icin|uyumlu)\b|\b(?:destekli|uyumlu)\b.*\b(?:macbook|ipad|iphone)\b/;

const ACCESSORY = /\b(kilif|kilifi|kapak|ped|pedi|sunger|sungeri|kafa bandi|kafa band|kulak yastigi|tutucu|standi|aski|askisi|yedek|yedek parca|uyumlu|kaucuk|silikon|ekran koruyucu|cam koruyucu|adaptor|kablo|kablosu|sarj aleti|sarj kablosu|cevirici|donusturucu|hub|canta|cantasi|cantalari|kagit|kutu|kutusu|kizak|caddy|kapatici|kapagi|cover|gizleyici|koruyucu|aparat|aparati|destek aparati|rulo|etiket|toner|kartus|murekkep|yazici kafasi|temizleme kiti|bakim kiti|termal macun|mouse pad)\b/;

// ---------------------------------------------------------------------------
// 2) Sinyaller: [kategori, kalıp, ağırlık]
// ---------------------------------------------------------------------------
// Ağırlık: 3 = ürünü tanımlar, 2 = güçlü işaret, 1 = destekleyici.
const SIGNALS = [
  // ===== KAP ÜRÜNLER (içindeki parçadan önce) =====
  // Mobil işlemci son eki (U/H/HK/HX/P) laptop'ın en güvenilir işareti:
  // masaüstü işlemcileri böyle bitmez. "i7-1355U", "i9-14900HX", "Ryzen 7 7840U".
  ["laptop", /\b(?:i[3579]|core (?:ultra )?[3579]) \d{4,5}(?:u|h|hk|hx|p|hs|hq)\b/, 3],
  ["laptop", /\b(?:ryzen [3579]) \d{3,4}(?:u|h|hs|hx)\b/, 3],
  ["laptop", /\b(laptop|notebook|dizustu|macbook|chromebook|ultrabook)\b/, 3],
  ["laptop", /\b(thinkpad|thinkbook|ideapad|legion|loq|pavilion|victus|omen|envy|spectre|probook|elitebook|zenbook|vivobook|katana|predator|aspire|extensa|travelmate|inspiron|latitude|vostro|precision|machenike|excalibur|tulpar)\b/, 2],
  ["laptop", /\b(rog strix|tuf gaming|nitro ?(?:5|v|16|17)s?|swift|raider|stealth|vector|sword|pulse|cyborg|bravo|prestige)\b/, 2],
  ["laptop", /\b(freedos|windows 1[01] home|windows 1[01] pro|w11home|w11 pro|w1[01]home)\b/, 1],
  ["laptop", /\b\d{2}(?:\.\d)? ?(?:inc|"|'')/, 1],
  ["laptop", /\b(ddr[45]|lpddr[45]) ?\d{2} ?gb\b/, 0.5],

  // Hazır sistem / masaüstü
  ["masaustu", /\b(hazir sistem|oem seti|oem paket|all in one|oyuncu pc|gaming pc|masaustu bilgisayar|bilgisayar kasasi)\b/, 3],
  ["masaustu", /\b(masaustu)\b/, 2.5],
  ["masaustu", /\b(?:rx|gtx|rtx) \d{3,4}\b.*\b(?:ssd|hdd)\b.*\bgb ram\b/, 2],
  ["masaustu", /\b(?:i[3579]) \d{4,5}\b.*\b(?:rx|gtx|rtx) \d{3,4}\b/, 1.5],

  ["tablet", /\b(tablet|ipad|galaxy tab|matepad|tab s\d|tab a\d|lenovo tab)\b/, 3],

  ["telefon", /\b(iphone|cep telefonu|akilli telefon)\b/, 3],
  ["telefon", /\b(galaxy (?:s|a|z|note) ?\d{2}|redmi|poco [a-z0-9]|pixel \d|oneplus|realm[ei]|honor \d|magic \d)\b/, 2],

  ["konsol", /\b(playstation|ps ?[45]\b|xbox|nintendo|steam deck|dualsense|dualshock|oyun konsolu)\b/, 3],

  ["televizyon", /\b(televizyon|smart tv|android tv|google tv|led tv|qled|oled tv|uhd tv|4k tv)\b/, 3],
  ["televizyon", /\b\d{2} ?(?:inc|"|'')? ?\d{3} ?ekran\b/, 2.5],
  ["televizyon", /\b(uydu alicili|whaleos|tizen|webos)\b/, 2],

  ["monitor", /\b(monitor|gaming monitor|led monitor|ips monitor)\b/, 2.5],
  ["monitor", /\b\d{2}(?:\.\d)? ?(?:inc|"|'') ?(?:fhd|qhd|2k|4k|wqhd)\b/, 1],
  ["monitor", /\b(144|165|180|240|280|360) ?hz\b/, 0.5],

  ["akilli-saat", /\b(akilli saat|smart ?watch|apple watch|galaxy watch|mi band|amazfit|garmin|fenix|instinct|epix|huawei watch)\b/, 3],

  ["kamera", /\b(aksiyon kamera|action cam|dslr|aynasiz|mirrorless|fotograf makinesi|dijital kamera|gopro|instax)\b/, 3],
  ["kamera", /\b(ip kamera|guvenlik kamerasi|wifi kamera)\b/, 2.5],
  ["kamera", /\b(webcam)\b/, 2],

  // ===== BİLGİSAYAR PARÇALARI =====
  ["ekran-karti", /\b(ekran karti|grafik karti|graphics card)\b/, 3],
  ["ekran-karti", /\b(rtx|gtx) ?\d{3,4}\b/, 2.5],
  ["ekran-karti", /\b(rx) ?\d{3,4}\b/, 2],
  ["ekran-karti", /\b(gddr[567]|gpu|vram)\b/, 1.5],
  ["ekran-karti", /\b(sapphire|palit|gainward|zotac|powercolor|inno3d|xfx|colorful|manli)\b/, 2.5],
  ["ekran-karti", /\b(geforce|radeon)\b/, 1.5],

  ["islemci", /\b(islemci|processor)\b/, 3],
  ["islemci", /\b(ryzen [3579] \d{3,4}|core i[3579] \d{4,5}|core ultra \d \d{3}|threadripper|xeon|athlon)\b/, 2],
  ["islemci", /\b(lga ?\d{3,4}|am[45] soket|soket am[45])\b/, 1.5],

  ["anakart", /\b(anakart|motherboard|mainboard)\b/, 3],
  ["anakart", /\b(b\d{3}m?|x\d{3}e?|z\d{3}e?|a\d{3}m?|h\d{3}m?)\b.*\b(ddr[45]|matx|atx|itx)\b/, 2],
  ["anakart", /\b(matx|mini itx|micro atx)\b/, 1.5],

  ["ram", /\b(ram bellek|bellek)\b/, 2.5],
  ["ram", /\bddr[345]\b.*\b\d{3,4} ?mhz\b/, 2.5],
  ["ram", /\b(kingston|gskill|g skill|corsair|teamgroup|patriot|hyperx|goodram)\b.*\bddr[345]\b/, 2],

  ["ssd", /\b(ssd|nvme|solid state)\b/, 2.5],
  ["ssd", /\bm ?2\b.*\b\d{3,4} ?gb\b/, 1.5],
  ["ssd", /\b(samsung 9[789]0|wd black|wd blue|kingston nv|kc\d{4}|crucial p\d)\b/, 2],

  ["hard-disk", /\b(hard ?disk|hdd|harici disk|tasinabilir disk)\b/, 3],

  ["power-supply", /\b(guc kaynagi|power supply|psu)\b/, 3.5],
  ["power-supply", /\b(80 ?plus) ?(bronze|gold|platinum|titanium)?\b.*\b\d{3,4} ?w\b/, 2],
  ["power-supply", /\b\d{3,4} ?w\b.*\b(80 ?plus|moduler)\b/, 2],

  ["ups", /\b(kesintisiz guc|ups|line interactive|online ups)\b/, 3],
  ["ups", /\bkesintisiz\b/, 2],
  ["ups", /\b\d{3,4} ?va\b/, 2.5],

  ["kasa", /\b(bilgisayar kasasi|mid ?tower|full ?tower|micro ?atx kasa|atx kasa|itx kasa|gaming kasa)\b/, 3],
  ["kasa", /\b(kasa)\b.*\b(cam panel|rgb fan|mesh|atx)\b/, 2],

  ["sogutucu", /\b(sogutucu|cpu fan|sivi sogutma|aio|radiator|islemci fani)\b/, 2.5],
  ["sogutucu", /\b(noctua|thermalright|arctic freezer|deepcool|be quiet|cooler master)\b/, 1.5],

  // ===== ÇEVRE BİRİMLERİ =====
  ["kulaklik", /\b(kulaklik|kulak ici|headphone|headset|earbud|tws|airpods|in ear)\b/, 3],
  ["kulaklik", /\b(blackshark|arctis|hyperx cloud|kraken|quietcomfort|wh ?1000xm)\b/, 2],

  ["hoparlor", /\b(hoparlor|speaker|soundbar|ses sistemi|subwoofer|ses bombasi|parti hoparloru)\b/, 3],

  ["klavye", /\b(klavye|keyboard|mekanik klavye|membran klavye)\b/, 3],
  ["klavye", /\b(red switch|blue switch|brown switch|hot ?swap|tkl)\b/, 1.5],

  ["mouse", /\b(mouse|mause|gaming mouse|optik mouse|kablosuz mouse)\b/, 3],
  ["mouse", /\bdpi\b.*\b(mouse|sensor)\b/, 1.5],

  ["projeksiyon", /\b(projeksiyon|projector|beam project|sinema makinesi)\b/, 3],

  ["yazici", /\b(yazici|printer|tarayici|scanner|tankli yazici|multifonksiyon|fotokopi)\b/, 3],
  ["yazici", /\b(lazer yazici|inkjet|termal yazici|etiket yazici)\b/, 2.5],

  ["ag", /\b(modem|router|access point|mesh wifi|wifi 6|wifi 7|repeater|nas depolama|unifi)\b/, 2.5],
  ["ag", /\b(archer|deco|orbi|kablosuz router|wifi router)\b/, 2],
  ["ag", /\bswitch \d{1,2} ?port\b/, 2]
];

/**
 * Eşitlikte öncelik: kap ürünler (laptop, masaüstü) ve daha "somut"
 * kategoriler öne geçsin. "RTX 5060 laptop" 5.5'e 5.5 berabere kalırsa
 * doğru cevap laptop.
 */
const CATEGORY_PRIORITY = {
  laptop: 0.9, masaustu: 0.85, tablet: 0.8, telefon: 0.8,
  konsol: 0.7, televizyon: 0.6, monitor: 0.55,
  "ekran-karti": 0.5, islemci: 0.45, anakart: 0.4, ram: 0.35,
  ssd: 0.3, "hard-disk": 0.3, "power-supply": 0.3, ups: 0.3,
  kasa: 0.25, sogutucu: 0.2, kulaklik: 0.2, hoparlor: 0.15,
  klavye: 0.15, mouse: 0.15, "akilli-saat": 0.15, kamera: 0.15,
  yazici: 0.15, ag: 0.1, projeksiyon: 0.1
};

export const CLASSIFIER_THRESHOLD = 2;

// ---------------------------------------------------------------------------
// Kuyruk kuralı: Türkçe pazaryeri başlıklarında ürün tipi genelde SONDA yazar
// ---------------------------------------------------------------------------
// "BenQ MA320U ... MacBook Pro/Air Destekli Pivot Monitör" başlığı "macbook"
// kelimesi yüzünden laptop sayılıyordu; oysa son kelime ürünün ne olduğunu
// söylüyor. Son beş kelimede bir tip adı geçiyorsa o kategoriye ek puan verilir.
// Anahtarlar normalize edilmiş metinle eşleşir ("monitör" → "monitor"),
// bu yüzden yalnızca ASCII biçimler yazılır.
const TAIL_TYPES = {
  monitor: "monitor", monitoru: "monitor",
  televizyon: "televizyon", tv: "televizyon",
  laptop: "laptop", notebook: "laptop",
  tablet: "tablet", telefon: "telefon", telefonu: "telefon",
  kulaklik: "kulaklik",
  hoparlor: "hoparlor",
  klavye: "klavye", klavyesi: "klavye",
  mouse: "mouse", mause: "mouse", mousesi: "mouse",
  yazici: "yazici", yazicisi: "yazici",
  projeksiyon: "projeksiyon",
  konsol: "konsol", konsolu: "konsol",
  kamera: "kamera", fotograf: "kamera",
  ssd: "ssd", ram: "ram", anakart: "anakart", islemci: "islemci",
  disk: "hard-disk", diski: "hard-disk", harddisk: "hard-disk", hardisk: "hard-disk",
  kaynagi: "power-supply", kaynagiyla: "power-supply",
  kasa: "kasa", kasasi: "kasa",
  sogutucu: "sogutucu", sogutma: "sogutucu",
  power: "power-supply", psu: "power-supply",
  ups: "ups", router: "ag", modem: "ag",
  saat: "akilli-saat", watch: "akilli-saat"
};

const TAIL_BONUS = 4;

function tailCategory(text) {
  const words = text.split(" ").slice(-5);
  for (let i = words.length - 1; i >= 0; i--) {
    const category = TAIL_TYPES[words[i]];
    if (category)
      return category;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sistem kapısı: "bu başlık bir BİLGİSAYAR, parçası değil"
// ---------------------------------------------------------------------------
// Canlı veride en sık hata buydu: "GM Hydra RX580 Ryzen 5 5500 16GB 512GB
// NVMe" bir hazır sistem ama "ekran kartı" sayılıyordu, çünkü RX580 + işlemci
// + SSD kelimeleri geçiyor. Çözüm: RAM miktarı VE depolama miktarı birlikte
// geçiyorsa bu bir tam sistemdir; parça kategorileri bastırılır.
// RAM miktarı çoğu zaman "RAM" kelimesi olmadan yazılıyor: "4 Gb 128 Gb Ssd".
// Bu yüzden iki farklı GB miktarı (biri depolama, biri bellek) yeterli sayılır.
const HAS_RAM_AMOUNT = /\b\d{1,2} ?gb/;
const HAS_STORAGE_AMOUNT = /\b(?:\d{3,4} ?gb|\d ?tb) ?(?:m\.?2|nvme|ssd|hdd|sata)/;
const HAS_SCREEN = /\b(?:1[0-9]|2[0-9]|3[1-2])(?:\.\d)? ?(?:inc|"|'')/;
// Tam sistem olduğunu kesinleştiren ifadeler. Sondaki ekleri (bilgisayarı,
// bilgisayarım) yakalamak için bazıları \b ile kapatılmadı.
const BOXED_SYSTEM = /\b(hazir sistem|oem seti|oem set|oem paket|all in one|oyuncu pc|gaming pc|oyuncu bilgisayar|ofis pc|ofis bilgisayar|is istasyonu|mini pc|masaustu bilgisayar|bilgisayar kasasi)/;

/** Başlık bir tam sistem mi (laptop/masaüstü/AIO)? */
export function looksLikeSystem(title) {
  const text = normalizeTitle(title);
  if (BOXED_SYSTEM.test(text))
    return true;
  return HAS_RAM_AMOUNT.test(text) && HAS_STORAGE_AMOUNT.test(text);
}

/** Sistem başlığında laptop mu masaüstü mü? */
function classifySystem(title) {
  const text = normalizeTitle(title);
  const laptopish =
    /\b(laptop|notebook|dizustu|macbook|chromebook|ultrabook)\b/.test(text) ||
    // Mobil işlemci son eki. "i7-1355U", "i9-14900HX", "Ryzen 7 7840U",
    // ayrıca Intel'in yeni adlandırması "Core 7 230H" (3 haneli).
    /\b(?:i[3579]|core (?:ultra )?[3579]) ?\d{3,5}(?:u|h|hk|hx|p|hs|hq)\b/.test(text) ||
    /\b(?:ryzen [3579]) ?\d{3,4}(?:u|h|hs|hx)\b/.test(text) ||
    // Celeron/Pentium mobil (N4020, N100) — hep laptop/AIO.
    /\b(?:celeron|pentium) ?n\d{3,4}\b/.test(text) ||
    /\b(thinkpad|thinkbook|ideapad|legion|loq|pavilion|victus|omen|envy|spectre|probook|elitebook|zenbook|vivobook|katana|predator|aspire|extensa|travelmate|inspiron|latitude|vostro|precision|machenike|excalibur|tulpar|abra)\b/.test(text) ||
    /\b(rog strix|tuf gaming|nitro ?(?:5|v|16|17)s?|swift|raider|stealth|vector|sword|pulse|cyborg|bravo|prestige)\b/.test(text) ||
    // Ekran boyutu + sistem donanımı = taşınabilir ya da AIO; ikisi de
    // masaüstü kasası değil, ayrı kategori yok, laptop'a yazıyoruz.
    (HAS_SCREEN.test(text) && !/\b(masaustu|mid ?tower|full ?tower|atx kasa|oyuncu pc)\b/.test(text));
  return laptopish ? "laptop" : "masaustu";
}

/** Kategori → puan haritası. Testler ve hata ayıklama için dışa açık. */
export function scoreTitle(title) {
  const text = normalizeTitle(title);
  const scores = new Map();
  if (!text)
    return scores;
  const accessory = ACCESSORY.test(text) || COMPATIBILITY.test(text);
  for (const [category, pattern, weight] of SIGNALS) {
    if (!pattern.test(text))
      continue;
    // Aksesuar başlığı kendi kategorisine tam puan kazanmasın: "kulaklık pedi"
    // bir kulaklık değil. Sıfırlamıyoruz, kırpıyoruz — "kablolu kulaklık"
    // gibi gerçek ürünler hâlâ kazanabilsin.
    scores.set(category, (scores.get(category) || 0) + (accessory ? weight * 0.35 : weight));
  }
  return scores;
}

/** Başlıktan kategori. Eşik altında kalırsa "diger". */
export function classifyTitle(title) {
  // Sistem kapısı ilk sırada: laptop/masaüstü başlıkları içlerindeki
  // parçalardan (ekran kartı, işlemci, SSD) önce gelir.
  if (looksLikeSystem(title))
    return classifySystem(title);

  const text = normalizeTitle(title);
  // "UPS ... Modem" gibi başlıklarda son kelime hedef cihazı anlatır; cihaz
  // adı (ups) + kesintisiz/VA birlikte geçiyorsa kategori kesindir.
  if (/\bups\b/.test(text) && /\bkesintisiz\b|\b\d{3,4} ?va\b/.test(text))
    return "ups";
  const accessory = ACCESSORY.test(text) || COMPATIBILITY.test(text);
  const scores = scoreTitle(title);
  // Ürün tipi sonda yazılıyorsa o kategoriye ek puan ("... Pivot Monitör").
  // Aksesuar başlıklarında uygulanmaz: "Monitör Tutucu"da tip kelimesi sonda
  // geçse de bu bir monitör değil.
  const tail = accessory ? null : tailCategory(text);
  if (tail)
    scores.set(tail, (scores.get(tail) || 0) + TAIL_BONUS);
  let best = "diger";
  let bestScore = 0;
  for (const [category, score] of scores) {
    const weighted = score + (CATEGORY_PRIORITY[category] || 0);
    if (weighted > bestScore) {
      bestScore = weighted;
      best = category;
    }
  }
  // Aksesuar başlıklarında eşik daha yüksek: "Ekran Kartı Tutucu" içinde
  // "ekran kartı" geçtiği için düşük eşikle karta dönüşüyordu. Gerçek ürün
  // (ör. "kablolu kulaklık") bu eşiği yine aşar, parça aşamaz.
  const threshold = accessory ? 3.5 : CLASSIFIER_THRESHOLD;
  return bestScore >= threshold ? best : "diger";
}

/**
 * Ürün kategorisi: başlık sınıflandırması, "diger" ise kaynak tarama
 * kategorisi (ör. "arama-ekran-karti"), o da yoksa "diger".
 *
 * Kaynak kategori ikinci sırada çünkü geniş sayfalar ("elektronik")
 * her şeyi içeriyor; yalnızca başlık hiçbir şey söylemediğinde işe yarar.
 */
export function classifyProduct(product, seedKey) {
  const fromTitle = classifyTitle(product?.title);
  if (fromTitle !== "diger")
    return fromTitle;
  const seed = String(seedKey || "").replace(/^(arama|genel)-/, "");
  if (seed && CATEGORY_LABELS[seed] && seed !== "diger")
    return seed;
  return "diger";
}
