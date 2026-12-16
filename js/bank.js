// Výpis z banky: načtení souboru GPC (formát ABO, který dávají české banky)
// a porovnání s doklady, příjmy a zápůjčkami. Všechno běží jen v telefonu.

import { norm, parseAmount } from "./logic.js";

/** "141226" (DDMMRR) -> "2026-12-14" */
function gpcDate(s) {
  if (!/^\d{6}$/.test(s) || s === "000000") return null;
  return `20${s.slice(4, 6)}-${s.slice(2, 4)}-${s.slice(0, 2)}`;
}

/**
 * Načte GPC. Vrací { account, from, to, txs: [{ id, date, amount, name, vs, ks, ss, counter }] }.
 * amount je se znaménkem: záporné = odchozí platba, kladné = příchozí.
 */
export function parseGPC(text) {
  const lines = String(text).split(/\r?\n/);
  const out = { account: "", from: null, to: null, txs: [] };
  let last = null;
  for (const raw of lines) {
    const line = raw.padEnd(128, " ");
    const type = line.slice(0, 3);
    if (type === "074") {
      out.account = line.slice(3, 19).replace(/^0+/, "");
      out.to = gpcDate(line.slice(108, 114)) || out.to;
    } else if (type === "075") {
      const cents = Number(line.slice(48, 60));
      const code = line.slice(60, 61);
      // 1 = odchozí, 2 = příchozí, 4 = storno odchozí, 5 = storno příchozí
      const sign = code === "1" || code === "5" ? -1 : 1;
      const date = gpcDate(line.slice(122, 128)) || gpcDate(line.slice(91, 97));
      const tx = {
        id: `${line.slice(35, 48).trim() || "tx"}-${out.txs.length + 1}`,
        date,
        amount: Math.round(sign * cents) / 100,
        name: line.slice(97, 117).trim(),
        vs: line.slice(61, 71).replace(/^0+/, ""),
        ks: line.slice(77, 81).replace(/^0+/, ""),
        ss: line.slice(81, 91).replace(/^0+/, ""),
        counter: line.slice(19, 35).replace(/^0+/, ""),
      };
      out.txs.push(tx);
      last = tx;
    } else if ((type === "076" || type === "078" || type === "079") && last) {
      // doplňující řádky (zpráva pro příjemce, název protistrany)
      const extra = line.slice(3).trim();
      if (extra && !last.name.includes(extra)) last.note = [last.note, extra].filter(Boolean).join(" ");
    }
  }
  const dates = out.txs.map((t) => t.date).filter(Boolean).sort();
  out.from = dates[0] || null;
  out.to = out.to || dates[dates.length - 1] || null;
  return out;
}

/** Dekódování souboru: GPC bývá ve windows-1250. */
export function decodeStatement(buffer) {
  const bytes = new Uint8Array(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1250").decode(bytes);
  }
}

function days(a, b) {
  return Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
}

const DATE_WINDOW = 10; // kolik dní se může lišit datum dokladu a platby
const EUR_TOLERANCE = 0.05; // u plateb v EUR se kurz banky může lišit (5 %)

/**
 * Porovná platby z výpisu s tím, co je v appce.
 * data: { doklady, prijmy, zapujcky, resolved: { [txId]: { type, ref } } }
 * Vrací {
 *   matched: [{ tx, kind, item, dateDiff, amountDiff }],
 *   unmatchedTx: [tx],              // platby, ke kterým nic nemáme
 *   missingInBank: [doklad],        // doklady placené kartou, které ve výpisu nejsou
 * }
 */
