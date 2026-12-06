# DealRadar

**Türkiye'deki e-ticaret sitelerinde gerçek indirimi bulan, fiyat takipçisi.**
Trendyol, Hepsiburada, n11 ve Amazon TR'yi tarar; tıklatan "indirim"lerin
sahte olup olmadığını doğrular ve sadece gerçek düşüşlerde haber verir.

Tamamen yerel çalışır: verileriniz hiçbir sunucuya gitmez, hesap
oluşturmanız gerekmez, abonelik yoktur. Tek ağ bağlantısı pazaryerlerinin
kendi genel sayfalarınadır.

- **238 regresyon testi** ile doğrulanmış, tek dosya Windows uygulamasına derlenebilir
- **Gerçek fiyat geçmişi** tutar — "yükseltip indirim gibi göster" oyununu yakalar
- **Telegram bildirimi** ile istediğiniz ürün fiyata düşünce anında haber
- **Tarayıcı otomasyonu yerel makinede** çalışır, bulut tarayıcı kullanmaz
- **GitHub Actions'a bağımlı değil**, internet bağlantısı dışında hiçbir servis gerekmez

> Fiyat takibi, indirim doğrulama, e-ticaret fırsatı, Trendyol/Hepsiburada/n11/Amazon
> karşılaştırma — hepsi tek yerde, reklamsız ve gizlilik odaklı.

## Hızlı başlangıç

```bash
bun install          # (tek geliştirme bağımlılığı: linkedom — testler için)
bun start            # geliştirme modunda çalıştır
bun run self-test    # programın kendi doğrulama testleri (veritabanı/fırsat kuralları)
bun test             # regresyon testleri (kaydedilmiş gerçek sayfa parçaları)
bun run fixtures     # test parçalarını canlı sayfalardan yenile (Edge açar, ~1 dk)
bun run build        # dist/DealRadar.exe üret (tek dosya)
```

Gereksinim: **Bun ≥ 1.1** (`https://bun.sh`)

---

## Proje yapısı

```
DealRadar-Source/
├── assets/                     # gömülecek ikili dosyalar
│   ├── neutralino-native.exe   # yerel pencere bileşeni (1.7 MB)
│   ├── resources.neu           # başlangıç ekranı paketi (58 KB)
│   └── DealRadar.ico
├── src/
│   ├── index.js         ★ giriş noktası, self-test, tek-örnek kilidi
│   ├── server.js        ★ HTTP sunucusu (127.0.0.1) ve App sınıfı
│   ├── scanner.js       ★ Edge + CDP tarama motoru, engel tespiti, backoff
│   ├── marketplaces.js  ★ pazaryeri tanımları, SELECTOR'LAR, fiyat ayrıştırma
│   ├── matching.js      ★ mağazalar arası ürün eşleştirme (başlık/marka/model/fiyat)
│   ├── database.js      ★ SQLite veri katmanı
│   ├── schema.js        ★ SQL şeması (tek kaynak)
│   ├── settings.js      ★ ayarlar, doğrulama, config.json
│   ├── native-ui.js     ★ yerel pencere başlatma
│   └── web/
│       ├── ui.html      ★ arayüz (tam HTML + CSS + JS)
│       └── logo.svg
├── probe/                      # tanı ve fixture toplama araçları
│   ├── probe.js                # tek URL'yi gerçek tarayıcıyla zamanlar
│   ├── capture-fixtures.js      # regresyon test parçalarını canlıdan toplar
│   └── health-check.js         # sağlık alarmını taramasız doğrular
├── test/
│   ├── fixtures/               # kaydedilmiş GERÇEK sayfa parçaları + beklenen çıktı
│   ├── helpers/dom.js          # sahte DOM (linkedom) üzerinde ifade çalıştırıcı
│   ├── marketplaces.test.js    # ürün/fiyat ayıklama + HB gömülü veri birleştirme
│   ├── matching.test.js        # mağazalar arası eşleştirme
│   ├── settings.test.js        # ayar kırpma + paralel tarama gruplaması
│   ├── notify.test.js          # bildirim metni + tekrar bildirim kapısı
│   ├── ui-sort.test.js         # ui.html sıralama çözümleyicileri (dosyadan çıkarılır)
│   └── scanner.test.js         # engel tespiti ve "devam et" geçiş sayfası
├── dist/                       # derleme çıktısı
└── package.json
```

★ = uygulamaya ait kod. Gömülü XML kütüphaneleri ve kullanılmayan
`@opentray/ext-webview` katmanı **çıkarıldı** (orijinalde ~9.000 satır ölü kod).

---

## Neyi nerede değiştirirsin

| İstek | Dosya |
|---|---|
| Bir pazaryeri tasarım değiştirdi, fiyat gelmiyor | `src/marketplaces.js` → `MARKETPLACES.<site>.selectors` |
| İndirim eşiği / tarama aralığı / tavan değerler | `src/settings.js` → `DEFAULT_SETTINGS` |
| Aramaya yeni kategori eklemek | `src/marketplaces.js` → `ELECTRONICS_TOPICS` |
| Yeni pazaryeri desteği | `src/marketplaces.js` + `src/scanner.js` |
| Arayüz (sekme, tablo, grafik) | `src/web/ui.html` |
| Veritabanına tablo/kolon eklemek | `src/schema.js` (migration gerekir) |
| Fırsat doğrulama mantığı | `src/database.js` → `recordProduct` / `recomputeDeals` |
| Engel algılama imzaları | `src/scanner.js` → `blocked` dizisi |
| Fırsatın "doğrulanmış" sayılma eşiği | `src/settings.js` → `maturityMinObservations` / `maturityMinSpanHours` |
| Oynaklık testi eşiği | `src/settings.js` → `volatilityZMin` |
| Sıcak takip yoğunluğu | `src/settings.js` → `hotSweepBudget` |
| Yeni dip / mağaza kayması mantığı | `src/database.js` → `lowestPriceSignal` / `marketplaceDrift` |
| Aynı ürünü mağazalar arası eşleştirme | `src/matching.js` → `compareTitles` / `groupProducts` |
| Telegram bildirim politikası | `src/server.js` → `shouldNotify` |
| API erişim kapısı | `src/server.js` → `sameOrigin` / `authorized` |

---

## Mimari

```
DealRadar.exe
  ↓ Bun runtime
  ↓ gömülü varlıkları %LOCALAPPDATA%\DealRadar\ altına açar
  ↓
Bun.serve(127.0.0.1, port: 0)      ← rastgele port, dışarıdan erişilemez
  ↓
Neutralino penceresi → http://127.0.0.1:<port>/
  ↓
Edge (headless) + CDP → pazaryerlerini gez
  ↓
SQLite (prices.sqlite3) → fırsat doğrula → İndirimler
```

### Veri akışı

1. Her pazaryeri **ayrı Edge profili** ile taranır (çerez izolasyonu)
2. Kategori sayfaları sırayla gezilir, kaldığı yer `crawl_state`'te tutulur
3. Ürün kartlarından başlık/fiyat/URL çıkarılır (`selectors`)
4. Fiyatlar `price_observations`'a yazılır
5. **Sıcak takip**: aynı motor kapatılmadan, az ölçümlü ürünlerin ürün sayfası
   tek tek okunur ve fiyat geçmişi derinleştirilir
6. Fırsat, aşağıdaki doğrulama modelinden geçirilir
7. Eşiği geçen ve makul olan fırsatlar `local_deals`'a düşer

### İki katmanlı tarama

