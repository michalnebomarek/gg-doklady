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

test("faktura k zaplacení: dny do splatnosti", () => {
  assert.equal(L.daysUntil("2026-12-24", "2026-12-15"), 9);
  assert.equal(L.daysUntil("2027-01-02", "2026-12-30"), 3);
  assert.equal(L.daysUntil("2026-12-10", "2026-12-15"), -5);
  assert.equal(L.dueText(0), "splatná dnes");
  assert.equal(L.dueText(1), "zaplatit zítra");
  assert.equal(L.dueText(3), "zaplatit za 3 dny");
  assert.equal(L.dueText(9), "zaplatit za 9 dní");
  assert.equal(L.dueText(-1), "1 den po splatnosti");
  assert.equal(L.dueText(-2), "2 dny po splatnosti");
});

test("faktura k zaplacení: číslo podle data zaplacení", () => {
  // Michalův příklad: přišla 10., do 24. přišly 2 další doklady, zaplaceno 24. -> číslo 3, nic se nepřejmenuje
  const rows = [{ num: 1, kdy: "2026-12-12", own: true }, { num: 2, kdy: "2026-12-20", own: true }];
  assert.deepEqual(L.numberByDate(rows, "2026-12-24"), { num: 3, shift: [] });
  // zaplaceno 15., ale označeno až po dokladu z 20. -> dostane 2, doklad z 20. se posune na 3
  assert.deepEqual(L.numberByDate(rows, "2026-12-15"), { num: 2, shift: [2] });
  assert.deepEqual(L.numberByDate(rows, "2026-12-01"), { num: 1, shift: [2, 1] });
  // stejný den = až za existující doklady
  assert.deepEqual(L.numberByDate(rows, "2026-12-20"), { num: 3, shift: [] });
  // ručně zapsaný řádek za ním se nepřečíslovává -> další volné číslo
  const manual = [{ num: 1, kdy: "2026-12-12", own: true }, { num: 2, kdy: "2026-12-20", own: false }];
  assert.deepEqual(L.numberByDate(manual, "2026-12-15"), { num: 3, shift: [], manual: true });
  assert.deepEqual(L.numberByDate([], "2026-12-15"), { num: 1, shift: [] });
  // řádky bez čísla se ignorují
  assert.deepEqual(L.numberByDate([{ num: null, kdy: "2026-12-30", own: false }], "2026-12-15"), { num: 1, shift: [] });
});

test("faktura k zaplacení: název souboru", () => {
  assert.equal(L.unpaidFileName("2026-12-24", "Shoptet / předplatné", "pdf"), "k zaplacení 26-12-24 Shoptet předplatné.pdf");
});

test("faktura k zaplacení: název bez tečky na konci", () => {
  assert.equal(L.unpaidFileName("2026-12-20", "Hosting s.r.o.", "pdf"), "k zaplacení 26-12-20 Hosting s.r.o.pdf");
});

test("název souboru od prosince: RR-MM-DD_NN", () => {
  assert.equal(L.fileName("2026-12", 3, "pdf", "", "2026-12-14"), "26-12-14_03.pdf");
  assert.equal(L.fileName("2026-12", 3, "pdf", "finální faktura", "2026-12-14"), "26-12-14_03_finální faktura.pdf");
  assert.equal(L.fileName("2026-11", 7, "pdf", "", "2026-11-20"), "2026-11_07.pdf"); // listopad a starší beze změny
  assert.equal(L.rebaseFileName("2026-12_02.jpg", "26-12-14_03"), "26-12-14_03.jpg");
  assert.equal(L.rebaseFileName("26-12-10_01_finální faktura.pdf", "26-12-14_02"), "26-12-14_02_finální faktura.pdf");
  assert.equal(L.rebaseFileName("faktura.pdf", "26-12-14_02"), "faktura.pdf");
  assert.equal(L.sheetSerial("2026-12-14"), 46370);
  assert.equal(L.sheetSerial("1899-12-31"), 1);
});

