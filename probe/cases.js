import { classifyTitle } from "../src/categories.js";
const t=["2000 W 80+ Gold Mining Güç Kaynağı-distribütör Garantili-8 Adet Ekran Kartı Takılabilir", "ZM-VS3 DS White Dijital göstergeli Ekran Kartı Destek Aparatı", "SAPPHIRE Nitro+ AMD Radeon RX 9070 XT OC 16GB GDDR6"];
for (const x of t) console.log(classifyTitle(x).padEnd(13), x.slice(0,60));