export function reconcile(txs, { doklady = [], prijmy = [], zapujcky = [], vyrovnani = [], resolved = {} }, period = null) {
  const matched = [];
  const used = new Set();
  const pending = [];

  // 1) platby označené „nezapisovat“ se párují taky: když k nim existuje doklad, doklad vyhrává
  const ignored = new Set();
  for (const tx of txs) {
    if (resolved[tx.id]?.type === "ignore") ignored.add(tx.id);
    pending.push(tx);
  }

  // kandidáti: co může odpovídat odchozí / příchozí platbě
  const outgoing = [];
  for (const d of doklady) if (d.uhrada !== "pokladna") outgoing.push({ kind: d.typ === "vyber" ? "vyber" : "doklad", item: d, amount: Number(d.kolik), date: d.kdy, eur: d.eur, vs: d.vs, key: `d:${d.id}` });
  for (const z of zapujcky) for (const s of z.splatky || []) outgoing.push({ kind: "splatka", item: { ...s, zapujcka: z }, amount: Number(s.kolik), date: s.kdy, key: `s:${z.id}:${s.id}` });
  // vyrovnání firmy s námi zaplacené z účtu (do „chybí ve výpisu“ nepatří, jako splátky)
  for (const v of vyrovnani) if (v.ucet) outgoing.push({ kind: "splatka", item: { ...v, vyrovnani: true }, amount: Number(v.kolik), date: v.kdy, key: `v:${v.id}` });
  const incoming = [];
  for (const p of prijmy) incoming.push({ kind: "prijem", item: p, amount: Number(p.kolik), date: p.kdy, vs: p.vs, key: `p:${p.id}` });
  for (const z of zapujcky) incoming.push({ kind: "zapujcka", item: z, amount: Number(z.kolik), date: z.kdy, key: `z:${z.id}` });

  function score(tx, c) {
    const amt = Math.abs(tx.amount);
    const dd = Math.abs(days(tx.date, c.date));
    if (dd > DATE_WINDOW + 20) return null;
    const exact = Math.abs(amt - c.amount) < 0.01;
    const vsHit = c.vs && tx.vs && c.vs === tx.vs;
    const nearEur = c.eur && Math.abs(amt - c.amount) / c.amount <= EUR_TOLERANCE;
    if (!exact && !nearEur && !vsHit) return null;
    if (!vsHit && dd > DATE_WINDOW) return null;
    return (vsHit ? 0 : 100) + (exact ? 0 : 50) + dd;
  }

  // 2) nejdřív ručně přiřazené, pak nejlepší shody (nejmenší skóre)
  const pairs = [];
  for (const tx of pending) {
    const pool = tx.amount < 0 ? outgoing : incoming;
    const forced = resolved[tx.id];
    for (const c of pool) {
      if (forced?.ref && forced.ref === c.key) { pairs.push({ tx, c, s: -1 }); continue; }
      const s = score(tx, c);
      if (s != null) pairs.push({ tx, c, s });
    }
  }
  // při stejné shodě dostanou doklad nejdřív platby, které nejsou označené „nezapisovat“
  pairs.sort((a, b) => a.s - b.s || (ignored.has(a.tx.id) ? 1 : 0) - (ignored.has(b.tx.id) ? 1 : 0));
  const txDone = new Set();
  for (const { tx, c } of pairs) {
    if (txDone.has(tx.id) || used.has(c.key)) continue;
    txDone.add(tx.id);
    used.add(c.key);
    matched.push({ tx, kind: c.kind, item: c.item, key: c.key, dateDiff: days(tx.date, c.date), amountDiff: Math.round((Math.abs(tx.amount) - c.amount) * 100) / 100 });
  }

  for (const tx of pending) if (!txDone.has(tx.id) && ignored.has(tx.id)) { txDone.add(tx.id); matched.push({ tx, kind: "ignore", item: resolved[tx.id], dateDiff: 0, amountDiff: 0 }); }
  const unmatchedTx = pending.filter((t) => !txDone.has(t.id));
  const inPeriod = (date) => !period || (date >= period.from && date <= period.to);
  const missingInBank = outgoing
    .filter((c) => c.kind !== "splatka" && !used.has(c.key) && inPeriod(c.date))
    .map((c) => c.item);
  return { matched, unmatchedTx, missingInBank };
}

