// Kategori sınıflandırıcı testleri — gerçek DealRadar başlıklarıyla.
// Buradaki başlıklar canlı veritabanından alındı; sınıflandırıcı ilk sürümde
// bunların çoğunu yanlış biliyordu (laptop → işlemci, hazır sistem → ekran
// kartı), o yüzden bu testler regresyon bekçisi.
import { describe, expect, test } from "bun:test";
import {
  CATEGORY_LABELS,
  TAXONOMY,
  classifyProduct,
  classifyTitle,
  looksLikeSystem,
  normalizeTitle,
  scoreTitle
} from "../src/categories.js";

describe("normalizeTitle", () => {
  test("Türkçe karakterleri sadeleştirir", () => {
    expect(normalizeTitle("Ekran Kartı")).toBe("ekran karti");
    expect(normalizeTitle("İŞLEMCİ")).toBe("islemci");
    expect(normalizeTitle("Güç Kaynağı")).toBe("guc kaynagi");
  });
  test("tire ve eğik çizgiyi boşluğa çevirir", () => {
    expect(normalizeTitle("RTX-4060/8GB")).toBe("rtx 4060 8gb");
  });
  test("boş girdi güvenli", () => {
    expect(normalizeTitle(null)).toBe("");
    expect(normalizeTitle(undefined)).toBe("");
  });
});

describe("classifyTitle — ekran kartı", () => {
  test("gerçek ekran kartı başlığı", () => {
    expect(classifyTitle("SAPPHIRE Nitro+ AMD Radeon RX 9070 XT OC 16GB GDDR6 256Bit")).toBe("ekran-karti");
  });
  test("açık ifade her zaman kazanır", () => {
    expect(classifyTitle("Afox GEFORCE AF610-2048D3L6 GT610 LP 2GB DDR3 EKRAN KARTI")).toBe("ekran-karti");
  });
  test("NVIDIA kart", () => {
    expect(classifyTitle("MSI GeForce RTX 4070 Ti SUPER 16GB GDDR6X Ventus 3X")).toBe("ekran-karti");
  });
});

describe("classifyTitle — laptop içindeki GPU'yu ekran kartı sanmaz", () => {
  test("RTX'li laptop laptop kalır", () => {
    expect(classifyTitle("Lenovo ThinkBook 16p G6 IAX Ultra 9-275HX RTX 5060 32GB DDR5 1TB SSD 16\"")).toBe("laptop");
  });
  test("mobil işlemci son eki yeterli", () => {
    expect(classifyTitle("ASUS TUF Gaming F16 FX607VJ i7-13650HX 16GB 512GB SSD RTX3050 6GB")).toBe("laptop");
  });
  test("Celeron N serisi laptop", () => {
    expect(classifyTitle("Hometech Alfa 620c Intel Celeron N4020 4 Gb 128 Gb Ssd Windows 11 14.1\" Taşınabilir")).toBe("laptop");
  });
});

describe("classifyTitle — hazır sistem parça sayılmaz", () => {
  test("RX580'li hazır sistem masaüstü", () => {
    expect(classifyTitle("GM Game Master Hydra RX580 Ryzen 5 5500 16GB 3200MHz RAM 512GB NVMe M.2 SSD")).toBe("masaustu");
  });
  test("oyuncu bilgisayarı masaüstü", () => {
    expect(classifyTitle("OYKUTECH Gaming Oyuncu Bilgisayarı Ryzen 5 3500X 16GB RAM RX 5500 XT 8GB GDDR6")).toBe("masaustu");
  });
  test("ofis pc masaüstü", () => {
    expect(classifyTitle("ASUS ŞAFAK-OFİS PC Intel Core i5 12400F 16GB RAM 4GB Ekran Kartı 500GB M.2 SSD")).toBe("masaustu");
  });
  test("DDR3 ofis kasası masaüstü", () => {
    expect(classifyTitle("Gamx İ5 2400 İŞLEMCİ 8 GB DDR3 RAM 256 GB SSD")).toBe("masaustu");
  });
});

describe("classifyTitle — bileşenler", () => {
  test("işlemci", () => {
    expect(classifyTitle("AMD Ryzen 7 5800X3D 3.4GHz 8 Çekirdek 96MB Önbellek Soket AM4 İşlemci")).toBe("islemci");
  });
  test("RAM belleği", () => {
    expect(classifyTitle("Kingston Fury Beast 16GB 3200MHz DDR4 CL16 RAM")).toBe("ram");
  });
  test("SSD", () => {
    expect(classifyTitle("Samsung 990 PRO 2TB NVMe M.2 SSD")).toBe("ssd");
  });
  test("anakart", () => {
    expect(classifyTitle("ASUS PRIME A520M-R DDR4 5100MHZ 1XHDMI 1XM.2 MATX AM4 Anakart")).toBe("anakart");
  });
  test("güç kaynağı UPS ile karışmaz", () => {
    expect(classifyTitle("MSI MAG A600DN 600W 80 Plus Güç Kaynağı")).toBe("power-supply");
  });
  test("UPS ayrı kategori", () => {
    expect(classifyTitle("D-650 650VA 360W LCD Kesintisiz Güç Kaynağı Line Interactive UPS")).toBe("ups");
  });
});

