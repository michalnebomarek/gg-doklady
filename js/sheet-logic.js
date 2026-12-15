// Práce s měsíčním listem účetní tabulky (čistá logika, bez sítě).
// Sloupce: A fa, B Co, C Kolik, D EUR, E Kdo, F Kdy, G poznámka, H Kategorie, I Akce.

const low = (v) => String(v ?? "").trim().toLowerCase();

/** Najde řádek s hlavičkou (A = "fa") a řádek "Celkem". Indexy od 0. */
export function findLayout(values) {
  let headerRow = values.findIndex((r) => ["fa", "fa.", "č", "č.", "číslo"].includes(low(r?.[0])));
  if (headerRow < 0) headerRow = values.findIndex((r) => low(r?.[1]) === "co" && low(r?.[2]) === "kolik");
  if (headerRow < 0) return null;
  let totalRow = -1;
  for (let i = headerRow + 1; i < values.length; i++) {
    if ([0, 1, 2, 3].some((c) => low(values[i]?.[c]).startsWith("celkem"))) { totalRow = i; break; }
  }
  if (totalRow < 0) return null;
  return { headerRow, totalRow };
}

/** Datum z buňky: sériové číslo Sheets, ISO nebo česky zapsané. Vrací "RRRR-MM-DD" nebo null. */
export function cellDate(v, month) {
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(v ?? "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{2,4})?/.exec(s);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : month?.slice(0, 4);
    if (y) return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

const num = (v) => (typeof v === "number" ? v : Number(String(v ?? "").replace(/\s/g, "").replace(",", ".")));

/** Řádky dokladů z měsíčního listu (jen řádky s číslem ve sloupci A). */
export function parseMonthRows(values, layout, month) {
  const out = [];
  for (let i = layout.headerRow + 1; i < layout.totalRow; i++) {
    const r = values[i] || [];
    const n = num(r[0]);
    if (!Number.isInteger(n) || n < 1) continue; // prázdné řádky a ruční "+" řádky
    const kdo = low(r[4]);
    const pokl = kdo.startsWith("pokladna");
    const platil = pokl ? (/\(([^)]+)\)/.exec(String(r[4]))?.[1] || null) : null;
    const eur = num(r[3]);
    out.push({
      num: n,
      co: String(r[1] ?? "").trim(),
      kolik: num(r[2]) || 0,
      eur: Number.isFinite(eur) && eur > 0 ? eur : null,
      uhrada: pokl ? "pokladna" : "karta",
      platil,
      kdy: cellDate(r[5], month) || `${month}-01`,
      pozn: String(r[6] ?? "").trim(),
      kategorie: String(r[7] ?? "").trim() || null,
      akce: String(r[8] ?? "").trim() || null,
      row: i,
    });
  }
  return out;
}

export const fstr = (s) => `"${String(s).replace(/"/g, '""')}"`;

/** Hodnoty řádku pro měsíční list. link = odkaz na soubor (číslo dokladu bude proklik). */
export function rowValues(d, link, sep = ",") {
  const kdo = d.uhrada === "pokladna" ? `pokladna${d.platil ? ` (${d.platil})` : ""}` : "firemní karta";
  return [
    link ? `=HYPERLINK(${fstr(link)}${sep}${Number(d.num)})` : Number(d.num),
    d.co,
    Number(d.kolik),
    d.eur ? Number(d.eur) : "-",
    kdo,
    d.kdy, // ISO datum Sheets převede na datum
    d.pozn || "",
    d.kategorie || "",
    d.akce || "",
  ];
}

/**
 * Po vložení řádku nad "Celkem" (insertedRow = číslo nového řádku, od 1):
 * když je součet prostý =SUM(Cx:Cy) končící těsně nad novým řádkem, vrátí opravený vzorec.
 * Když je vzorec jiný, vrátí null (nepřepisujeme, jen upozorníme).
 */
export function fixSumFormula(formula, insertedRow) {
  const m = /^=\s*SUM\(\s*C(\d+)\s*:\s*C(\d+)\s*\)\s*$/i.exec(String(formula || ""));
  if (!m) return null;
  const start = Number(m[1]), end = Number(m[2]);
  if (end >= insertedRow) return formula; // řádek je uvnitř rozsahu, Sheets ho rozšířil sám
  if (end !== insertedRow - 1) return null;
  return `=SUM(C${start}:C${insertedRow})`;
}

/** Další číslo dokladu podle listu i podle záznamů appky. */
export function nextFromRows(rows) {
  return rows.reduce((m, r) => Math.max(m, Number(r.num) || 0), 0) + 1;
}