Tek katmanlı tarama (yalnızca kategori sayfaları) her ürünü saatler sonra
tekrar görür; bu yüzden "kendi geçmişimize dayanan indirim" hiç tetiklenmez.
Bu yüzden tarama iki katmana ayrıldı:

| Katman | Ne yapar | Maliyet |
|---|---|---|
| Kategori taraması | Yeni ürün keşfi, geniş kapsam | Sayfa başına ~4 sn |
| **Sıcak takip** | Az ölçümlü ürünlerin ürün sayfasını okur, geçmişi derinleştirir | Ürün başına ~2-3 sn |

Sıcak takip önceliği: izlenen ürünler → en az ölçümlü ürünler → en yeni görülenler.
Son 1 saatte okunmuş ürünler atlanır. `hotSweepBudget` ile mağaza başına ürün
sayısı ayarlanır (0 = kapalı). Ürün sayfası okuması `navigate(..., {light:true})`
ile yapılır: sayfa kaydırma beklemesi atlanır, JSON-LD fiyatı ilk HTML'den okunur.

### Fırsat doğrulama modeli

`evaluate()` üç ayrı yoldan fırsat üretir ve her birini etiketler:

| `evidence` | Referans | Ne zaman |
|---|---|---|
| `history` | Kendi 30 günlük medyanımız | Yeterli ölçüm varsa |
| `marketplace` | Pazaryerinin "eski fiyat" beyanı | Kendi geçmişimiz yoksa |
| `lowest` | 90 günün en düşüğü | Fiyat, eski dip fiyatın altına indiyse |

**Olgunluk kapısı (`provisional`).** Kendi geçmişimize dayanan bir fırsat,
`maturityMinObservations` (varsayılan 3) ölçüm ve `maturityMinSpanHours`
(varsayılan 12 saat) geçmiş birikmeden **doğrulanmış sayılmaz**. Bu kayıtlar
`local_deals.provisional = 1` olarak saklanır, arayüzde "Erken sinyal" rozetiyle
görünür ve varsayılan olarak Telegram'a **gitmez**.

**Oynaklık testi (MAD).** Düşüş, geçmişin normal dalgalanmasının en az
`volatilityZMin` (varsayılan 3) katı olmalı:

```
z = (medyan − güncel fiyat) / (1.4826 × MAD)
```

Sürekli 3.000–5.000 TL arasında salınan bir üründe %37'lik düşüş artık indirim
sayılmaz; medyan mutlak sapma bunu yakalar.

**Mağaza geneli kayma.** `marketplaceDrift()` son 24 saatte gözlenen fiyatları
bu ürünlerin önceki haftaki fiyatlarıyla karşılaştırır (medyan %). Mağaza çapında
%5'ten büyük bir düşüş varsa bildirime "kısmen piyasa etkisi" notu eklenir.
En az 3 ürün gerekir; yoksa `null` döner — tek üründen piyasa yorumu çıkarılmaz.

**Bildirim politikası.**

| Durum | Ayar | Varsayılan |
|---|---|---|
| Pazaryeri beyanı indirimler | `notifyMarketplaceDeals` | açık |
| Erken sinyaller (olgunlaşmamış) | `notifyProvisional` | kapalı |
| Olgun ve doğrulanmış | — | her zaman gider |

### İzleme listesi bildirimi

Hedef fiyata ulaşan ürün için Telegram'a mesaj gider. Tekrar bildirim koruması:
son bildirimden `12 saat` geçmediyse **ve** fiyat önceki bildirilen fiyatın
%1 altına inmediyse atlanır (`watch_alerts` tablosu). Hedef o an zaten
sağlanıyorsa ürün izlemeye alındığı anda bildirim gider.


### Engel koruması

- 12+ imza ile CAPTCHA/engel sayfası tespiti
- Tespit edilirse o pazaryeri **üstel geri çekilme** ile duraklatılır:
  `6 saat → 12 → 24 → 48` (tavan 48)
- Duraklama `source_health.paused_until` alanında saklanır
- CAPTCHA **çözülmez** — sadece geri çekilinir
- **Isınma turu en iyi çabadır:** ana sayfa ziyareti engellenirse tarama
  durdurulmaz, gerçek arama sayfasına geçilir. Taze profilde Amazon ana
  sayfası sık sık bot kontrolüne düşüyordu ve mağaza haksız yere saatlerce
  karantinaya alınıyordu.
- **Tek dugmeli "devam et" gecis sayfasi** (Amazon'un
  *"alışverişe devam etmek için"* ara sayfası) engel sayılmaz: dugmeye
  basılır, sonuç hâlâ engelse gerçek engel kabul edilir.
- **Tek seferlik yumuşak tekrar:** arama sayfası engellenirse 6-12 sn
  beklenip bir kez daha denenir. Kalıcı engelde ikinci deneme de düşer ve
  normal karantina akışı işler.

**Ağ hataları karantina açmaz.** İnternet yoğunken (örneğin başka bir
bilgisayarda Steam indirmesi çalışırken) alınan `net::ERR_*` hataları,
DNS/soket hataları ve zaman aşımı mesajları mağazayı karantinaya **almaz**;
sadece loglanır ve sonraki turda yeniden denenir. Karantina yalnızca gerçek
engel (CAPTCHA / 403 / 429) ve site içeriği değişikliği için açılır.

> Not: Bu ayrım yapılırken `toLocaleLowerCase("tr-TR")` **kullanılmamalıdır** —
> Türkçe yerel ayarda ASCII `I` harfi noktasız `ı` olur ve
> `net::ERR_INTERNET_DISCONNECTED` gibi Chrome hata kodları hiç eşleşmez.


### Gömülü kaynak (birincil yol)

Pazaryerleri arama sonuçlarını sayfaya **yapısal veri** olarak gömüyor. Program
önce bunu okur, olmazsa DOM'a düşer:

| Pazaryeri | Kaynak | Durum |
|---|---|---|
| Trendyol | `window.__single-search-result__PROPS.data.products` | ✅ birincil |
| n11 | `window.model.searchResults` | ✅ birincil |
| Hepsiburada | `#reduxStore` fragmanları (dağınık) | ❌ DOM kullanılıyor |
| Amazon | yok | ❌ DOM kullanılıyor |

Ölçülen fayda:

- **Hız:** sayfa başına ~2 sn (DOM yolu ~5-6 sn) — kaydırma beklemesi gerekmiyor
- **Doğruluk:** n11'de DOM 52 ürün veriyordu ama fiyatlar taksit metninden
  geliyordu (`10,00 TL` gibi). Gömülü kaynak 20 ürün ve **doğru** fiyat veriyor.
- **Kimlik:** `brand` ve `sku` alanları %100 dolu — ürün eşleştirme buna dayanır
- **Seçici kırılganlığı yok:** sınıf adı değişse de veri yerinde kalır

Hepsiburada'da `searchState.searchProductArray` boş geliyor, gerçek liste
`voltranState.fragmentsMap` içine parça parça dağıtılmış; DOM yolu 72 ürün
verdiği için gömülü kaynağa geçirmek kazanç sağlamıyor.

### Kendini onaran seçiciler (yedek yol)

Kart seçicisi listesinin **tamamı** denenir ve en çok geçerli kart
(link + başlık + fiyat) döndüren kazanır. Bir pazaryeri sınıf adını
değiştirdiğinde tarama ölmez; kazanan seçici `dealradar.log`'a yazılır:

```
hepsiburada: kart seçicisi beklenenden farklı, kazanan "div[class*='productCardRoot']".
```