/** Vytvoří vymyšlený GPC výpis k zkušebním datům (pro vyzkoušení kontroly). */
export function demoGPC(month, doklady, prijmy, zapujcky = []) {
  const [y, m] = month.split("-");
  const ddmmyy = (iso) => `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(2, 4)}`;
  const shift = (iso, n) => {
    const d = new Date(Date.parse(iso) + n * 86400000);
    return d.toISOString().slice(0, 10);
  };
  const pad = (s, n, c = " ", left = false) => (left ? String(s).padStart(n, c) : String(s).padEnd(n, c)).slice(0, n);
  const line = (amount, code, date, name, vs = "") =>
    "075" + pad("123456789", 16, "0", true) + pad("0", 16, "0", true) + pad(Math.floor(Math.random() * 1e12), 13, "0", true) +
    pad(Math.round(Math.abs(amount) * 100), 12, "0", true) + code + pad(vs, 10, "0", true) + "000000" + pad("", 4, "0") +
    pad("", 10, "0") + ddmmyy(date) + pad(name, 20) + "0" + "0203" + ddmmyy(date);
  const lines = ["074" + pad("123456789", 16, "0", true) + pad("ZKUSEBNI UCET", 20) + `01${m}${y.slice(2)}` + "0".repeat(63) + ddmmyy(`${month}-28`)];
  const karta = doklady.filter((d) => d.month === month && d.uhrada !== "pokladna");
  karta.forEach((d, i) => {
    if (i === 1) return; // jeden doklad ve výpisu chybí (zaplacený jinak nebo jindy)
    const date = i === 0 ? shift(d.kdy, 2) : d.kdy; // u prvního se datum liší
    lines.push(line(d.kolik, "1", date, d.co.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "")));
  });
  lines.push(line(2000, "1", `${month}-10`, "VYBER ATM PRAHA"));
  lines.push(line(649, "1", `${month}-15`, "ALZA.CZ"));
  lines.push(line(85, "1", `${month}-28`, "POPLATEK ZA VEDENI"));
  for (const p of prijmy.filter((x) => x.month === month)) lines.push(line(p.kolik, "2", p.kdy, p.co.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "")));
  for (const z of zapujcky.filter((x) => x.kdy.startsWith(month))) lines.push(line(z.kolik, "2", z.kdy, `VKLAD ${z.who.toUpperCase()}`));
  return lines.join("\r\n");
}

// ---------- další formáty výpisu: XML (camt.053, Fio) a CSV ----------
// Všechno se čte jen v telefonu / počítači, nic se nikam neposílá.


/** Částka z výpisu: české i anglické zápisy, typografické mínus. */
function amountOf(s) {
  const t = String(s ?? "").replace(/[−–]/g, "-").replace(/\s/g, "");
  const neg = /^-|-$|^\(.*\)$/.test(t.replace(/[^\d,.()\-]/g, ""));
  const n = parseAmount(t.replace(/-/g, ""));
  return n == null ? null : neg ? -n : n;
}

