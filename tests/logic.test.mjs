// Spuštění: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../js/logic.js";
import * as F from "../js/format.js";
import { DEFAULT_CATEGORIES, DEFAULT_AKCE } from "../js/defaults.js";

test("název souboru RRRR-MM_NN", () => {
  assert.equal(L.fileName("2026-11", 7, "pdf"), "2026-11_07.pdf");
  assert.equal(L.fileName("2026-11", 7, "pdf", "finální faktura"), "2026-11_07_finální faktura.pdf");
  assert.equal(L.fileName("2026-11", 123, "jpg"), "2026-11_123.jpg");
  assert.equal(L.fileName("2026-11", 3, "pdf", "a/b:c?"), "2026-11_03_abc.pdf");
  assert.equal(L.incomeFileName("2026-11", 2, "pdf"), "2026-11_P02.pdf");
});

test("přípona", () => {
  assert.equal(L.extensionOf("Faktura.PDF"), "pdf");
  assert.equal(L.extensionOf("IMG_1.jpeg"), "jpg");
  assert.equal(L.extensionOf("blob", "image/png"), "png");
});

test("číslování, díry a duplicitní čísla", () => {
  const d = [{ num: 1 }, { num: 2 }, { num: 4 }, { num: "+" }];
  assert.equal(L.nextNumber(d), 5);
  assert.equal(L.nextNumber([]), 1);
  assert.deepEqual(L.numberGaps(d), [3]);
  assert.deepEqual(L.duplicateNumbers([{ num: 1 }, { num: 1 }, { num: 2 }]), [1]);
});

test("návrh kategorie", () => {
  assert.equal(L.suggest("Nafta Orlen Brno", DEFAULT_CATEGORIES, [], "ostatní").value, "cestovní náklady");
  assert.equal(L.suggest("benzin", DEFAULT_CATEGORIES, [], "ostatní").value, "cestovní náklady");
  assert.equal(L.suggest("Shoptet předplatné", DEFAULT_CATEGORIES, [], "ostatní").value, "e-shop");
  assert.equal(L.suggest("něco divného", DEFAULT_CATEGORIES, [], "ostatní").value, "ostatní");
  // historie má přednost před klíčovými slovy
  const hist = [{ co: "Capcut předplatné", value: "produkce" }];
  const s = L.suggest("Capcut předplatné", DEFAULT_CATEGORIES, hist, "ostatní");
  assert.deepEqual(s, { value: "produkce", reason: "podle historie" });
  // naučené má přednost před historií
  const learned = L.learn(DEFAULT_CATEGORIES, "Capcut předplatné", "admin");
  assert.equal(L.suggest("capcut predplatne", learned, hist, "ostatní").reason, "naučeno");
  assert.equal(L.suggest("capcut predplatne", learned, hist, "ostatní").value, "admin");
});

test("návrh akce", () => {
  assert.equal(L.suggest("Ubytování Giro Sicílie", DEFAULT_AKCE, [], null).value, "Giro");
  assert.equal(L.mostCommonAkce([{ akce: "Tour" }, { akce: "Tour" }, { akce: "Giro" }, {}]), "Tour");
});

test("duplicity", () => {
  const d = [{ id: "a", kolik: 100, kdy: "2026-12-01" }, { id: "b", kolik: 100, kdy: "2026-12-02" }];
  assert.equal(L.findDuplicates(d, { kolik: 100, kdy: "2026-12-01" }).length, 1);
  assert.equal(L.findDuplicates(d, { kolik: 100, kdy: "2026-12-01" }, "a").length, 0);
});

test("vyrovnání", () => {
  const d = [
    { month: "2026-11", uhrada: "pokladna", platil: "A", kolik: 100 },
    { month: "2026-11", uhrada: "pokladna", platil: "B", kolik: 50 },
    { month: "2026-12", uhrada: "pokladna", platil: "A", kolik: 20 },
    { month: "2026-12", uhrada: "karta", kolik: 999 },
  ];
  const s = L.settlement(d);
  assert.equal(s[0].month, "2026-12");
  assert.equal(s[1].total, 150);
  assert.deepEqual(L.settlementTotals(d), [{ who: "A", total: 120 }, { who: "B", total: 50 }]);
  assert.deepEqual(L.monthTotals(d), { karta: 999, pokladna: 170, celkem: 1169 });
});

test("parsování částky", () => {
  assert.equal(L.parseAmount("1 234,50"), 1234.5);
  assert.equal(L.parseAmount("1.234,50 Kč"), 1234.5);
  assert.equal(L.parseAmount("1,234.50"), 1234.5);
  assert.equal(L.parseAmount("453.9"), 453.9);
  assert.equal(L.parseAmount("1.000.000"), 1000000);
  assert.equal(L.parseAmount("-"), null);
  assert.equal(L.parseAmount(""), null);
});

test("formátování", () => {
  assert.equal(F.kc(1234.5).replace(/\s/g, " "), "1 234,50 Kč");
  assert.equal(F.date("2026-12-14"), "14. 12. 2026");
  assert.equal(F.monthLabel("2026-12"), "prosinec 26");
  assert.equal(F.sheetName("2026-11"), "Listopad 26");
  assert.equal(F.shiftMonth("2026-12", 1), "2027-01");
  assert.equal(F.shiftMonth("2026-01", -1), "2025-12");
  assert.equal(F.plural(3, "doklad", "doklady", "dokladů"), "3 doklady");
});

test("QR Platba a QR Faktura", () => {
  const p = L.parseQRPayment("SPD*1.0*ACC:CZ5855000000001265098001*AM:480.50*CC:CZK*X-VS:0001234*DT:20261220*MSG:Faktura 2026/15");
  assert.deepEqual(p, { amount: 480.5, currency: "CZK", vs: "1234", date: null, dueDate: "2026-12-20", msg: "Faktura 2026/15" });
  assert.equal(L.parseQRPayment("SPD*1.0*AM:18.00*CC:EUR").currency, "EUR");
  assert.equal(L.parseQRPayment("SID*1.0*ID:FA15*DD:20261201*AM:1210*VS:15").date, "2026-12-01");
  assert.equal(L.parseQRPayment("https://example.com"), null);
});

test("název měsíční složky", () => {
  assert.equal(F.folderName("2026-11"), "2611_Listopad");
  assert.equal(F.folderName("2027-01"), "2701_Leden");
});
