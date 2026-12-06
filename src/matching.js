// DealRadar — pazaryerleri arası ürün eşleştirme.
//
// Amaç: aynı ürünün Trendyol / Hepsiburada / n11 / Amazon'daki ayrı kayıtlarını
// tanıyıp "bu ürün şurada %18 daha ucuz" diyebilmek. Tamamen yerel çalışır:
// dış servis, model/embedding yok — sadece başlık normalizasyonu, marka ve
// model kodu çıkarımı, token benzerliği ve fiyat bandı.
//
// Tasarım notları:
// - Renk ve adet AYIKLANMAZ, ayırt edici sinyal sayılır: "iPhone 15 128GB Siyah"
//   ile "... Beyaz" farklı üründür, fiyatları da farklıdır.
// - Aksesuar kelimeleri (kılıf, ekran koruyucu, stand) sert eleme sebebidir:
//   "Galaxy S24 Ultra" ile "Galaxy S24 Ultra Kılıfı" asla eşleşmemeli.
// - Marka uyuşmazlığı ve model kodu çatışması da sert elemedir.
// - Fiyat bandı 2.5 katı aşarsa (model kodu birebir değilse) eşleşme reddedilir.

/** Türkçe'ye duyarlı küçük harfe çevirme (I→ı, İ→i). */
export function trLower(value) {
  return String(value || "")
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .replace(/Ş/g, "ş")
    .replace(/Ğ/g, "ğ")
    .replace(/Ü/g, "ü")
    .replace(/Ö/g, "ö")
    .replace(/Ç/g, "ç")
    .toLowerCase();
}

/** Başlığı karşılaştırılabilir parçalara ayırır. */
export function tokenize(title) {
  const tokens = trLower(title)
    .replace(/[™®©]/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.trim());
  // "256 GB" ile "256GB" aynı şeyi anlatır. Pazaryerleri aynı ürünü iki türlü
  // yazdığı için birleştirilmezse jeton benzerliği haksız yere düşüyor ve
  // gerçek eşleşmeler (%42 skorla) reddediliyordu. Birleştirme, tek karakterli
  // sayılar ("8") elenmeden ÖNCE yapılmalı; yoksa "8 GB" bilgisi kayboluyor.
  const merged = [];
  for (let index = 0; index < tokens.length; index++) {
    const next = tokens[index + 1];
    if (/^\d+(?:[.,]\d+)?$/.test(tokens[index]) && next && UNIT_SUFFIXES.includes(next)) {
      merged.push(`${tokens[index]}${next}`);
      index += 1;
      continue;
    }
    merged.push(tokens[index]);
  }
  return merged.filter((token) => token.length > 1);
}

// Anlam taşımayan dolgu kelimeler: benzerliği şişirir, ayırt etmez.
const STOPWORDS = new Set([
  "ve", "ile", "için", "icin", "the", "and", "with", "for", "of",
  "adet", "adetli", "tane", "paket", "set", "takım", "takim",
  "yeni", "sıfır", "sifir", "orijinal", "orjinal", "türkiye", "turkiye",
  "garantili", "garantisi", "garanti", "ücretsiz", "ucretsiz", "kargo",
  "fırsat", "firsat", "indirim", "kampanya", "taksit", "hediye",
  "bedava", "ücretsiz", "ucretsiz", "ithal", "yerli", "üretim", "uretim",
  "özellikli", "ozellikli", "kaliteli", "profesyonel", "uyumlu",
  "nesil", "generation", "gen", "model", "renk", "renkli",
  "cm", "mm", "gr", "kg", "ml", "lt", "watt", "w", "v", "mah", "hz", "gb", "tb", "mb", "inch", "inç", "inc"
]);

// Aksesuar/parça kelimeleri: yalnızca GÜÇLÜ sinyaller. "ekran", "şarj", "kablo"
// gibi kelimeler gerçek ürün adlarında da geçtiği için (ekran kartı, hızlı şarj)
// listeye alınmadı; onları fiyat bandı kuralları yakalıyor.
const ACCESSORY_WORDS = new Set([
  "kılıf", "kilif", "kılıfı", "kilifi", "case", "cover",
  "koruyucu", "kırılmaz", "kirilmaz", "film",
  "stand", "standı", "standi", "tutucu", "askı", "aski",
  "çanta", "canta", "poşet", "poset", "yedeği", "yedegi", "parça", "parca",
  "haznesi", "hazne", "filtresi", "filtre", "bezi",
  "fırçası", "fircasi", "torbası", "torbasi", "mendili", "peçete", "pecete"
]);