/** Datum z výpisu -> "RRRR-MM-DD" (14.12.2026, 14. 12. 26, 2026-12-14, 14/12/2026, s časem i bez). */
export function dateOf(s) {
  const t = String(s ?? "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{2,4})/.exec(t);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

const strip0 = (s) => String(s ?? "").trim().replace(/^0+/, "");

function finish(out) {
  out.txs = out.txs.filter((t) => t.date && t.amount != null && t.amount !== 0);
  out.txs.forEach((t, i) => { if (!t.id) t.id = `tx-${t.date}-${i + 1}`; });
  const dates = out.txs.map((t) => t.date).sort();
  out.from = out.from || dates[0] || null;
  out.to = out.to || dates[dates.length - 1] || null;
  return out;
}

// --- XML ---

const unxml = (s) => String(s ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&").trim();
/** Všechny bloky <Tag>…</Tag> (s jakýmkoli prefixem jmenného prostoru). */
function blocks(xml, tag) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, "g");
  return [...String(xml).matchAll(re)].map((m) => m[1]);
}
/** První hodnota cesty "A/B/C" v bloku. */
function pick(xml, path) {
  let cur = [xml];
  for (const tag of path.split("/")) {
    cur = cur.flatMap((x) => blocks(x, tag));
    if (!cur.length) return "";
  }
  return unxml(cur[0]);
}
/** VS/KS/SS z textu typu "/VS123/SS456/KS0308" nebo "VS:123". */
function symbols(text) {
  const g = (k) => (new RegExp(`(?:^|[/\\s,;])${k}[:\\s/]*([0-9]{1,10})`, "i").exec(text) || [])[1] || "";
  return { vs: strip0(g("VS")), ks: strip0(g("KS")), ss: strip0(g("SS")) };
}

/** ISO 20022 camt.053 / camt.052 (většina českých bank: ČSOB, KB, ČS, Raiffeisen, Moneta…). */
export function parseCamt(xml) {
  const out = { account: pick(xml, "Acct/Id/Othr/Id") || pick(xml, "Acct/Id/IBAN"), from: null, to: null, txs: [] };
  out.from = dateOf(pick(xml, "FrToDt/FrDtTm")) || null;
  out.to = dateOf(pick(xml, "FrToDt/ToDtTm")) || null;
  for (const e of blocks(xml, "Ntry")) {
    const amt = amountOf(pick(e, "Amt"));
    const debit = pick(e, "CdtDbtInd").toUpperCase() === "DBIT";
    const refs = [pick(e, "EndToEndId"), pick(e, "Strd/CdtrRefInf/Ref"), pick(e, "Ustrd"), pick(e, "AddtlNtryInf")].join(" ");
    const sym = symbols(refs);
    const party = debit ? pick(e, "RltdPties/Cdtr/Nm") || pick(e, "RltdPties/Cdtr/Pty/Nm") : pick(e, "RltdPties/Dbtr/Nm") || pick(e, "RltdPties/Dbtr/Pty/Nm");
    const acct = debit ? pick(e, "RltdPties/CdtrAcct/Id/Othr/Id") || pick(e, "RltdPties/CdtrAcct/Id/IBAN") : pick(e, "RltdPties/DbtrAcct/Id/Othr/Id") || pick(e, "RltdPties/DbtrAcct/Id/IBAN");
    const ustrd = blocks(e, "Ustrd").map(unxml).join(" ");
    const info = pick(e, "AddtlNtryInf") || pick(e, "AddtlTxInf");
    out.txs.push({
      id: pick(e, "NtryRef") || pick(e, "AcctSvcrRef") || "",
      date: dateOf(pick(e, "BookgDt/Dt") || pick(e, "BookgDt/DtTm") || pick(e, "ValDt/Dt")),
      amount: amt == null ? null : debit ? -Math.abs(amt) : Math.abs(amt),
      name: party || info || ustrd,
      vs: sym.vs, ks: sym.ks, ss: sym.ss,
      counter: acct,
      note: [ustrd, info].filter((x, i, a) => x && x !== party && a.indexOf(x) === i).join(" "),
    });
  }
  return finish(out);
}

/** XML výpis z Fio banky (AccountStatement / TransactionList). */
export function parseFioXml(xml) {
  const out = { account: pick(xml, "Info/accountId"), from: dateOf(pick(xml, "Info/dateStart")), to: dateOf(pick(xml, "Info/dateEnd")), txs: [] };
  for (const t of blocks(xml, "Transaction")) {
    const col = (n) => { const m = new RegExp(`<column_${n}\\b[^>]*>([\\s\\S]*?)</column_${n}>`).exec(t); return m ? unxml(m[1]) : ""; };
    out.txs.push({
      id: col(22), date: dateOf(col(0)), amount: amountOf(col(1)),
      name: col(10) || col(7) || col(8) || col(25), vs: strip0(col(5)), ks: strip0(col(4)), ss: strip0(col(6)),
      counter: col(2) ? `${col(2)}${col(3) ? "/" + col(3) : ""}` : "",
      note: [col(16), col(7), col(25)].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i && x !== (col(10) || col(7))).join(" "),
    });
  }
  return finish(out);
}

// --- CSV ---

/** Rozdělí CSV na řádky a buňky (uvozovky, "" uvnitř, zalomení v uvozovkách). */
export function splitCsv(text, sep) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"' && cell.trim() === "") { q = true; cell = ""; }
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim()));
}