Birincil seçici 5'ten az geçerli kart bulursa **bağlantı tabanlı yedek tarama**
devreye girer (link üzerinden kart kapsayıcısı tahmini + fiyat metni çıkarımı).
Bu yedek artık yalnızca n11 için değil, **her pazaryeri** için çalışır.



---

## Yerel API güvenliği

Sunucu `127.0.0.1` üzerinde rastgele bir portta dinler ve **artık tamamen kapalıdır**:

- Her açılışta 256 bit rastgele oturum token'ı üretilir, arayüz HTML'ine gömülür
  ve her API isteğinde `x-dealradar-token` başlığıyla geri gönderilir.
  Karşılaştırma sabit zamanlıdır (`crypto.timingSafeEqual`).
- Joker CORS başlığı (`access-control-allow-origin: *`) **kaldırıldı**. Önceden
  ziyaret ettiğin herhangi bir web sayfası `127.0.0.1:<port>` adresine istek atıp
  indirimlerini okuyabiliyor, ayarlarını değiştirebiliyordu. Artık okuyamaz.
- `Origin` ve `Sec-Fetch-Site` başlıkları aynı kaynağı göstermek zorunda;
  aksi halde `403`.
- `Host` başlığı `127.0.0.1:<port>` veya `localhost:<port>` olmalı — DNS
  rebinding saldırıları bu kapıda durur.

Ek olarak `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` ve
`Referrer-Policy: no-referrer` başlıkları gönderilir.

---

## Telegram bildirimi (v0.11 eklentisi)

Doğrulanmış bir indirim kaydedildiğinde Telegram'a mesaj gider.
Üçüncü taraf servis yok — doğrudan Telegram Bot API kullanılır.

### Kurulum

`%LOCALAPPDATA%\DealRadar\telegram.json` dosyasını oluştur:

```json
{
  "enabled": true,
  "botToken": "1234567:ABCdef...",
  "chatId": "123456789",
  "minDropPercent": 0,
  "quietHours": [{ "from": 2, "to": 9 }]
}
```

| Alan | Açıklama |
|---|---|
| `botToken` | @BotFather'dan alınan bot token'ı |
| `chatId` | Mesajların gideceği sohbet ID'si |
| `minDropPercent` | Bu eşiğin altındaki indirimler gönderilmez (0 = hepsi) |
| `quietHours` | Sessiz saatler (yerel saat). Gece bildirim istemiyorsan |

Alternatif olarak ortam değişkenleri: `DEALRADAR_TELEGRAM_TOKEN`,
`DEALRADAR_TELEGRAM_CHAT_ID`.

### API

| Uç | Açıklama |
|---|---|
| `GET /notify/status` | Yapılandırma durumu (token maskeli) |
| `POST /notify/test` | Test mesajı gönder |
| `POST /notify/config` | Çalışırken ayar güncelle |

### Davranış

- Bildirim **kuyruğa** alınır, ana tarama döngüsünü bloklamaz
- Telegram'a ulaşamazsa sessizce düşer, taramayı durdurmaz
- Aynı anda en fazla 50 bildirim kuyrukta tutulur
- Kuyruk boşalırken mesajlar arası 1,2 sn beklenir (rate limit)
- Aynı ürün kuyrukta iki kez varsa **eski kayıt düşürülür** (`key` eşleşmesi);
  iki tur üst üste aynı ürünü yakalarsa tek mesaj görünür
- Mesaj **fotoğrafsız ve kısa** gider (3 satır + "Ürüne git" düğmesi).
  `notifyPhoto` açılırsa fotoğraflı gider; Telegram açıkça reddederse metne
  düşer, zaman aşımında ise tekrar denenmez (çift mesaj olmasın)
- Gövdede "kaydettiğimiz en düşük fiyat" rozeti ve 90 günlük geçmiş özeti
  (en düşük / ortalama / ölçüm sayısı) bulunur

### Bildirim güvenliği

