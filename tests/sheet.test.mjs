import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../js/sheet-logic.js";

const values = [
  ["MMTV Cycling – listopad"],
  ["fa", "Co", "Kolik", "EUR", "Kdo", "Kdy", "", "Kategorie"],
  [1, "Shoptet předplatné", 5750, "-", "firemní karta", 46327],
  ["+", "Zápůjčka Martin", -50000, "-", "", "5.11.2026"],
  [2, "Nafta", 1840.5, "-", "pokladna (Martin)", "9. 11.", "", "cestovní náklady", "Winter"],
  [],
  ["Celkem", "", 7590.5, "", "Účtenky", "link"],
];

test("rozložení listu a řádky", () => {
  const l = S.findLayout(values);
  assert.equal(l.headerRow, 1);
  assert.equal(l.totalRow, 6);
  assert.equal(l.std, true);
  // bez znalosti vzorce se počítá i řádek bez čísla (jako ho počítá Celkem)
  let rows = S.parseMonthRows(values, l, "2026-11");
  assert.equal(rows.length, 3);
  assert.equal(rows[1].num, null);
  // vzorec Celkem =SUM(C3) + C5 (bez řádku 4): řádek bez čísla se nepočítá
  l.sumRanges = S.sumRanges("=SUM(C3;C5)", "C");
  rows = S.parseMonthRows(values, l, "2026-11");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].kdy, "2026-11-01");
  assert.deepEqual([rows[1].uhrada, rows[1].platil, rows[1].kdy, rows[1].akce], ["pokladna", "Martin", "2026-11-09", "Winter"]);
  assert.deepEqual(S.sumRanges("=SUM($C$2:$C$40)", "C"), [[2, 40]]);
  assert.equal(S.sumRanges("=C2+C3", "C"), null);
  assert.equal(S.nextFromRows(rows), 3);
});

test("řádek pro list", () => {
  const r = S.rowValues({ num: 7, co: 'Faktura "A"', kolik: 100, eur: null, uhrada: "pokladna", platil: "Václav", kdy: "2026-12-01", kategorie: "admin", akce: "Giro" }, "https://drive.google.com/file/d/x/view");
  assert.equal(r[0], '=HYPERLINK("https://drive.google.com/file/d/x/view",7)');
  assert.equal(r[4], "pokladna (Václav)");
  assert.equal(r[3], "-");
  assert.equal(r.length, 9);
});

test("oprava součtu Celkem", () => {
  assert.equal(S.fixSumFormula("=SUM(C3:C9)", 10), "=SUM(C3:C10)");
  assert.equal(S.fixSumFormula("=SUM(C3:C12)", 10), "=SUM(C3:C12)");
  assert.equal(S.fixSumFormula("=C3+C4+C5", 6), null);
  assert.equal(S.fixSumFormula("=SUM(C3:C7)", 10), null);
});

test("starší list: jiné pořadí sloupců, částky jako text, bez Celkem", () => {
  const v = [
    ["č.", "Datum", "Popis", "Částka", "Kdo"],
    [1, "3. 8. 2026", "Benzín", "1 234,50 Kč", "hotově"],
    ["2", "5.8.", "Fakturace", 500, "karta"],
    ["", "", "Zápůjčka", -1000, ""],
  ];
  const l = S.findLayout(v);
  assert.equal(l.total, false);
  assert.equal(l.std, false);
  const { rows, skipped } = S.scanMonthRows(v, l, "2026-08");
  assert.equal(rows.length, 3);
  assert.equal(rows[2].num, null);
  assert.equal(rows[0].kolik, 1234.5);
  assert.equal(rows[0].co, "Benzín");
  assert.equal(rows[0].kdy, "2026-08-03");
  assert.equal(rows[0].uhrada, "pokladna");
  assert.equal(rows[1].kdy, "2026-08-05");
  assert.equal(skipped.length, 0); // bez vzorce Celkem se bere i řádek bez čísla
});

