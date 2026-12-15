// Práce s měsíčním listem účetní tabulky (čistá logika, bez sítě).
// Sloupce: A fa, B Co, C Kolik, D EUR, E Kdo, F Kdy, G kategorie (Michalovo „označení“), H poznámka, I akce.

const low = (v) => String(v ?? "").trim().toLowerCase();

const NUM_HEAD = ["fa", "fa.", "č", "č.", "číslo", "faktura"];
const HEADS = {
  co: ["co", "popis", "položka"],
  kolik: ["kolik", "částka", "cena", "kč", "czk", "suma"],
  eur: ["eur", "€"],
  kdo: ["kdo", "platba", "úhrada", "jak"],
  kdy: ["kdy", "datum"],
  pozn: ["poznámka", "pozn", "pozn.", "poznamka"],
  kategorie: ["kategorie", "kat", "kat.", "označení"],
  akce: ["akce", "projekt"],
};
export const STD_COLS = { num: 0, co: 1, kolik: 2, eur: 3, kdo: 4, kdy: 5, kategorie: 6, pozn: 7, akce: 8 };

/**
 * Najde řádek s hlavičkou a řádek "Celkem" (indexy od 0) a sloupce podle názvů v hlavičce.
 * total = false, když list "Celkem" nemá (pak se čte do konce). std = sloupce jsou v obvyklém pořadí
 * (jen do takového listu appka zapisuje).
 */