// názvy sloupců v CSV různých bank (bez diakritiky, malými písmeny); první shoda vyhrává
const COLS = {
  date: ["datum zauctovani", "datum provedeni", "datum transakce", "datum pohybu", "zauctovano", "datum", "booking date", "date", "den", "splatnost"],
  date2: ["odeslano", "datum odeslani"],
  amount: ["castka v mene uctu", "zauctovana castka", "castka", "objem", "obrat", "amount"],
  debit: ["debet", "odchozi", "vydaj", "na vrub", "debit"],
  credit: ["kredit", "prichozi", "prijem", "ve prospech", "credit"],
  vs: ["variabilni symbol", "var symbol", "vs"],
  ks: ["konstantni symbol", "konst symbol", "ks"],
  ss: ["specificky symbol", "spec symbol", "ss"],
  name: ["nazev uctu prijemce", "nazev protiuctu", "nazev protistrany", "nazev uctu protistrany", "protistrana", "nazev obchodnika", "obchodnik", "misto transakce", "nazev prijemce", "prijemce", "platce", "counterparty", "nazev"],
  counter: ["protiucet", "cislo protiuctu", "ucet protistrany", "cislo uctu protistrany"],
  desc: ["popis platby", "popis transakce", "popis"],
  note: ["zprava pro prijemce", "zprava", "popis transakce", "poznamka", "popis", "detail", "message", "identifikace transakce", "uzivatelska identifikace"],
  id: ["id pohybu", "id transakce", "reference banky", "reference"],
};

function findCols(head) {
  const h = head.map((x) => norm(x));
  const taken = new Set();
  const out = {};
  for (const [key, names] of Object.entries(COLS)) {
    for (const n of names) {
      const i = h.findIndex((x, j) => !taken.has(j) && (x === n || (n.length > 3 && x.startsWith(n))));
      if (i >= 0) { out[key] = i; taken.add(i); break; }
    }
  }
  return out;
}

/** CSV výpis z jakékoli české banky: oddělovač, hlavička i sloupce se poznají samy. */
export function parseCsvStatement(text) {
  const lines = text.split(/\r?\n/).slice(0, 40);
  const sep = [";", ",", "\t", "|"].map((s) => [s, lines.reduce((a, l) => a + l.split(s).length - 1, 0)]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = splitCsv(text, sep);
  let hi = -1, cols = null;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const c = findCols(rows[i]);
    if (c.date != null && (c.amount != null || c.debit != null || c.credit != null)) { hi = i; cols = c; break; }
  }
  const out = { account: "", from: null, to: null, txs: [], format: "csv" };
  if (hi < 0) return out;
  // číslo účtu bývá nad hlavičkou ("Číslo účtu: 123/0800")
  for (const r of rows.slice(0, hi)) { const m = /(\d[\d-]{4,}\/\d{4})/.exec(r.join(" ")); if (m) { out.account = m[1]; break; } }
  for (const r of rows.slice(hi + 1)) {
    if (r.every((x) => !x)) continue;
    const get = (k) => (cols[k] != null ? r[cols[k]] ?? "" : "");
    let amount = cols.amount != null ? amountOf(get("amount")) : null;
    if (amount == null) {
      const d = amountOf(get("debit")), c = amountOf(get("credit"));
      if (d) amount = -Math.abs(d); else if (c) amount = Math.abs(c);
    }
    out.txs.push({
      id: get("id") ? `${get("id")}` : "",
      date: dateOf(get("date2")) || dateOf(get("date")), amount, // u karty je „odesláno“ den nákupu
      name: get("name") || get("desc") || get("note"), vs: strip0(get("vs")), ks: strip0(get("ks")), ss: strip0(get("ss")),
      counter: get("counter"), note: [get("desc"), get("note")].filter((x) => x && x !== (get("name") || get("desc") || get("note"))).join(" "),
    });
  }
  return finish(out);
}

