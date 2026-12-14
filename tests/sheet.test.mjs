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
  assert.deepEqual(l, { headerRow: 1, totalRow: 6 });
  const rows = S.parseMonthRows(values, l, "2026-11");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].kdy, "2026-11-01");
  assert.deepEqual([rows[1].uhrada, rows[1].platil, rows[1].kdy, rows[1].akce], ["pokladna", "Martin", "2026-11-09", "Winter"]);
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