test("stav účtu: jen nové firemní platby z účtu a příjmy", () => {
  const start = { kolik: 18650.8, at: 1765800000000 };
  const doklady = [
    { id: "g-1765700000000", kolik: 500, uhrada: "karta" }, // před zadáním stavu
    { id: "g-1765800001000", kolik: 1000.3, uhrada: "karta" },
    { id: "g-1765800002000", kolik: 200, uhrada: "pokladna", platil: "Martin" },
    { id: "g-1765800003000", kolik: 300, uhrada: "karta", osobni: true, mimo: true },
    { id: "g-1765800004000", kolik: 2000, uhrada: "karta", typ: "vyber" },
    { id: "list-2026-12-r5", kolik: 999, fromSheet: true },
  ];
  const prijmy = [{ id: "gp-1765800005000", kolik: 5000 }, { id: "gp-1765000000000", kolik: 7 }];
  const b = L.accountBalance(start, doklady, prijmy);
  assert.equal(b.kolik, 20650.5);
  assert.equal(b.pohyby, 3);
  assert.equal(L.accountBalance(null, doklady, prijmy), null);
});

test("příjem od prosince 2026: RR-MM-DD_PNN", () => {
  assert.equal(L.incomeFileName("2026-12", 1, "pdf", "2026-12-12"), "26-12-12_P01.pdf");
  assert.equal(L.incomeFileName("2026-11", 3, "pdf", "2026-11-12"), "2026-11_P03.pdf");
});

test("duplicity: stejný dodavatel a částka do 40 dní, stejný soubor", () => {
  const d = [{ id: "a", co: "Shoptet s.r.o.", kolik: 5750, kdy: "2026-11-01", files: [{ size: 12345 }] }];
  assert.equal(L.findDuplicates(d, { kolik: 5750, kdy: "2026-11-20", co: "shoptet s.r.o" }).length, 1);
  assert.equal(L.findDuplicates(d, { kolik: 5750, kdy: "2027-01-20", co: "Shoptet s.r.o." }).length, 0);
  assert.equal(L.findDuplicates(d, { kolik: 1, kdy: "2027-01-20", co: "x", sizes: [12345] }).length, 1);
  assert.equal(L.findDuplicates(d, { kolik: 5750, kdy: "2026-11-20", co: "Alza" }).length, 0);
});

test("hledání v dokladech", () => {
  const d = [
    { id: "a", co: "Benzín Shell", kolik: 1250.5, kdy: "2026-12-03", akce: "Tour de France" },
    { id: "b", co: "Hosting", kolik: 300, kdy: "2026-12-05", kategorie: "software" },
  ];
  assert.deepEqual(L.searchDoklady(d, "benzin").map((x) => x.id), ["a"]);
  assert.deepEqual(L.searchDoklady(d, "tour").map((x) => x.id), ["a"]);
  assert.deepEqual(L.searchDoklady(d, "1250,50").map((x) => x.id), ["a"]);
  assert.deepEqual(L.searchDoklady(d, "300").map((x) => x.id), ["b"]);
  assert.deepEqual(L.searchDoklady(d, "software hosting").map((x) => x.id), ["b"]);
});

test("vyrovnání firmy: dluh a stav účtu", () => {
  const st = L.debts(["Michal", "Martin"], [{ who: "Martin", kolik: 5000 }], new Map([["Michal", 1200]]), [
    { id: "v-1800000000000", who: "Martin", kolik: 3000, ucet: true },
  ]);
  assert.deepEqual(st.find((s) => s.who === "Martin"), { who: "Martin", list: 5000, pokladna: 0, vyrovnano: 3000, zbyva: 2000 });
  assert.equal(st.find((s) => s.who === "Michal").zbyva, 1200);
  const start = { kolik: 10000, at: 1700000000000 };
  assert.equal(L.accountBalance(start, [], [], [{ id: "v-1800000000000", kolik: 3000, ucet: true }]).kolik, 7000);
  assert.equal(L.accountBalance(start, [], [], [{ id: "v-1800000000000", kolik: 3000, ucet: false }]).kolik, 10000);
  assert.equal(L.accountBalance(start, [], [], [{ id: "v-1600000000000", kolik: 3000, ucet: true }]).kolik, 10000);
});