Gönderim öncesi fiyatlar doğrulanır; geçersizse mesaj **hiç gitmez**
(`notifyDeal` `false` döner, sebep `lastError`'da birikir):

| Durum | Davranış |
|---|---|
| `currentPrice` ≤ 0 veya sayı değil | Reddedilir |
| `referencePrice` ≤ `currentPrice` | Reddedilir |
| `dropPercent` < `minDropPercent` | Reddedilir |
| Sessiz saat | Reddedilir |

**Güven satırı iki biçimde yazılır:**

- `observationCount > 0` → `🎯 Güven: 94/100 · 6 ölçüm` — referans kendi geçmiş ölçümlerimizden
- `observationCount = 0` → `⚠️ Referans: pazaryerinin beyan ettiği eski fiyat (henüz kendi ölçümümüz yok)` —
  referans pazaryerinin üstü çizili fiyatıdır, güvenilirliği daha düşüktür ve bu açıkça belirtilir

`evaluate()` üç ayrı yoldan fırsat üretir: (1) kendi fiyat geçmişi yeterliyse medyan referans,
(2) değilse pazaryerinin `originalPrice` alanı, (3) fiyat 90 günün dibinin altına indiyse.
İkincisinde ölçüm sayısı 0'dır — 0/100 gibi yanıltıcı bir puan basmak yerine kaynağı
yazmak doğrudur.

**Tekrar bildirim kapısı (v0.14).** Ürün indirimde kaldığı sürece her turda
(25–45 dk) yeniden mesaj gidiyordu. Artık `notification_log` tablosu son
bildirimi tutar ve `allowsRepeatNotification()` şu kuralı uygular:

| Durum | Davranış |
|---|---|
| Aynı ürün, son bildirimden `notifyCooldownHours` (24 sa) geçmemiş | Susulur |
| Bekleme dolmamış ama fiyat önceki bildirime göre `notifyRepeatDropPercent` (%3) daha düşük | Bildirilir |
| Bekleme dolmuş | Bildirilir |

Bu kapı yalnızca fırsat bildirimlerine uygulanır; sağlık alarmı ve mağazalar
arası fiyat farkı uyarısının kendi sıklık kuralları vardır. Eşleştirme
uyarıları ayrıca 72 saatlik pencereyle elenir.

---

## Ayarlar (`config.json`)

| Anahtar | Varsayılan | Aralık | Ne yapar |
|---|---|---|---|
| `dropThresholdPercent` | 30 | 5–90 | İndirim eşiği (%) |
| `minimumPriceTry` | 1000 | ≥0 | Bu fiyatın altındaki ürünler değerlendirilmez |
| `intervalMinMinutes` | 25 | 10–1440 | Turlar arası en kısa bekleme |
| `intervalMaxMinutes` | 45 | ≥min, ≤2880 | Turlar arası en uzun bekleme |
| `pagesPerVisit` | 2 | 1–3 | Kategori başına sayfa |
| `categoriesPerMarketplace` | 6 | 1–8 | Mağaza başına kategori |
| `scanConcurrency` | 2 | 1–3 | Aynı anda kaç mağaza taranacak (her biri ayrı Edge profili, ~1,3 GB) |
| `hotSweepBudget` | 30 | 0–120 | Sıcak takipte mağaza başına okunacak ürün (0 = kapalı) |
| `maturityMinObservations` | 3 | 1–20 | Doğrulama için en az ölçüm |
| `maturityMinSpanHours` | 12 | 0–168 | Doğrulama için en az geçmiş (saat) |
| `requireMatureEvidence` | true | — | Olgunlaşmamış sinyalleri "doğrulanmış" sayma |
| `notifyMarketplaceDeals` | true | — | Pazaryeri beyanı indirimleri bildir |
| `notifyProvisional` | false | — | Erken sinyalleri de bildir |
| `notifyCooldownHours` | 24 | 1–168 | Aynı ürün için tekrar bildirim bekleme süresi |
| `notifyPhoto` | false | — | Bildirimlere ürün fotoğrafı ekle (kapalıyken mesaj kısa) |
| `notifyRepeatDropPercent` | 3 | 0–50 | Bekleme dolmadan tekrar bildirmek için gereken ek düşüş |
| `volatilityZMin` | 3 | 0–10 | Oynaklık eşiği (MAD katı) |

Tüm anahtarlar arayüzdeki **Tarama** sekmesinden değiştirilebilir.

---

## Veri konumu

```
%LOCALAPPDATA%\DealRadar\
├── config.json          # ayarlar
├── prices.sqlite3       # fiyat geçmişi + fırsatlar
├── dealradar.log        # günlük
├── dealradar.pid        # tek-örnek kilidi
├── native-ui-0.10.2\    # çıkarılmış pencere bileşeni
├── edge-scanner\<site>\ # tarama profilleri (çerezler ayrı)
└── edge-ui\             # arayüz tarayıcı profili
```

Silinirse program sıfırdan başlar.

---

## Gizlilik

Program **hiçbir yere veri göndermez**. Telemetri, analytics, kullanım
istatistiği yoktur. Tüm dış bağlantılar yalnızca 4 pazaryerine yapılır.

Hiçbir kayıt defteri anahtarı, Başlangıç klasörü kaydı veya Görev Zamanlayıcı
görevi oluşturulmaz.

---

## Bilinen sınırlar

- Fiyat çıkarma **DOM selector'larına bağlıdır** — kendini onaran seçici ve
  bağlantı tabanlı yedek tarama kırılmayı yumuşatır ama tamamen engellemez
- n11 **kategori** sayfaları ürünleri yalnızca tarayıcıda basıyor ve gömülü veri
  içermiyor; bu yüzden n11 için kategori yerine geniş arama sayfaları taranıyor
- Amazon TR agresif CAPTCHA uyguluyor; tarama sık sık geri çekilmeye girer
- Ürün eşleştirme **başlık metnine** dayanır: aynı ürünü farklı adla satan
  satıcılar (ör. "2" ile "2S" model farkı) eşleşmeyebilir veya nadiren yanlış
  eşleşebilir; fiyatı gruptan 3 kat sapan teklifler "şüpheli" işaretlenir
- Yalnızca **Windows x64**
- Edge kurulu olmalı (Windows 11'de varsayılan)
- Kod imzası yoktur (SmartScreen uyarısı beklenir)

---

## Arka planda çalıştırma (isteğe bağlı)

Sürekli çalışan bir kopya kurmak isterseniz derlemeyi `dist/` dışına kopyalayın
ve bir `.vbs` gözcü ile 3 dakikada bir kontrol edin. Windows Başlangıç
klasörüne (`shell:startup`) koyduğunuz kısa bir VBS betiği programı penceresiz
başlatır. Programı elle kapattığınızda gözcü geri açacağı için tamamen
durdurmak üzere önce `wscript.exe` sürecini sonlandırın.

---

## Kilitlenme koruması

Tarama motoru ara sıra bir sayfada takılıp turu saatlerce askıda bırakabiliyordu.
Artık iki sınır var (`src/server.js` → `withTimeout`):

| Sınır | Süre | Aşılınca |
|---|---|---|
| Tek kategori | 6 dk | Kategori atlanır, log'a yazılır, Edge yeniden başlatılır |
| Tek mağaza turu | 22 dk | Mağaza turu kesilir, sıradaki mağazaya geçilir |

Her atlanan kategori artık `dealradar.log`'a da yazılıyor (önceden yalnızca
arayüzde görünüyordu).

---

## Regresyon testleri

`bun test` — internete çıkmadan, kaydedilmiş gerçek sayfa parçalarıyla çalışır:

- `test/fixtures/amazon-search.html` — Amazon arama sonuç kartları (gerçek DOM)
- `test/fixtures/amazon-product.html` — Amazon ürün sayfası fiyat kutuları (gerçek DOM)
- `test/fixtures/trendyol-search.embedded.json`, `n11-search.embedded.json` — sayfaya gömülü gerçek JSON yükleri
- `test/fixtures/hepsiburada-search.html` — Hepsiburada ürün kartları (gerçek DOM)
- `test/fixtures/amazon-robot-check.html`, `amazon-continue-shopping.html` — **sentetik**; bu iki sayfa canlıda yakalanamadığı için metinleri `scanner.js` içindeki engel imzalarından kuruldu

Ek test dosyaları:

- `test/marketplaces.test.js` — mağaza tanımları, HB `MORIA` gömülü verisi ve
  `mergeProductDetails` birleştirme kuralları
- `test/matching.test.js` — eşleştirme (jeton, kapasite, fiyat bandı, kümeleme)
- `test/scanner.test.js` — engel tespiti, "devam et" geçişi
- `test/settings.test.js` — ayar kırpma ve paralel tarama gruplaması
- `test/notify.test.js` — bildirim metni (rozet, geçmiş özeti) ve tekrar
  bildirim kapısı
- `test/dedupe.test.js` — URL bazlı çift kayıt birleştirme (gözlem/izleme/
  bildirim defteri taşıma)
- `test/ui-sort.test.js` — `ui.html` içindeki sıralama çözümleyicileri
  **dosyadan çıkarılıp** çalıştırılır; yani gönderilen kodun kendisi test edilir

Toplam: **113 test**.

Testler, üretimde tarayıcıda çalışan ifadeleri (`extractionExpression`,
`DETAIL_PRICE_EXPRESSION`, `CONTINUE_INTERSTITIAL_EXPRESSION`) `linkedom`
sahte DOM'unda aynen çalıştırır — yani test edilen kod, çalışan kodun kendisi.

**Pazaryeri tasarımı değiştiğinde** testler kırılır; bu istenen davranış. Parçaları
yenilemek için `bun run fixtures` (Edge açar, ~1 dk). Betik ayıklama ifadesini
canlıda çalıştırıp **kazanan seçiciyi** öğrenir ve kartları o seçiciyle kaydeder —
kart seçicisi listesinin ilk elemanı gerçek ürün listesini temsil etmeyebilir
(hepsiburada'da carousel kartı böyleydi).

Not: fixture'lar seçicilerin *şeklini* doğrular, canlı siteye erişimi değil.
Tam doğrulama için `bun run self-test` + `probe/probe.js` ile tek URL taraması.

---

## Sürüm

v0.14.8 — **kategori filtresi** ("sadece ekran kartlarını göster").

Ürünler artık 27 kategoriye ayrılıyor ve "Fiyatlar" sekmesindeki yeni
**Tüm kategoriler** açılır listesinden süzülebiliyor. Kategori seçilince liste
yalnızca bu oturumun değil **tüm veritabanının** o kategorideki ürünlerini
gösterir (ekran kartı ≈ 900 ürün); her satırda kategori etiketi de görünür.

Sınıflandırma neden başlıktan? Pazaryerlerinin kategori alanı kaydedilmiyor ve
aynı ürün farklı aramalarda çıkıyor; başlık ise satıcının ürünü tanımladığı yer.
`src/categories.js` üç katmanlı çalışır:

| Katman | Ne yapar |
|---|---|
| Aksesuar kapısı | "kulaklık pedi", "monitör tutucu", "yazıcı kâğıdı" ürüne dönüşmez |
| Sistem kapısı | RAM **ve** depolama miktarı birlikte geçiyorsa bu bir bilgisayardır; içindeki GPU/CPU/SSD onu "parça" yapmaz |
| Sinyal skoru | her kategori kelime kalıplarından puan toplar, en yüksek puan kazanır (tek kelime sonucu belirlemez) |

Laptop'ı en güvenilir ayırt eden işaret **mobil işlemci son eki** (U/H/HK/HX/P):
`i7-1355U`, `i9-14900HX`, `Ryzen 7 7840U`, Intel'in yeni `Core 7 230H` adlandırması.
Masaüstü işlemcileri böyle bitmediği için "RTX'li laptop" ekran kartı sayılmaz.
Kategori kolonu sonradan eklendi: mevcut ürünler ilk açılışta bir kez
sınıflandırılır (52 bin ürün ≈ 5 s), `app_meta` damgası sayesinde tekrar çalışmaz.
Kural seti değişince damga (`migration:categories-vN`) artırılır ve tüm ürünler
yeniden etiketlenir — yalnızca NULL satırları doldurmak eski yanlış etiketleri
kalıcı bırakıyordu.
Uçlar: `GET /products/recent?category=ekran-karti&all=1`, `GET /categories`.
`bun test` 236 pass / 0 fail (54'ü yeni kategori testi).
Ürünlerin ~%49'u "diger": tarama anahtar kelimeleri elektronik dışı ürün de
getiriyor (kahve makinesi, nemlendirici, kılıf). Bunlar zamanla ya kendi
kategorilerini alır ya da tarama listesinden çıkarılır.
v0.14.7 — **rutin veritabanı bakımı**. Fiyat geçmişi 45 günde budanıyordu ama
ürün tablosu hiç temizlenmiyordu; günde ~14 bin satır ekleniyor (3 günde 43 bin
ürün, 26,5 MB) ve yıllar içinde milyonlarca satır "Karşılaştır"/eşleştirme
sorgularını yavaşlatırdı.

`maintain()` her 6 saatte bir (ve her açılışta) şunları yapar:

| İş | Kural |
|---|---|
| Fiyat gözlemleri | 45 günden eski olanlar silinir |
| İndirim kayıtları | 180 günden eski olanlar silinir |
| Ürünler | **90 gündür görülmeyen** ve **izleme listesinde olmayan** silinir |
| Artıklar | Ürünü kalmamış gözlem / bildirim / grup teklifi temizlenir |
| Dosya boyutu | Boş sayfa oranı %20'yi geçtiyse `VACUUM` |

Değişmezler: izleme listesindeki ürün **asla** silinmez; hâlâ görülen ürünün
fiyat geçmişi kopmaz (`last_seen` her turda güncelleniyor). Silme yoksa log
satırı da yazılmaz. Elle tetikleme: `POST /maintenance` (`{"vacuum":true}`
zorla küçültür, tarama sürerken 409). Ölçüm: kopya veritabanında 159 ms,
hiçbir satır silinmedi (veri 3 günlük), VACUUM eşiği geçilmedi.
`bun test` 182 pass / 0 fail (11'i yeni bakım testi).

v0.14.6 — **ölü Neutralino penceresi tamamen söküldü** (exe 111,8 → **109,97 MiB**).

v0.14.4'te varsayılan kapatılmıştı, v0.14.6'da kod ve ikili dosyalar silindi:
`src/native-ui.js`, `assets/neutralino-native.exe` (1,65 MiB),
`assets/resources.neu`, `settings.nativeUi`, `launchNativeUi()` ve
`DealRadar.Native.exe` taskkill satırları. `--self-test` içindeki gömülü
Neutralino doğrulaması da kaldırıldı. Artık tek açılış yolu: Edge arayüzü.

Ölçüm: edge-ui süreci **1,6 sn**, görünür pencere **2,2 sn**,
`DealRadar.Native` süreci **0**, eski `native-ui-0.10.2` klasörü veri dizininden
silindi. `bun test` 168 pass / 0 fail (startup testi artık kalıntı avlıyor).
Tarama 4/4 mağaza normal, gözcü uyarısı yok.

**Exe boyutu hakkında (sık sorulur):** 110 MiB'ın ~108 MiB'ı Bun çalışma
zamanının kendisi — boş bir `bun build --compile` programı bile 109,9 MiB
(aynı `bun.exe` boyutu). Uygulama kodu 2,08 MiB. Küçültmek için UPX (~40 MiB,
antivirüs imzası riski) veya Bun'u gömmemek (Bun kurulu olmalı) gerekir; disk
ve RAM maliyeti olmadığı için gerekmedi.

v0.14.5 — **güvenlik denetimi: 1 kanıtlanmış yüksek, 2 orta, 3 düşük bulgu kapatıldı**.

Yöntem: kaynak taraması + canlı uç denemeleri (`curl` ile 401/403/CSP/formül
testleri) + Edge CDP üzerinde kontrollü deney. Her bulgu için regresyon testi
(`test/security.test.js`, 20 test); `bun test` 149 → **169**.

- **YÜKSEK (kanıtlandı) — CDP Origin kapısı açıktı.** Kazıyıcı Edge
  `--remote-allow-origins=*` ile başlatılıyordu. Bu bayrak DevTools soketinin
  Origin denetimini kapatır: tarayıcı açıkken **herhangi bir web sayfası**
  `ws://127.0.0.1:<port>/devtools/...` adresine bağlanıp sekmeyi okuyabilir,
  yönlendirebilir, sayfada kod çalıştırabilir. Ölçüm (aynı bayraklarla Edge):
  `Origin: https://evil.example` → **BAĞLANDI**; bayrak kaldırılınca
  **REDDEDİLDİ**. Kendi istemcimiz Origin başlığı göndermediği için bayraksız
  da bağlanıyor (canlı tarama doğrulandı: n11 240 ürün / 10 indirim).
  **Düzeltme:** bayrak kaldırıldı; test bayrağın yokluğunu kilitliyor.
- **ORTA — SSRF: ürün adresi doğrulanmadan geziliyordu.** `verifiedPrice(url)`
  adresi sayfadan (satıcının `href`'inden) alıp `Page.navigate` ediyordu.
  Bir satıcı kartına `http://127.0.0.1:53245/` veya `http://192.168.1.1/`
  koyarsa kazıyıcı iç ağa istek atıyor, dönen metin hata mesajıyla log'a
  düşüyordu. **Düzeltme:** iki kapı — `productUrlAllowed()` gezinmeden önce
  host'u pazaryerinin kendi alan adına (kök + alt alan) kilitler;
  `isInternalHost()` ürün kaydı aşamasında loopback/özel aralık/link-local/
  `.local` adreslerini eler.
- **ORTA — CSV formül enjeksiyonu.** Dışa aktarmada hücreler tırnaklanıyordu
  ama tırnak Excel için alan sınırıdır, içerik koruması değil: `=HYPERLINK(...)`
  veya `=cmd|'/c calc'!A1` başlıklı bir ürün Excel'de formül olarak çalışırdı.
  **Düzeltme:** `deactivateCsv()` baştaki `= + - @ TAB CR` karakterlerini tek
  tırnakla etkisizleştirir.
- **DÜŞÜK — Telegram bot token'ı hata metninden sızabiliyordu.** `fetch` hatası
  istek adresini taşırsa token `lastError`'a, oradan `/notify/status` ve log'a
  düşerdi. **Düzeltme:** `#redact()` her hata metninden token'ı siler.
- **DÜŞÜK — arayüzde CSP yoktu.** Sayfa kendi token'ını taşıdığı için tek bir
  enjeksiyon token hırsızlığına dönüşebilirdi. **Düzeltme:** `default-src
  'none'`, `connect-src 'self'`, `frame-ancestors 'none'`, `form-action
  'none'` CSP başlığı (canlı doğrulandı).
- **DÜŞÜK — `/notify/config` sınırsız metin kabul ediyordu.** Bot token biçimi
  ve sohbet kimliği artık doğrulanıyor (geçersiz giriş 400).
- **Ek sertleştirme:** Telegram HTML kaçışı artık tırnakları da kapatıyor
  (`href` özniteliği kırılamaz).

Denetimde **temiz çıkan** yüzeyler: SQL (tamamı hazır ifade; enjeksiyon
denemeleri "Geçersiz ürün kimliği" ile reddedildi), yol gezinmesi (404), token
karşılaştırması (sabit zamanlı), API kapıları (tokensiz 401, yabancı Origin 403),
pazaryeri sayfasından gelen metnin log'a satır enjeksiyonu (başlıkta `\s+`
sadeleştirmesi), kabuk komutu (PowerShell'e dış veri argüman olarak geçmiyor,
env ile taşınıyor).

Bilinçli kalan riskler (tasarım): `GET /` token'ı kimlik doğrulaması olmadan
verir — makinedeki her süreç okuyabilir (yerel tehdit modeli kabul edildi);
trafik loopback HTTP, TLS yok; `telegram.json` ve veritabanı diskte düz metin
(Windows kullanıcı ACL'si korur); `/notify/status` token'ın ilk 8 + son 4
karakterini gösterir.

**Not:** çalıştırılabilir dosya 117.240.832 bayt (111,8 MiB) — önceki "112M"
doğruydu; v0.14.3'te not edilen 20,24 MB yanlış okumaydı (farklı `ls` biçimi).

v0.14.4 — **açılış: boş pencere kaldırıldı, açılış 14 sn → 1,8 sn**.

- **Belirti:** "Program açılışında önce bir boş sayfa geliyor sonra açılıyor ve
  açılış süresi uzun."
- **Kök neden:** her açılışta önce gömülü Neutralino (yerel kabuk) penceresi
  deneniyordu. Beyaz, içi boş bir pencere açılıyor ("DealRadar" başlıklı), arayüz
  o pencereye hiç bağlanmıyor, **12 saniye** sonra pencere öldürülüp Edge
  arayüzü açılıyordu. Kullanıcının gördüğü boş sayfa tam olarak bu ölü
  pencereydi; "uzun süre" de 12 saniyelik boş beklemeydi.
- **Düzeltme 1 — ölü yol kapatıldı:** varsayılan artık doğrudan Edge uygulama
  penceresi (`settings.nativeUi = false`). Yerel pencere isteyen
  `config.json`'a `"nativeUi": true` yazar (eski davranış korunur, bekleme
  12 → 6 sn'ye indi).
- **Düzeltme 2 — tarama pencereyi beklemez ama yarışmaz da:** ilk tur açılıştan
  1,5 sn sonra körlemesine başlıyor, tam pencere çizilirken 4 mağazanın Edge
  motorlarını açıyordu. Artık `scheduleFirstScan()` arayüzün `/heartbeat`
  göndermesini bekler (en fazla 9 sn); arayüz hiç gelmezse tarama yine başlar,
  çünkü tarama arayüzden bağımsız çalışmalı.
- **Düzeltme 3 — pencere motoru hafifletildi:** arayüz penceresine
  `--disable-component-update`, `--disable-sync`, `--disable-default-apps`,
  `--no-service-autorun`, `--password-store=basic`, `--process-per-site` ve
  `--disable-features=EdgeStartupBoost,msEdgeIdentityExperience,msImplicitSignin,EdgeCollections`
  eklendi. Görsel kalite değişmez; başlangıç servisleri açılmaz.
- **Ölçüm (aynı makine, soğuk açılış):**

  | | önce | sonra |
  |---|---|---|
  | boş yerel pencere | var (12 sn) | **yok** |
  | Edge penceresi süreci | ~14 sn | **1,3 sn** |
  | pencere görünür | ~15 sn | **1,8 sn** |
  | tarama başlangıcı | +1,5 sn (pencereyle yarış) | arayüz bağlanınca (+1,7 sn) |

- **Testler:** `test/startup.test.js` (11) → toplam **149 test, 0 hata**.
  Kapsanan değişmezler: yerel pencere varsayılan kapalı, `nativeUi` ayarı
  kalıcı, 12 sn'lik bekleme kodu geri gelirse test kırılır, ilk tarama arayüzü
  bekler, 9 sn tavanı çalışır, kapanışta tarama başlamaz.
- Geri alma: `config.json` → `{"nativeUi": true}`.

v0.14.3 — **tarama sırasında RAM tepesi düşürüldü (sıcak pencere + kazıyıcı bayrakları)**.

- **Belirti:** tarama sürerken RAM %67, Edge 52 süreç. Sağlık gözcüsü bunu
  "süreç sızıntısı" diye bildiriyordu, kullanıcı her taramada uyarı görüyordu.
- **Kök neden 1 (gözcü):** yalnızca ham süreç sayısına bakılıyordu. 2 mağaza
  eşzamanlı taranırken 40+ Chromium süreci **normaldir**; sayı tek başına sızıntı
  kanıtı değil. Artık süreçler profil adına göre ayrılıyor
  (`edge-scanner-*` / `edge-ui` / kullanıcının kendi Edge'i) ve tarama sürerken
  uyarı üretilmiyor. Tur bittiği hâlde tarama motoru kalmışsa gerçek sızıntı
  sayılıp **otomatik kapatılıyor** (yalnızca `edge-scanner-*`, asla kullanıcının
  tarayıcısı). Karar `scan_activity()` ile üç durumlu: `scanning` / `settled` /
  `unknown` — belirsizlikte canlı tarama kesilmesin diye temizlik yapılmaz.
- **Kök neden 2 (tarayıcı birikmesi):** "kategori geçişinde motoru kapatma"
  kararı tüm tur boyunca birikiyordu. 4 mağaza sırayla işlense de her biri kendi
  profili açık bırakıyor, tur ortasında **4 profil × ~900 MB = 4.148 MB / 46
  süreç** oluşuyordu. Düzeltme: `App.trimWarmFetchers(activeName)` — en fazla
  `scanConcurrency` (varsayılan 2) motor açık kalır, en uzun süredir
  kullanılmayan (LRU) kapatılır. Aktif mağaza asla kapatılmaz; ısınma avantajı
  paralel çalışan çift için korunur.
- **Kök neden 3 (ağır tarayıcı):** Edge bir kazıyıcı için gereğinden fazla süreç
  açıyordu. Eklenen bayraklar: `--renderer-process-limit=1`,
  `--process-per-site`, `--disable-component-update`, `--disable-sync`,
  `--disable-dev-shm-usage`, `--no-service-autorun`,
  `--js-flags=--max-old-space-size=384` ve Edge'e özgü servislerin kapatılması.
  Profil başına süreç ~20 → ~10.
- **Ölçüm (aynı tur, aynı makine):**

  | | önce | sonra |
  |---|---|---|
  | tur ortası süreç | 46-52 | **29 (maks.)** |
  | aynı anda açık profil | 4 | **2** |
  | tur ortası Edge RAM | 4.148 MB | **~2.900 MB** |
  | tur sonu | 8 süreç / 462 MB | 8 süreç / 461 MB |
  | sistem RAM | %67 | **%39** |

- **Testler:** `test/warm-window.test.js` (11) + `test/scanner-flags.test.js` (7)
  → toplam **138 test, 0 hata**. Bayraklar sessizce silinirse test kırılır.
- Doğrulama izi: `Sıcak tarayıcı penceresi: 2 mağaza kapatıldı (açık kalan 2).`

v0.14.2 — **boşta kalan tarayıcılar kapatılıyor (RAM)**.

- **Belirti:** tarama bitince makine ~3,4 GB daha az RAM'e sahip olmalıyken Edge
  süreçleri süresiz açık kalıyordu (ölçüm: 45 süreç / 3.439 MB, tur bitiminden
  3,5 saat sonra). Mağaza başına ~700 MB × 4 mağaza + arayüz penceresi.
- **Kök neden:** `visit()` başarılı turda `dropFetcher` çağırmıyordu; yalnızca
  hata, engel, ağ hatası ve kilitlenme yollarında çağırıyordu. Tarayıcıyı
  kategoriler arasında yeniden kullanmak doğru (açmak 3-5 sn + profil ısınması),
  ama tur bitince kapatılması gerekiyordu.
- **Düzeltme:** `App.releaseFetchers(reason)` eklendi; turun `finally` bloğunda
  `scanning = false` sonrasında çağrılıyor. Sıraya alınmış yeni tur varsa
  kapatılmıyor (2 sn sonra yeniden açmak israf). `POST /pause` da açık
  tarayıcıları bırakıyor. Profil dizinleri korunur — oturum/çerez kaybolmaz,
  sonraki tur aynı profili yeniden açar.
- **Test:** `test/browser-release.test.js` — `releaseFetchers` gövdesi kaynaktan
  çıkarılıp sahte `this` üzerinde çalıştırılıyor (4 test) + yaşam döngüsü
  değişmezleri (3 test). Toplam **120 test**.

v0.14.1 — **çift bildirim düzeltmesi ve kısa mesajlar**.

- **Çift bildirim kökü:** Hepsiburada ürün adresleri `...-pm-HBC000015S2NV`
  biçiminde; kimlik çıkarma deseni `-p-` arıyordu ve hiç eşleşmiyordu. DOM
  kartında `sku` alanı boş olduğu için kimlik URL karmasına, gömülü veride ise
  `HBCV…` sku'suna düşüyordu → aynı ürün iki satır, iki fiyat geçmişi, **iki
  Telegram mesajı**. Desen `-p(?:m)?-` olarak düzeltildi; artık kimlik her iki
  yolda da adresteki ürün kodundan geliyor.
- **Güvenlik ağları:** `normalizeProducts` aynı adresi iki kez saymaz;
  `mergeProductDetails` kimlik tutmazsa **adresle** eşler; açılışta ve her tur
  sonunda `dedupeProductsByUrl()` eski çiftleri birleştirir (gözlemler, izleme
  kaydı ve bildirim defteri hedefe taşınır). İlk çalıştırmada 1806 çift
  birleşti.
- **Kısa bildirim:** fırsat mesajı üç satıra indi (başlık / fiyat hareketi /
  tek satır ayrıntı). Bağlantı yalnızca "Ürüne git" düğmesinde; metinde ikinci
  kez yazılmıyor. Hedef fiyat bildirimi de aynı biçimde kısaldı.
- **Fotoğraf varsayılan kapalı:** yeni `notifyPhoto` ayarı (arayüzde onay
  kutusu). Açılırsa fotoğraf gönderilir; Telegram reddederse metne düşer, ama
  zaman aşımında **tekrar gönderilmez** (bu da çift mesaj üretiyordu).

v0.14.0 — **paralel tarama, HB gömülü verisi, bildirim kalitesi ve arayüz cilası**.

- **Paralel tarama** — mağazalar artık sırayla değil, `scanConcurrency` kadar
  eşzamanlı taranıyor (varsayılan 2, üst sınır 3). Her mağaza kendi Edge
  profilinde çalışır (`contexts` haritası); biri çökerse diğerleri etkilenmez,
  tek mağazanın kilitlenmesi turu durdurmaz. Tam tur süresi yarıya indi.
  RAM sınırı: profil başına ~1,3 GB; 2 eşzamanlı taramada ölçülen kullanım %45.
- **Hepsiburada gömülü verisi** — sayfadaki `window.MORIA.PRODUCTLIST` yükü
  okunuyor. Gömülü veri yalnızca SSR ilk partisini (36 ürün) taşıdığı, DOM'un
  ise sonsuz kaydırmayla 70+ karta çıktığı ölçüldü; bu yüzden **birleştirme
  modu** (`merge: true`): kapsam DOM'dan, marka/görsel/liste fiyatı gömülüden.
  DOM fiyatı öncelikli. DOM tamamen çökerse gömülü veri yedeği devreye girer.
- **Bildirim kalitesi** — Telegram mesajları artık ürün fotoğrafı + açıklama
  olarak gidiyor (fotoğraf reddedilirse metne düşer) ve "Ürüne git" düğmesi
  taşıyor. Metne **"kaydettiğimiz en düşük fiyat" rozeti** ve **90 günlük
  geçmiş özeti** (en düşük / ortalama / ölçüm sayısı) eklendi. En önemlisi:
  **tekrar bildirim kapısı** — ürün indirimde kaldıkça her turda (25-45 dk)
  mesaj gidiyordu; artık aynı ürün için `notifyCooldownHours` (24 saat)
  dolmadan haber verilmiyor, ancak fiyat `notifyRepeatDropPercent` (%3) kadar
  daha düşerse veriliyor. Defter: `notification_log` tablosu.
- **Arayüz** — tablo başlıklarına tıklayarak sıralama (Türkçe sayı/tarih
  çözümlemesi, seçim veri yenilendikçe korunur), klavye kısayolları
  (`1`–`6` sekme, `R` yenile, `/` ara, `S` sıralamayı temizle, `?` yardım),
  tepede yükleme çubuğu (400 ms'den uzun isteklerde), 720 px altı için dar
  pencere düzeni. Gövdedeki sabit `min-width` kaldırıldı.

v0.12.0 — **mağazalar arası ürün eşleştirme**. Aynı ürünün Trendyol/Hepsiburada/
n11/Amazon kayıtları artık tek grupta toplanıyor ve "nerede daha ucuz" sorusu
cevaplanıyor. Yeni `src/matching.js` modülü başlıkları jetonlaştırıp marka, model
kodu, kapasite ve fiyat bandıyla karşılaştırıyor:

- **Aksesuar sert elemesi** — kılıf/stand/film gibi kelimeler ürünle eşleşmez
- **Model kodu çatışması** — `sm-x710` ≠ `sm-x910` (kapasite jetonları `8gb`,
  `256gb` model kodu sayılmaz; yoksa ortak `128gb` yüzünden yanlış eşleşiyordu)
- **Kapasite çatışması** — aynı birimde büyük değer (depolama) ve iki değer
  varsa küçük değer (RAM) ayrı karşılaştırılır: 128 GB ≠ 256 GB
- **Fiyat bandı** — 2,5 kat (ayırt edici model kodu varsa 4 kat) üstü fark reddedilir
- **Tutarlı kümeleme** — A~B, B~C zinciri A≁C'yi gruba sokmaz
- **Nadir jeton ters indeksi** — 20k+ ürün 4 saniyede gruplanır (O(n²) yok)
- **Şüpheli fiyat işareti** — gruptaki diğer tekliflerin medyanından 3 kat sapan
  fiyat "⚠" ile gösterilir ve karşılaştırma dışında tutulur (yanlış fiyat okuma
  gerçekten yaşandı: Amazon'da fiyat kutusu boşken sayfadaki alakasız bir fiyat
  okunuyordu — bu sürümde o genel yedek seçici kaldırıldı, fiyat yoksa boş kalır)

Yeni: arayüzde **Karşılaştır** sekmesi (`GET /compare`, `POST /compare/refresh`),
fiyat geçmişi penceresinde "başka mağazada daha ucuz" satırı, takip listesindeki
ürün başka mağazada %15+ ucuzsa Telegram uyarısı (72 saatte bir). Tablolar:
`product_groups`, `product_group_offers`. Testler: `test/matching.test.js`
(15 test) + self-test'e eşleştirme ve "arayüzde tanımsız öğe" kontrolleri.

v0.11.4 — regresyon testleri (`bun test`): Amazon arama/ürün sayfaları ve
Hepsiburada kartları gerçek DOM parçalarıyla, Trendyol/n11 gömülü verisi gerçek
JSON yükleriyle test ediliyor; engel tespiti ve "devam et" geçiş sayfası da
kilitlendi. Bunun için engel tespiti saf `detectBlock()` fonksiyonuna ve geçiş
düğmesi `CONTINUE_INTERSTITIAL_EXPRESSION` sabitine çıkarıldı (davranış aynı).
Ayrıca Amazon'un `.a-offscreen`'i boş bıraktığı varyantlar için erişilebilirlik
etiketi (`#apex-pricetopay-accessibility-label`) yedeği eklendi — test sırasında
canlı sayfada fiyatın ikinci kutudan geldiği görüldü.

v0.11.3 — iki güvenlik ağı: (1) **şişirilmiş liste fiyatı koruması** — pazaryerinin
beyan ettiği "eski fiyat", kendi gözlemlediğimiz en yüksek fiyatın %10'undan fazla
üstündeyse (tek ölçümde 2.5 katından fazlaysa) beyan reddedilir, referans kendi
ölçümümüze çekilir; çekilmiş referansla eşiği geçemeyen fırsat hiç üretilmez.
(2) **sessiz bozulma alarmı** — bir mağaza üst üste boş tur geçirirse, uzun süre
başarılı tarama yoksa veya karantinaya girdiyse Telegram'a sağlık uyarısı gider
(6 saatte bir, sessiz saatte ertelenir). Ayrıntılar `GET /health`, ayarlar
arayüzde: beyan toleransı, boş tur eşiği, sessizlik sınırı.

v0.11.2 — Amazon düzeltmesi: ısınma turu artık en iyi çaba (ana sayfa bot
kontrolü taramayı öldürmüyor), tek düğmeli "devam et" geçiş sayfası geçiliyor,
arama sayfası için tek seferlik yumuşak tekrar eklendi. Ayrıca Amazon ürün
sayfalarındaki fiyat artık DOM'dan okunuyor (sitede JSON-LD/price meta yok —
bu yüzden fiyat geçmişi hiç oluşmuyordu) ve sponsorlu kartların reklam
yönlendirme adresleri ASIN üzerinden kalıcı `/dp/` adresine çevriliyor.

v0.11.1 — n11 kategori sayfaları yerine arama sayfaları (gömülü veri çalışıyor),
kategori/mağaza kilitlenme koruması, atlanan kategorilerin log'a yazılması,
7/24 gözcü kurulumu.

v0.11.0 — güvenlik kapatması, iki katmanlı tarama, olgunluk kapısı, MAD oynaklık
testi, 90 günün dibi sinyali, mağaza kayması, izleme listesi bildirimi ve
kendini onaran seçiciler.


## Tarama durumu (v0.14.9)

Bu sürüm **bot korumasını aşmaz**. Bunun doğrudan sonucu:

| Pazaryeri | Durum |
|---|---|
| Amazon TR | Çalışıyor — sayfa yükleniyor, ürün ve fiyat okunuyor |
| Trendyol | Sık engelleniyor — headless tarayıcı tespit edilip bağlantı kesiliyor |
| Hepsiburada | HTTP 403 dönüyor; 12 saatlik engel korumasına giriyor |
| n11 | HTTP 403 dönüyor; 12 saatlik engel korumasına giriyor |

403/429 alındığında o kaynak devre dışı bırakılır ve belirli bir süre
tekrar denenmez. Bu davranış **bilinçli bir tercihtir**: platformun kararına
saygı duyulur, koruma atlatılmaz.

Engellenen kaynakları açmak için tarayıcı kimliğini gizlemek veya bot
kontrolünü atlatmak **bu projenin kapsamı dışındadır.** İsteyen kendi
çatalında (fork) kendi sorumluluğunda değiştirebilir.

---

## Yasal uyarı ve kullanım sorumluluğu

Bu yazılım, pazaryerlerinin **herkese açık ürün sayfalarındaki fiyat bilgisini**
okumak için yazılmıştır. Amacı kişisel fiyat takibidir.

**Yazılımın tasarım sınırları:**

- Bot koruması **aşılmaz.** Bir pazaryeri CAPTCHA, "robot kontrolü" veya
  "erişim engellendi" sayfası gösterdiğinde tarama **durur** ve o kaynak
  atlanır. Engel sayfalarındaki düğmeler tıklanmaz.
- Tarayıcı kimliği **gizlenmez.** User-Agent olduğu gibi gönderilir;
  platformlar otomatik erişimi tespit edebilir.
- Hiçbir pazaryerine **giriş yapılmaz**, hesap açılmaz, kişisel veri toplanmaz.
- Toplanan veri **satılmaz, paylaşılmaz**; yalnızca kullanıcının kendi
  makinesindeki SQLite dosyasında kalır.
- İstekler arasında bekleme süreleri vardır; sunucuya yük bindirmemek
  hedeflenir.

**Yine de:** her pazaryerinin kendi Kullanım Koşulları (ToS) ve
`robots.txt` kuralları vardır. Bu kurallara uymak **kullanıcının
sorumluluğundadır.** Yazılımı çalıştırmadan önce ilgili sitenin koşullarını
okuyun. Ticari amaçla, yüksek hacimli veya otomatik veri toplama amacıyla
kullanım bu lisansın kapsamı dışındadır ve yazar sorumluluk kabul etmez.

Bu proje hiçbir pazaryeriyle bağlantılı değildir ve onlar tarafından
onaylanmamıştır. Trendyol, Hepsiburada, n11 ve Amazon ilgili şirketlerin
tescilli markalarıdır; burada yalnızca hangi sitelerin desteklendiğini
belirtmek için kullanılmıştır (nominatif kullanım).

---

---

## Katkı

Bu proje kaynak kod olarak paylaşılmıştır; çatal açıp geliştirmek serbesttir.

**Başlamak için:**

```bash
git clone https://github.com/miltech0/dealradar.git
cd dealradar
bun install
bun test        # 238 test geçmeli
bun start       # geliştirme modunda çalıştır
```

**Neye katkı işe yarar:**

- Yeni pazaryeri desteği (`src/marketplaces.js` — seçici tablosu)
- Ağır bakımın hızlandırılması (`src/database.js`)
- Test kapsamının artırılması (`test/`)
- Arayüz iyileştirmeleri (`src/web/ui.html`)
- Engel tespit imzalarının güncellenmesi (`src/scanner.js` → `BLOCK_MARKERS`)

**Kurallar:**

- `bun test` yeşil olmalı, test kırılırsa kabul edilmez
- Bot korumasını atlatmaya yönelik değişiklikler (`HeadlessChrome` gizleme,
  CAPTCHA/ara sayfa otomatik geçme) **kabul edilmez.** Bu proje platformların
  kararına saygı duyar.
- Kişisel veri toplayan özellik eklenmez.

---