// Ölçü birimleri: aynı birimde farklı değer → farklı SKU (128GB ≠ 256GB).
const UNIT_SUFFIXES = ["tb", "gb", "mb", "mah", "mhz", "ghz", "hz", "mm", "cm", "mp"];
const UNIT_PATTERN = new RegExp(`^(\\d+(?:[.,]\\d+)?)(${UNIT_SUFFIXES.join("|")})$`);

// Renk ve varyant sözcükleri: iki tarafta da varsa en az biri ortak olmalı.
const VARIANT_WORDS = new Set([
  "siyah", "beyaz", "mavi", "kırmızı", "kirmizi", "yeşil", "yesil", "sarı", "sari",
  "pembe", "mor", "turuncu", "gri", "lacivert", "bej", "kahverengi", "gümüş", "gumus",
  "altın", "altin", "şeffaf", "seffaf", "transparan", "rose", "gold", "silver",
  "midnight", "starlight", "titanium", "titanyum", "grafite", "grafit", "space"
]);

/**
 * Yaygın marka listesi. Başlığın ilk anlamlı kelimesi bu listede varsa marka
 * odur; yoksa ilk kelime marka sayılır (çoğu pazaryeri "Marka + model" yazar).
 */
const KNOWN_BRANDS = new Set([
  "apple", "samsung", "xiaomi", "huawei", "honor", "oppo", "vivo", "realme", "oneplus", "nokia",
  "lg", "sony", "philips", "panasonic", "toshiba", "sharp", "jvc", "pioneer", "canon", "nikon",
  "fujifilm", "olympus", "gopro", "dji", "insta360",
  "hp", "dell", "lenovo", "asus", "acer", "msi", "monster", "casper", "excalibur", "huawei",
  "toshiba", "fujitsu", "microsoft", "surface", "razer", "gigabyte", "asrock", "biostar",
  "intel", "amd", "nvidia", "qualcomm", "mediatek", "corsair", "kingston", "sandisk", "crucial",
  "seagate", "western", "wd", "toshiba", "transcend", "adata", "teamgroup", "gskill",
  "logitech", "razer", "steelseries", "hyperx", "corsair", "trust", "a4", "everest", "rampage",
  "gamepower", "fnatic", "inca", "frisby", "codegen", "snopy", "hadi", "klasse",
  "bosch", "siemens", "profilo", "arcelik", "arçelik", "beko", "vestel", "altus", "hotpoint",
  "whirlpool", "electrolux", "aeg", "miele", "grundig", "tefal", "arzum", "karaca", "fakir",
  "sinbo", "teknosa", "philips", "braun", "remington", "rowenta", "dyson", "radyance",
  "ikitelli", "yagmur", "murcell", "xiaomi", "robomaster",
  "nike", "adidas", "puma", "reebok", "under", "asics", "skechers", "new", "balance",
  "loreal", "nivea", "garnier", "maybelline", "essence", "flormar", "golden", "rose",
  "lego", "playmobil", "barbie", "hot", "wheels", "mattel", "hasbro", "funko",
  "cata", "erek", "vf", "mr", "di", "regal", "kumtel", "lera", "elexus", "tefal"
]);

const GENERIC_HEAD = new Set([
  "kablosuz", "bluetooth", "usb", "type", "hızlı", "hizli", "mini", "max", "plus",
  "pro", "ultra", "smart", "akıllı", "akilli", "dijital", "digital", "taşınabilir",
  "tasinabilir", "oyuncu", "gaming", "led", "rgb", "hd", "fhd", "uhd", "4k",
  "şarjlı", "sarjli", "elektrikli", "otomatik", "mekanik", "sessiz", "büyük", "buyuk",
  "küçük", "kucuk", "yeni", "çok", "cok", "tam", "süper", "super", "mega"
]);