/** SWIFT MT940 (nabízí ho Moneta a další banky). */
export function parseMT940(text) {
  const out = { account: "", from: null, to: null, txs: [] };
  const fields = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(line);
    if (m) fields.push([m[1], m[2]]);
    else if (fields.length && line.trim() && !/^-}?$/.test(line.trim())) fields[fields.length - 1][1] += "\n" + line;
  }
  let last = null;
  for (const [tag, val] of fields) {
    if (tag === "25") out.account = out.account || val.trim();
    else if (tag === "61") {
      const m = /^(\d{2})(\d{2})(\d{2})(\d{4})?(R?[CD])[A-Z]?([\d,.]+)/.exec(val.replace(/\s/g, ""));
      if (!m) { last = null; continue; }
      const amount = amountOf(m[6]);
      const credit = m[5] === "C" || m[5] === "RD";
      last = { id: (/\/\/(\S+)/.exec(val) || [])[1] || "", date: `20${m[1]}-${m[2]}-${m[3]}`, amount: amount == null ? null : credit ? Math.abs(amount) : -Math.abs(amount), name: "", vs: "", ks: "", ss: "", counter: "", note: "" };
      out.txs.push(last);
    } else if (tag === "86" && last) {
      const flat = val.replace(/\n/g, "");
      const sub = {};
      for (const m of flat.matchAll(/\?(\d{2})([^?]*)/g)) sub[m[1]] = (sub[m[1]] || "") + m[2];
      const text = Object.keys(sub).length ? ["20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "60", "61", "62", "63"].map((k) => sub[k] || "").join(" ").replace(/\s+/g, " ").trim() : val.replace(/\n/g, " ").trim();
      const sym = symbols(`${text} ${flat}`);
      last.vs = sym.vs; last.ks = sym.ks; last.ss = sym.ss;
      last.name = ((sub["32"] || "") + (sub["33"] || "")).trim() || text.slice(0, 60);
      last.counter = sub["31"] ? `${sub["31"]}${sub["30"] ? "/" + sub["30"] : ""}` : "";
      last.note = text;
    }
  }
  return finish(out);
}

/**
 * Očekávané příjmy (vydané faktury) k platbám z výpisu: stejná částka, a když má faktura VS, tak i VS.
 * Bez VS se páruje jen tehdy, když je kandidát jediný. Vrací [{ exp, tx }].
 */
export function matchExpected(txs, expected) {
  const used = new Set();
  const out = [];
  for (const exp of [...expected].sort((a, b) => (a.splatnost < b.splatnost ? -1 : 1))) {
    const from = exp.vystaveno ? new Date(Date.parse(exp.vystaveno) - 5 * 86400000).toISOString().slice(0, 10) : "";
    const cands = txs.filter((t) => t.amount > 0 && !used.has(t.id) && Math.abs(t.amount - Number(exp.kolik)) < 0.01 && (!from || t.date >= from));
    const ev = strip0(exp.vs);
    let tx = ev ? cands.find((t) => strip0(t.vs) === ev) : null;
    if (!tx) {
      const ok = cands.filter((t) => !ev || !t.vs);
      if (ok.length === 1) tx = ok[0];
    }
    if (tx) { used.add(tx.id); out.push({ exp, tx }); }
  }
  return out;
}

/** Výpis v jakémkoli podporovaném formátu: GPC, XML (camt.053, Fio) nebo CSV. */
export function parseStatement(text, fileName = "") {
  const t = String(text).replace(/^﻿/, "");
  const head = t.slice(0, 2000);
  if (/^\s*<\?xml|^\s*</.test(head)) {
    if (/<(?:[\w-]+:)?Ntry[\s>]/.test(t)) return { ...parseCamt(t), format: "xml" };
    if (/<AccountStatement|<TransactionList/.test(t)) return { ...parseFioXml(t), format: "xml" };
    return { account: "", from: null, to: null, txs: [], format: "xml" };
  }
  if (/^07[45]/m.test(head) || /\.gpc$/i.test(fileName)) return { ...parseGPC(t), format: "gpc" };
  if (/^:(20|25|60F):/m.test(head) && /^:61:/m.test(t)) return { ...parseMT940(t), format: "mt940" };
  return parseCsvStatement(t);
}
