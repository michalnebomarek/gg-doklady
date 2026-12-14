// Výpis z banky: načtení souboru GPC (formát ABO, který dávají české banky)
// a porovnání s doklady, příjmy a zápůjčkami. Všechno běží jen v telefonu.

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
export function reconcile(txs, { doklady = [], prijmy = [], zapujcky = [], resolved = {} }, period = null) {
  const matched = [];
  const used = new Set();
  const pending = [];

  // 1) ručně vyřešené platby (poplatek banky apod.)
  for (const tx of txs) {
    const r = resolved[tx.id];
    if (r?.type === "ignore") matched.push({ tx, kind: "ignore", item: r, dateDiff: 0, amountDiff: 0 });
    else pending.push(tx);
  }

  // kandidáti: co může odpovídat odchozí / příchozí platbě
  const outgoing = [];
  for (const d of doklady) if (d.uhrada !== "pokladna") outgoing.push({ kind: d.typ === "vyber" ? "vyber" : "doklad", item: d, amount: Number(d.kolik), date: d.kdy, eur: d.eur, vs: d.vs, key: `d:${d.id}` });
  for (const z of zapujcky) for (const s of z.splatky || []) outgoing.push({ kind: "splatka", item: { ...s, zapujcka: z }, amount: Number(s.kolik), date: s.kdy, key: `s:${z.id}:${s.id}` });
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
  pairs.sort((a, b) => a.s - b.s);
  const txDone = new Set();
  for (const { tx, c } of pairs) {
    if (txDone.has(tx.id) || used.has(c.key)) continue;
    txDone.add(tx.id);
    used.add(c.key);
    matched.push({ tx, kind: c.kind, item: c.item, key: c.key, dateDiff: days(tx.date, c.date), amountDiff: Math.round((Math.abs(tx.amount) - c.amount) * 100) / 100 });
  }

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