/** Başlıktan markayı çıkarır (normalize edilmiş, yoksa boş dize). */
export function extractBrand(title) {
  const tokens = tokenize(title);
  for (const token of tokens) {
    if (STOPWORDS.has(token) || GENERIC_HEAD.has(token))
      continue;
    if (KNOWN_BRANDS.has(token))
      return canonicalBrand(token);
    // İlk anlamlı kelime marka kabul edilir; ama model kodu gibi görünüyorsa
    // (2+ rakam) marka değildir, devam et.
    if (/\d{2,}/.test(token))
      continue;
    if (token.length >= 3)
      return canonicalBrand(token);
  }
  return "";
}

const BRAND_ALIASES = new Map([
  ["msı", "msi"], ["msi", "msi"],
  ["asustek", "asus"], ["asus", "asus"],
  ["hewlett", "hp"], ["packard", "hp"],
  ["arçelik", "arcelik"], ["beks", "arcelik"],
  ["lg", "lg"], ["samsung", "samsung"], ["apple", "apple"],
  ["xiaomi", "xiaomi"], ["mi", "xiaomi"], ["redmi", "xiaomi"], ["poco", "xiaomi"],
  ["huawei", "huawei"], ["honor", "honor"], ["oppo", "oppo"], ["realme", "realme"],
  ["philips", "philips"], ["sony", "sony"], ["bosch", "bosch"], ["siemens", "siemens"],
  ["tefal", "tefal"], ["arzum", "arzum"], ["karaca", "karaca"], ["fakir", "fakir"],
  ["dyson", "dyson"], ["rowenta", "rowenta"], ["braun", "braun"],
  ["logitech", "logitech"], ["razer", "razer"], ["corsair", "corsair"],
  ["kingston", "kingston"], ["sandisk", "sandisk"], ["seagate", "seagate"]
]);

function canonicalBrand(token) {
  return BRAND_ALIASES.get(token) || token;
}

/** Model kodu gibi görünen jetonlar (ör. sm-a566, r50i, b650m, mxp63tu, 5070). */
export function modelCodes(title) {
  const codes = new Set();
  for (const token of tokenize(title)) {
    if (STOPWORDS.has(token))
      continue;
    // Kapasite jetonları (8gb, 256gb, 500mah) model kodu DEĞİLDİR. Sayılırsa
    // "SM-X710 128GB" ile "SM-X910 128GB" ortak "128gb" yüzünden eşleşiyordu.
    if (UNIT_PATTERN.test(token))
      continue;
    const digits = (token.match(/\d/g) || []).length;
    if (digits === 0)
      continue;
    // Salt sayı (fiyat/adet/stok) model kodu değildir; ama 3+ haneli model
    // numaraları (5070, 1000) olabilir. 1-2 haneli sayıları at.
    if (/^\d+$/.test(token) && token.length < 3)
      continue;
    if (token.length < 3)
      continue;
    codes.add(token);
  }
  return codes;
}

/** Karşılaştırma için anlamlı jeton kümesi. */
export function significantTokens(title) {
  const set = new Set();
  for (const token of tokenize(title)) {
    if (STOPWORDS.has(token))
      continue;
    if (token.length < 2)
      continue;
    set.add(token);
  }
  return set;
}

/**
 * Birim → değerler eşlemesi. Bir başlıkta aynı birim birden çok geçebilir
 * ("8 GB RAM 256 GB depolama"); tek değere indirgemek RAM'i depolama sanıp
 * gerçek eşleşmeleri "kapasite farkı" diye reddediyordu. Bu yüzden küme
 * tutulur: iki başlıkta ortak bir değer varsa çatışma yoktur.
 */
export function capacityMap(title) {
  const map = new Map();
  const add = (unit, value) => {
    if (!map.has(unit))
      map.set(unit, new Set());
    map.get(unit).add(value);
  };
  for (const token of tokenize(title)) {
    const match = UNIT_PATTERN.exec(token);
    if (match)
      add(match[2], Number(match[1].replace(",", ".")));
  }
  return map;
}

const intersection = (a, b) => {
  let n = 0;
  for (const item of a)
    if (b.has(item))
      n += 1;
  return n;
};

/** İki kümenin ortak elemanları (küçük kümeler için). */
const commonItems = (a, b) => {
  const out = [];
  for (const item of a)
    if (b.has(item))
      out.push(item);
  return out;
};

