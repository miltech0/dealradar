// Ayar doğrulama ve paralel tarama gruplama testleri.
// Paralel tarama (adım 5) tek bir yanlış sınırla tüm turu bozabildiği için
// gruplama mantığı burada sabitleniyor: en fazla 3 mağaza, RAM sınırı.
import { describe, expect, test } from "bun:test";

import { DEFAULT_SETTINGS, marketplaceBatches, validateSettings } from "../src/settings.js";

const MARKETPLACES = ["trendyol", "hepsiburada", "n11", "amazon"];

describe("marketplaceBatches", () => {
  test("eşzamanlılık 1 → her mağaza tek başına (sıralı davranış)", () => {
    expect(marketplaceBatches(MARKETPLACES, 1)).toEqual([["trendyol"], ["hepsiburada"], ["n11"], ["amazon"]]);
  });

  test("eşzamanlılık 2 → ikişerli gruplar", () => {
    expect(marketplaceBatches(MARKETPLACES, 2)).toEqual([
      ["trendyol", "hepsiburada"],
      ["n11", "amazon"]
    ]);
  });

  test("tek sayıda mağaza son grubu kısa bırakır", () => {
    expect(marketplaceBatches(["a", "b", "c"], 2)).toEqual([["a", "b"], ["c"]]);
  });

  test("eşzamanlılık mağaza sayısını aşamaz", () => {
    expect(marketplaceBatches(["a", "b"], 3)).toEqual([["a", "b"]]);
  });

  test("üst sınır 3 (RAM: her Edge profili ~1,3 GB)", () => {
    const many = ["a", "b", "c", "d", "e", "f", "g"];
    for (const batch of marketplaceBatches(many, 99))
      expect(batch.length).toBeLessThanOrEqual(3);
  });

  test("geçersiz değerler güvenli tarafa düşer", () => {
    expect(marketplaceBatches(MARKETPLACES, 0)).toEqual([["trendyol"], ["hepsiburada"], ["n11"], ["amazon"]]);
    expect(marketplaceBatches(MARKETPLACES, -5).flat().length).toBe(4);
    expect(marketplaceBatches(MARKETPLACES, NaN).flat().length).toBe(4);
  });

  test("boş liste boş grup döner", () => {
    expect(marketplaceBatches([], 2)).toEqual([]);
  });

  test("hiçbir mağaza kaybolmaz (sıra korunur)", () => {
    for (const concurrency of [1, 2, 3])
      expect(marketplaceBatches(MARKETPLACES, concurrency).flat()).toEqual(MARKETPLACES);
  });
});

describe("validateSettings: paralel tarama ayarı", () => {
  const base = { ...DEFAULT_SETTINGS };

  test("varsayılan 2 mağaza eşzamanlı", () => {
    expect(DEFAULT_SETTINGS.scanConcurrency).toBe(2);
    expect(validateSettings(base).scanConcurrency).toBe(2);
  });

  test("0 → 1'e, 99 → 3'e kırpılır", () => {
    expect(validateSettings({ ...base, scanConcurrency: 0 }).scanConcurrency).toBe(1);
    expect(validateSettings({ ...base, scanConcurrency: 99 }).scanConcurrency).toBe(3);
  });

  test("verilmeyen değer varsayılana döner", () => {
    const { scanConcurrency, ...withoutConcurrency } = base;
    expect(validateSettings(withoutConcurrency).scanConcurrency).toBe(DEFAULT_SETTINGS.scanConcurrency);
  });

  test("ondalık değer tam sayıya yuvarlanır", () => {
    expect(validateSettings({ ...base, scanConcurrency: 2.7 }).scanConcurrency).toBe(3);
  });
});