test("starší list úplně bez čísel dokladů", () => {
  const v = [
    ["", "Co", "Kolik", "Kdo", "Kdy"],
    ["", "Benzín", 100, "karta", "3. 4. 2026"],
    ["", "", "", "", ""],
    ["x", "Hotel", "2 000", "pokladna (Martin)", "5.4."],
    ["", "Celkem", 2100, "", ""],
  ];
  const l = S.findLayout(v);
  assert.equal(l.hasNum, false);
  assert.equal(l.std, false);
  const { rows, skipped } = S.scanMonthRows(v, l, "2026-04");
  assert.deepEqual(rows.map((r) => [r.num, r.kolik, r.uhrada]), [[1, 100, "karta"], [2, 2000, "pokladna"]]);
  assert.equal(rows[1].platil, "Martin");
  assert.equal(skipped.length, 0);
});

test("příjmy z Master sheetu", () => {
  const raw = [
    ["Master sheet"],
    ["Příjmy", ""],
    ["Tour de France 2026", 3000],
    ["Klient A", 1000],
    ["Klient B", 2000],
    ["Winter season", ""],
    ["Kemp Mallorca", "1 500"],
    ["Zápůjčky", ""],
    ["Martin", 50000],
    ["Merch", ""],
    ["Dresy", 700],
    ["Celkem", 7200],
    ["Náklady", ""],
    ["Benzín", 999],
  ];
  const formulas = raw.map((r) => [r[0], r[1]]);
  formulas[2][1] = "=SUM(B4:B5)";
  formulas[11][1] = "=SUM(B3:B11)";
  const it = S.parseMasterIncome(raw, formulas);
  assert.deepEqual(it.map((x) => [x.co, x.kolik, x.kategorie]), [
    ["Klient A", 1000, "Tour de France"], ["Klient B", 2000, "Tour de France"],
    ["Dresy", 700, "Ostatní"],
  ]);
});

test("přezdívky a mezisoučty pod Celkem", () => {
  assert.equal(S.personMatch("Venda", "Václav"), true);
  assert.equal(S.personMatch("pokladna (Venda)", "Václav"), true);
  assert.equal(S.personMatch("Martin", "Václav"), false);
  const v = [
    ["fa", "Co", "Kolik", "EUR", "Kdo", "Kdy"],
    [1, "a", 100, "", "Venda", ""],
    ["", "Celkem", 100, "", "", ""],
    ["", "hotel", 50, "", "", ""],
    ["", "Osobní celkem", 50, "", "", ""],
    ["", "mezisoučet ručně", 50, "", "", ""],
  ];
  const l = S.findLayout(v);
  const f = v.map(() => [""]); f[4] = ["=C4"]; f[5] = ["=C4+C3*0"];
  const { rows } = S.scanMonthRows(v, l, "2026-05", { people: ["Michal", "Martin", "Václav"], formulas: f });
  assert.deepEqual(rows.map((r) => [r.co, !!r.mimo]), [["a", false], ["hotel", true]]);
  assert.equal(rows[0].platil, "Václav");
});

test("měsíce z Master sheetu", () => {
  assert.equal(S.monthFromLabel("Červenec"), "2026-07");
  assert.equal(S.monthFromLabel("červen 26"), "2026-06");
  assert.equal(S.monthFromLabel("Tour de France"), null);
  const raw = [
    ["", "Duben", "Květen", "Červen"],
    ["Firemní náklady", 100, 200, 300],
    ["Osobní náklady", 10, 20, 30],
    ["Náklady celkem", 110, 220, 330],
  ];
  const r = S.parseMasterMonths(raw);
  assert.equal(r.ok, true);
  assert.deepEqual(r.months["2026-05"], { firm: 200, osobni: 20, total: 220 });
  const t = raw[0].map((_, c) => raw.map((row) => row[c]));
  const r2 = S.parseMasterMonths(t);
  assert.deepEqual(r2.months["2026-06"], { firm: 300, osobni: 30, total: 330 });
});