/**
 * Jeton kümesi benzerliği: kapsama (biri diğerinin alt kümesi mi) ve Jaccard
 * karışımı. Kapsama ağırlıklı, çünkü pazaryerleri aynı ürüne farklı miktarda
 * pazarlama metni ekliyor ("... 2024 Model Yeni Sezon" gibi).
 */
export function tokenSimilarity(a, b) {
  if (!a.size || !b.size)
    return 0;
  const inter = intersection(a, b);
  if (!inter)
    return 0;
  const subset = inter / Math.min(a.size, b.size);
  const jaccard = inter / (a.size + b.size - inter);
  return 0.55 * subset + 0.45 * jaccard;
}

/**
 * İki başlık+marka+model+fiyat kaydını karşılaştırır.
 * Dönen: { accepted, score, reason, signals }
 */
export function compareTitles(a, b) {
  const ta = significantTokens(a.title);
  const tb = significantTokens(b.title);
  if (!ta.size || !tb.size)
    return { accepted: false, score: 0, reason: "boş başlık" };

  // 1) Aksesuar çelişkisi: biri kılıf/parça, diğeri ürünün kendisi.
  const accA = [...ta].filter((token) => ACCESSORY_WORDS.has(token));
  const accB = [...tb].filter((token) => ACCESSORY_WORDS.has(token));
  if (accA.length !== accB.length || accA.some((token) => !tb.has(token)))
    return { accepted: false, score: 0, reason: "aksesuar/ürün farkı" };

  // 2) Varyant (renk, seri) çelişkisi: ikisinde de varsa ortak olmalı.
  const varA = [...ta].filter((token) => VARIANT_WORDS.has(token));
  const varB = [...tb].filter((token) => VARIANT_WORDS.has(token));
  if (varA.length && varB.length && !varA.some((token) => tb.has(token)))
    return { accepted: false, score: 0, reason: "renk/varyant farkı" };

  // 3) Marka
  const brandA = a.brand || extractBrand(a.title);
  const brandB = b.brand || extractBrand(b.title);
  let brandScore = 0.5;
  if (brandA && brandB) {
    if (brandA !== brandB)
      return { accepted: false, score: 0, reason: `marka farkı (${brandA}/${brandB})` };
    brandScore = 1;
  }

  // 4) Model kodu
  const modelA = modelCodes(a.title);
  const modelB = modelCodes(b.title);
  const modelInter = intersection(modelA, modelB);
  let modelScore;
  if (modelA.size && modelB.size) {
    if (!modelInter)
      return { accepted: false, score: 0, reason: "model kodu çatışması" };
    modelScore = 1;
  } else if (modelA.size || modelB.size) {
    modelScore = 0.55;
  } else {
    modelScore = 0.6;
  }

  // 4b) Kapasite/ölçü çatışması: 128GB ile 256GB asla aynı ürün değil.
  // Kümeler kesişse bile (iki başlıkta da 8GB RAM var) depolama farkı
  // kaçmamalı: bu yüzden büyük değer (depolama) ve — iki değer varsa —
  // küçük değer (RAM) ayrı ayrı karşılaştırılır.
  const capA = capacityMap(a.title);
  const capB = capacityMap(b.title);
  for (const [unit, valuesA] of capA) {
    const valuesB = capB.get(unit);
    if (!valuesB)
      continue;
    const listA = [...valuesA].sort((x, y) => y - x);
    const listB = [...valuesB].sort((x, y) => y - x);
    const conflict = listA[0] !== listB[0] || (listA.length > 1 && listB.length > 1 && listA[listA.length - 1] !== listB[listB.length - 1]);
    if (conflict)
      return { accepted: false, score: 0, reason: `kapasite farkı (${unit}: ${listA.join("/")} ≠ ${listB.join("/")})` };
  }

  // 5) Token benzerliği
  const token = tokenSimilarity(ta, tb);
  if (token < 0.45)
    return { accepted: false, score: token, reason: "başlıklar çok farklı" };

  // 6) Fiyat bandı
  // Harf içeren ortak model kodu (sm-x130, mxp63tu) güçlü kanıttır ve geniş
  // fiyat aralığını affettirebilir; salt sayısal kod ("15") affettirmez —
  // yoksa "iPhone 15" ile "iPhone 15 kılıfı" 400x fiyat farkıyla eşleşirdi.
  const distinctiveModel = commonItems(modelA, modelB).some((code) => /[a-z]/.test(code));
  let priceScore = 0.6;
  let ratio = null;
  if (a.price > 0 && b.price > 0) {
    ratio = Math.max(a.price, b.price) / Math.min(a.price, b.price);
    if (ratio <= 1.15) priceScore = 1;
    else if (ratio <= 1.5) priceScore = 0.85;
    else if (ratio <= 2.0) priceScore = 0.65;
    else priceScore = 0.3;
    // Üst sınır: ayırt edici model kodu olsa bile 4 katı aşan fark gerçek
    // değildir (yanlış fiyat okuma, farklı satıcı paketi, farklı ürün).
    const ceiling = distinctiveModel ? 4 : 2.5;
    if (ratio > ceiling)
      return { accepted: false, score: token, reason: `fiyat bandı çok geniş (${ratio.toFixed(1)}x)` };
  }

  const score = 0.55 * token + 0.2 * brandScore + 0.17 * modelScore + 0.08 * priceScore;
  const accepted = score >= 0.7;
  return {
    accepted,
    score: Math.round(score * 1000) / 1000,
    reason: accepted ? "eşleşti" : "eşik altı",
    signals: { token: Math.round(token * 1000) / 1000, brandScore, modelScore, priceScore, ratio }
  };
}

