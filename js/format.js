// Formátování pro české rozhraní.

const money = new Intl.NumberFormat("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1234.5 -> "1 234,50 Kč" */
export function kc(n) {
  return `${money.format(Number(n) || 0)} Kč`;
}

/** 18 -> "18,00 EUR" */
export function eur(n) {
  return `${money.format(Number(n) || 0)} EUR`;
}

/** Číslo pro předvyplnění pole: 1234.5 -> "1 234,50" */
export function amountInput(n) {
  return n == null || n === "" ? "" : money.format(Number(n));
}

/** "2026-12-14" -> "14. 12. 2026" */
export function date(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  return y ? `${d}. ${m}. ${y}` : "";
}

/** "2026-12-14" -> "14. 12." */
export function dateShort(iso) {
  const [, m, d] = String(iso).split("-").map(Number);
  return m ? `${d}. ${m}.` : "";
}

const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const MONTHS_SHEET = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];

/** "2026-12" -> "prosinec 26" */
export function monthLabel(month) {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${String(y).slice(2)}`;
}

/** "2026-12" -> "Prosinec 26" (název měsíčního listu v tabulce) */
export function sheetName(month) {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS_SHEET[m - 1]} ${String(y).slice(2)}`;
}

/** "2026-11" -> "2611_Listopad" (název měsíční složky na Disku) */
export function folderName(month) {
  const [y, m] = month.split("-").map(Number);
  return `${String(y).slice(2)}${String(m).padStart(2, "0")}_${MONTHS_SHEET[m - 1]}`;
}

/** Posun měsíce: shiftMonth("2026-12", 1) -> "2027-01" */
export function shiftMonth(month, delta) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Dnešní datum v místním čase jako "2026-12-14". */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Skloňování: plural(3, "doklad", "doklady", "dokladů") */
export function plural(n, one, few, many) {
  if (n === 1) return `${n} ${one}`;
  if (n >= 2 && n <= 4) return `${n} ${few}`;
  return `${n} ${many}`;
}

/** Bezpečné vložení textu do HTML. */
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