export function findLayout(values) {
  let headerRow = values.findIndex((r) => NUM_HEAD.includes(low(r?.[0])));
  if (headerRow < 0) headerRow = values.findIndex((r) => (r || []).some((v) => HEADS.co.includes(low(v))) && (r || []).some((v) => HEADS.kolik.includes(low(v))));
  if (headerRow < 0) return null;
  const head = (values[headerRow] || []).map(low);
  const cols = { ...STD_COLS };
  const numCol = head.findIndex((v) => NUM_HEAD.includes(v));
  cols.num = numCol >= 0 ? numCol : 0;
  const hasNum = numCol >= 0;
  for (const [k, names] of Object.entries(HEADS)) {
    const i = head.findIndex((v) => names.includes(v));
    if (i >= 0) cols[k] = i;
  }
  let totalRow = -1;
  for (let i = headerRow + 1; i < values.length; i++) {
    if ((values[i] || []).slice(0, 6).some((v) => low(v).startsWith("celkem"))) { totalRow = i; break; }
  }
  const std = Object.entries(STD_COLS).every(([k, v]) => ["pozn", "kategorie", "akce"].includes(k) || cols[k] === v);
  return { headerRow, totalRow: totalRow < 0 ? values.length : totalRow, total: totalRow >= 0, cols, std: std && hasNum, hasNum };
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

// čísla i jako text: "1 234,50 Kč", "1234.5", "-50 000"
const num = (v) => {
  if (typeof v === "number") return v;
  const t = String(v ?? "").replace(/[\s\u00A0]/g, "").replace(/(kč|czk|€|eur)$/i, "").replace(",", ".");
  return t === "" ? NaN : Number(t);
};

/**
 * Rozsahy řádků (od 1), které sčítá vzorec Celkem ve sloupci col (např. "C"), nebo null,
 * když to není SUM s rozsahy (pak se bere všechno mezi hlavičkou a Celkem).
 */
export function sumRanges(formula, col) {
  const f = String(formula || "");
  if (!/^=\s*SUM\(/i.test(f)) return null;
  const re = new RegExp(`\\$?${col}\\$?(\\d+)(?:\\s*:\\s*\\$?${col}\\$?(\\d+))?`, "gi");
  const out = [...f.matchAll(re)].map((m) => [Number(m[1]), Number(m[2] || m[1])]).map(([a, b]) => [Math.min(a, b), Math.max(a, b)]);
  return out.length ? out : null;
}

/** Řádky dokladů z měsíčního listu (jen řádky s číslem dokladu). Nic nezapisuje. */
export function parseMonthRows(values, layout, month) {
  return scanMonthRows(values, layout, month).rows;
}

const LOAN_RE = /(za|zá)?půjč|pujc|vklad|vrác|vrac|splát|splac|splác/i;
const TOTAL_RE = /^(celkem|součet|soucet|suma|zůstatek|zustatek|mezisoučet)/i;
const AGG_RE = /^=\s*(SUM|SUBTOTAL|SUMIF|SUMIFS|SUMA)\s*\(/i;

/**
 * Projde měsíční list. Doklady v rozsahu vzorce Celkem jsou firemní. Všechno ostatní s částkou
 * (mezi koncem součtu a Celkem i pod Celkem) je „mimo firmu“ (osobní) – Michalovo pravidlo.
 * Řádky se zápůjčkou / vrácením mimo součet jdou do skipped (patří do listu Zápůjčky).
 * opts.people = jména pro poznání pokladny („Martin“ ve sloupci Kdo), opts.formulas = vzorce sloupce Kolik.
 */
export function scanMonthRows(values, layout, month, opts = {}) {
  const c = layout.cols || STD_COLS;
  const people = (opts.people || []).map((p) => low(p));
  const fC = opts.formulas || [];
  const out = [];
  const skipped = [];
  let seq = 0;
  const inSum = (row) => !layout.sumRanges || layout.sumRanges.some(([a, b]) => row + 1 >= a && row + 1 <= b);
  const end = values.length;
  for (let i = layout.headerRow + 1; i < end; i++) {
    if (layout.total && i === layout.totalRow) continue;
    const below = layout.total && i > layout.totalRow;
    const r = values[i] || [];
    const co = String(r[c.co] ?? "").trim();
    const kRaw = r[c.kolik];
    const k = num(kRaw);
    const hasAmount = Number.isFinite(k) && k !== 0 && String(kRaw ?? "").trim() !== "";
    if (below) {
      // pod Celkem: jen skutečné řádky s popisem a částkou, ne mezisoučty
      if (!co || !hasAmount) continue;
      if (TOTAL_RE.test(co) || r.slice(0, 3).some((v) => TOTAL_RE.test(String(v ?? "").trim())) || AGG_RE.test(String(fC[i]?.[0] ?? ""))) continue;
    }
    let n = num(r[c.num]);
    if (layout.hasNum === false) {
      if (!co || !hasAmount) continue;
      n = ++seq;
    }
    const mimo = below || !inSum(i);
    if (!Number.isInteger(n) || n < 1) {
      if (!hasAmount) continue;
      if (mimo && LOAN_RE.test(co)) { skipped.push({ row: i, kolik: k, co }); continue; }
      n = null;
    }
    const kdoRaw = String(r[c.kdo] ?? "");
    const kdo = low(kdoRaw);
    const byName = people.find((p) => kdo === p || kdo.startsWith(p + " ") || kdo.includes(`(${p})`));
    const pokl = kdo.startsWith("pokladna") || kdo.startsWith("hotov") || !!byName;
    const platil = pokl ? (/\(([^)]+)\)/.exec(kdoRaw)?.[1] || (byName ? opts.people[people.indexOf(byName)] : null)) : null;
    const eur = num(r[c.eur]);
    out.push({
      num: n,
      co,
      kolik: k || 0,
      eur: Number.isFinite(eur) && eur > 0 ? eur : null,
      uhrada: pokl ? "pokladna" : "karta",
      platil,
      kdy: cellDate(r[c.kdy], month) || `${month}-01`,
      pozn: String(r[c.pozn] ?? "").trim(),
      kategorie: String(r[c.kategorie] ?? "").trim() || null,
      akce: String(r[c.akce] ?? "").trim() || null,
      row: i,
      ...(layout.hasNum === false || n === null ? { bezCisla: true } : {}),
      ...(mimo ? { mimo: true, osobni: true } : {}),
    });
  }
  return { rows: out, skipped };
}

/**
 * Příjmy z Michalova Master sheetu (jen čtení): zdroj ve sloupci A, částka v B.
 * Nadpisy (řádek s textem a bez částky, nebo se součtem) určují kategorii:
 * Tour de France, Winter season, ostatní nadpisy = Ostatní. Zápůjčky a součty se vynechají.
 * Začíná u nadpisu „Příjmy“ (když v listu je), končí u nadpisu s náklady / výdaji.
 */
export function parseMasterIncome(raw, formulas = []) {
  const cat = (t) => (/tour\s*de\s*france|tdf/i.test(t) ? "Tour de France" : /winter/i.test(t) ? "Winter season" : "Ostatní");
  let start = raw.findIndex((r) => /^příjm|^prijm/i.test(String(r?.[0] ?? "").trim()));
  const items = [];
  let current = "Ostatní";
  let skip = false;
  for (let i = start < 0 ? 0 : start + 1; i < raw.length; i++) {
    const a = String(raw[i]?.[0] ?? "").trim();
    const b = raw[i]?.[1];
    const fb = String(formulas[i]?.[1] ?? "");
    if (!a) continue;
    const isSum = /^=\s*(SUM|SUBTOTAL|SUMA)\s*\(/i.test(fb);
    const amount = typeof b === "number" ? b : num(b);
    const heading = !Number.isFinite(amount) || String(b ?? "").trim() === "" || isSum;
    if (heading) {
      if (start >= 0 && /^(náklad|naklad|výdaj|vydaj)/i.test(a)) break;
      if (TOTAL_RE.test(a)) continue;
      skip = LOAN_RE.test(a);
      current = cat(a);
      continue;
    }
    if (skip || TOTAL_RE.test(a) || LOAN_RE.test(a)) continue;
    items.push({ co: a, kolik: amount, kategorie: current, row: i + 1 });
  }
  return items;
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
    d.kategorie || "",
    d.pozn || "",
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