/**
 * Ürün listesini eşleşme gruplarına ayırır.
 * Girdi: [{ marketplace, externalId, title, url, price, imageUrl, brand }]
 * Dönen: [{ key, members:[...], cheapest, savingsPercent }]
 *
 * Performans: tüm çiftler taranmaz. Ters indeksle yalnızca en az 2 anlamlı
 * jetonu paylaşan çiftler karşılaştırılır (19.7k üründe ~saniyeler).
 */
export function groupProducts(products, options = {}) {
  const minPrice = Number(options.minPrice ?? 50);
  const minScore = Number(options.minScore ?? 0.7);
  const items = products
    .filter((item) => item.price > 0 && item.price >= minPrice)
    .map((item) => ({
      ...item,
      _tokens: significantTokens(item.title),
      _brand: item.brand || extractBrand(item.title)
    }));

  // Jeton → ürün indeksleri (ters indeks). Yalnızca NADİR jetonlar indekslenir:
  // "usb", "pro", "kulaklık" gibi binlerce üründe geçen jetonlar aday üretirse
  // çift sayısı patlıyor (20k üründe O(n²)). Nadir jeton = marka/model sözcüğü,
  // yani zaten ayırt edici olan.
  const df = new Map();
  for (const item of items) {
    for (const token of item._tokens)
      df.set(token, (df.get(token) || 0) + 1);
  }
  const maxDf = Number(options.maxDocumentFrequency ?? 40);
  const index = new Map();
  for (let i = 0; i < items.length; i++) {
    for (const token of items[i]._tokens) {
      if (token.length < 3)
        continue;
      const frequency = df.get(token) || 0;
      if (frequency < 2 || frequency > maxDf)
        continue;
      let list = index.get(token);
      if (!list) {
        list = [];
        index.set(token, list);
      }
      list.push(i);
    }
  }

  const shared = new Map(); // "i|j" → ortak nadir jeton sayısı
  for (const list of index.values()) {
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const key = `${list[x]}|${list[y]}`;
        shared.set(key, (shared.get(key) || 0) + 1);
      }
    }
  }

  // Aday çiftleri skora göre sırala, sonra AÇGÖZLÜ kümele. Union-find yerine
  // "küme tutarlılığı" kontrolü var: yeni üye, kümedeki HER üyeyle eşleşmek
  // zorunda. Yoksa A~B, B~C zincirinden A ile C hiç alakasızken aynı grup
  // oluyordu (ör. "Galaxy S25 Ultra" ile "Galaxy Tab A11").
  const pairs = [];
  for (const [key, count] of shared) {
    // 2+ nadir jeton ortak olmalı. Tek jeton yetmez: "apple" gibi marka
    // jetonu tek başına onlarca farklı ürünü birbirine bağlar.
    if (count < 2)
      continue;
    const [i, j] = key.split("|").map(Number);
    const result = compareTitles(items[i], items[j]);
    if (result.accepted && result.score >= minScore)
      pairs.push({ i, j, score: result.score });
  }
  pairs.sort((x, y) => y.score - x.score);

  const clusterOf = new Int32Array(items.length).fill(-1);
  const clusters = [];
  const maxClusterSize = Number(options.maxClusterSize ?? 6);
  const coherent = (indexes, candidate) => indexes.every((member) => {
    const result = compareTitles(items[member], items[candidate]);
    return result.accepted && result.score >= minScore;
  });

  for (const pair of pairs) {
    const left = clusterOf[pair.i];
    const right = clusterOf[pair.j];
    if (left === -1 && right === -1) {
      const id = clusters.push([pair.i, pair.j]) - 1;
      clusterOf[pair.i] = id;
      clusterOf[pair.j] = id;
      continue;
    }
    if (left !== -1 && right !== -1) {
      if (left === right)
        continue;
      const a = clusters[left];
      const b = clusters[right];
      if (a.length + b.length > maxClusterSize)
        continue;
      const mergeable = a.every((member) => coherent(b, member));
      if (!mergeable)
        continue;
      const keep = left < right ? left : right;
      const drop = keep === left ? right : left;
      // KRITIK: bazen keep === right, yani hedef dizi `b`'nin kendisi olur.
      // Dogrudan b uzerinde donup kendi icine push etmek SONSUZ DONGU yapar;
      // bu yuzden once kopya alinir.
      for (const member of b.slice()) {
        clusters[keep].push(member);
        clusterOf[member] = keep;
      }
      clusters[drop] = [];
      continue;
    }
    const target = left !== -1 ? clusters[left] : clusters[right];
    const candidate = left !== -1 ? pair.j : pair.i;
    if (target.length >= maxClusterSize)
      continue;
    if (!coherent(target, candidate))
      continue;
    target.push(candidate);
    clusterOf[candidate] = left !== -1 ? left : right;
  }

  const groups = [];
  for (const members of clusters) {
    if (members.length < 2)
      continue;
    const rows = members.map((index) => items[index]);
    if (new Set(rows.map((row) => row.marketplace)).size < 2)
      continue;
    // Mağaza başına yalnızca en ucuz kayıt gösterilir.
    const perMarket = new Map();
    for (const row of rows) {
      const existing = perMarket.get(row.marketplace);
      if (!existing || row.price < existing.price)
        perMarket.set(row.marketplace, row);
    }
    const offers = [...perMarket.values()].sort((x, y) => x.price - y.price);
    if (offers.length < 2)
      continue;

    // Fiyat aykırılığı denetimi. Bir pazaryeri yanlış fiyat verirse (bizim
    // başımıza geldi: Amazon'da fiyat kutusu boşken sayfadaki alakasız bir
    // fiyat okunuyordu) grup "%98 daha ucuz" gibi saçma bir iddia üretir.
    // Kendi fiyatını grubun medyanıyla karşılaştırıp şüphelileri işaretle.
    const medianOf = (values) => {
      const sorted = [...values].sort((x, y) => x - y);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    for (const offer of offers) {
      const others = offers.filter((other) => other !== offer).map((other) => other.price);
      const median = medianOf(others);
      offer.suspect = median > 0 && (offer.price < median / 3 || offer.price > median * 3);
    }
    const trustworthy = offers.filter((offer) => !offer.suspect);
    if (trustworthy.length < 2)
      continue;
    const basis = trustworthy;
    const cheapest = basis[0];
    const priciest = basis[basis.length - 1];
    if (!(cheapest.price > 0))
      continue;
    const savingsPercent = Math.round((priciest.price - cheapest.price) / priciest.price * 1000) / 10;
    groups.push({
      key: `${cheapest.marketplace}:${cheapest.externalId}`,
      title: cheapest.title,
      cheapest,
      confidence: "normal",
      offers: offers.map((offer) => ({
        marketplace: offer.marketplace,
        externalId: offer.externalId,
        title: offer.title,
        url: offer.url,
        price: offer.price,
        suspect: Boolean(offer.suspect),
        imageUrl: offer.imageUrl || null
      })),
      savingsPercent,
      savingsAmount: Math.round((priciest.price - cheapest.price) * 100) / 100
    });
  }

  groups.sort((a, b) => b.savingsPercent - a.savingsPercent);
  return { groups, stats: { products: items.length, pairsCompared: pairs.length, groups: groups.length } };
}