describe("classifyTitle — çevre birimleri ve kap ürünler", () => {
  test("kulaklık", () => {
    expect(classifyTitle("Razer BlackShark V2 X Kablolu Kulaklık Beyaz")).toBe("kulaklik");
  });
  test("televizyon", () => {
    expect(classifyTitle("ONVO 40VQ80F2FA 40'' 102 Ekran Uydu Alıcılı Full HD WhaleOS QLED TV")).toBe("televizyon");
  });
  test("telefon", () => {
    expect(classifyTitle("Apple iPhone 15 128 GB Mavi Cep Telefonu")).toBe("telefon");
  });
  test("tablet", () => {
    expect(classifyTitle("Apple iPad Pro M5 Wi-Fi 256GB 11\" Gümüş")).toBe("tablet");
  });
  test("monitör", () => {
    expect(classifyTitle("Samsung Odyssey G5 27\" 165Hz QHD Curved Gaming Monitör")).toBe("monitor");
  });
  test("modem/router", () => {
    expect(classifyTitle("Archer AX23 Dual Bant Wi-Fi6 Router AX1800")).toBe("ag");
  });
});

describe("classifyTitle — aksesuar ürüne dönüşmez", () => {
  test("kulaklık pedi kulaklık değil", () => {
    expect(classifyTitle("M.TK Moveteck Jbl ile Uyumlu Kulaklık Pedi Süngeri Tune T500BT")).toBe("diger");
  });
  test("monitör tutucu monitör değil", () => {
    expect(classifyTitle("NB Ergonomic Nb F80 17-30 Lcd Led Monitör Tutucu Kol Amortisörlü")).toBe("diger");
  });
  test("yazıcı kâğıdı yazıcı değil", () => {
    expect(classifyTitle("Vothoon Çocuk Kamera Baskı Kağıdı 5'li Rulo 57X25MM")).toBe("diger");
  });
});

describe("classifyTitle — kategori dışı ürünler", () => {
  test("nemlendirici diğer", () => {
    expect(classifyTitle("Nazalya Ultrasonik Oda ve Araç Hava Nemlendirici Buhar Makinesi")).toBe("diger");
  });
  test("kahve makinesi diğer", () => {
    expect(classifyTitle("Philips 1,25 Litre Programlanabilir Seçici Paslanmaz Çelik Kahve Makinesi")).toBe("diger");
  });
  test("boş başlık diğer", () => {
    expect(classifyTitle("")).toBe("diger");
    expect(classifyTitle(null)).toBe("diger");
  });
});

describe("looksLikeSystem", () => {
  test("RAM + depolama birlikte = sistem", () => {
    expect(looksLikeSystem("i5 12400F 16GB RAM 512GB SSD")).toBe(true);
  });
  test("tek başına RAM kiti sistem değil", () => {
    expect(looksLikeSystem("Kingston Fury 32GB (2x16GB) DDR4 3600MHz CL18")).toBe(false);
  });
  test("tek başına SSD sistem değil", () => {
    expect(looksLikeSystem("Samsung 990 PRO 2TB NVMe M.2 SSD")).toBe(false);
  });
});

describe("scoreTitle", () => {
  test("en yüksek puanı laptop alır", () => {
    const scores = scoreTitle("Lenovo IdeaPad Gaming 3 i5-12450H RTX 3050 16GB 512GB SSD Laptop");
    const best = [...scores.entries()].sort((a, b) => b[1] - a[1])[0][0];
    expect(best).toBe("laptop");
  });
});

describe("classifyProduct — kaynak kategoriye düşme", () => {
  test("başlık hiçbir şey söylemiyorsa seed kategorisi kullanılır", () => {
    expect(classifyProduct({ title: "Genel Markalar Muhasebe Yazılımı" })).toBe("diger");
  });
  test("başlık tanınıyorsa seed yok sayılır", () => {
    expect(classifyProduct({ title: "MSI GeForce RTX 4070 12GB" }, "bilgisayar")).toBe("ekran-karti");
  });
});

describe("taksonomi tutarlılığı", () => {
  test("her kategorinin Türkçe etiketi var", () => {
    for (const [key] of TAXONOMY)
      expect(typeof CATEGORY_LABELS[key]).toBe("string");
  });
  test("diger her zaman mevcut", () => {
    expect(CATEGORY_LABELS.diger).toBeTruthy();
  });
  test("sınıflandırıcı yalnızca tanımlı kategori döndürür", () => {
    const samples = [
      "iPhone 15", "RTX 4090", "Archer AX23 Router", "Philips Kahve Makinesi",
      "Samsung 990 PRO SSD", "ONVO 55 TV", "Razer Kulaklık", "Asus PRIME A520M-R"
    ];
    for (const title of samples) {
      const category = classifyTitle(title);
      expect(Object.keys(CATEGORY_LABELS)).toContain(category);
    }
  });
});
