// Čistá logika appky: číslování, názvy souborů, návrh kategorie a akce,
// duplicity, vyrovnání. Nic tady nesahá na síť ani na úložiště,
// takže se to dá testovat (tests/logic.test.mjs).

/** "2026-12-14" -> "2026-12" */
export function monthOf(isoDate) {
  return String(isoDate).slice(0, 7);
}

/** Další volné číslo dokladu v měsíci: nejvyšší použité + 1. Řádky "+" se nepočítají. */
export function nextNumber(dokladyInMonth) {
  let max = 0;
  for (const d of dokladyInMonth) {
    const n = Number(d.num);
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max + 1;
}

/** Díry v číslování (např. 1, 2, 4 -> [3]). */
export function numberGaps(dokladyInMonth) {
  const nums = new Set(dokladyInMonth.filter((d) => d.num != null).map((d) => Number(d.num)).filter((n) => Number.isInteger(n) && n > 0));
  const max = Math.max(0, ...nums);
  const gaps = [];
  for (let i = 1; i <= max; i++) if (!nums.has(i)) gaps.push(i);
  return gaps;
}

/** Čísla použitá víckrát. */
export function duplicateNumbers(dokladyInMonth) {
  const seen = new Map();
  for (const d of dokladyInMonth) if (d.num != null) seen.set(d.num, (seen.get(d.num) || 0) + 1);
  return [...seen].filter(([, c]) => c > 1).map(([n]) => n);
}

const BAD_CHARS = /[\\/:*?"<>|#%\u0000-\u001f]/g;

/** Přípona souboru z názvu nebo MIME typu, malými písmeny. */
export function extensionOf(fileName = "", mime = "") {
  const m = /\.([a-z0-9]{1,5})$/i.exec(fileName);
  if (m) return m[1].toLowerCase().replace("jpeg", "jpg");
  const map = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/webp": "webp" };
  return map[mime] || "bin";
}

/**
 * Název souboru dokladu: RRRR-MM_NN.ext, volitelně s dovětkem.
 * fileName("2026-11", 7, "pdf") -> "2026-11_07.pdf"
 * fileName("2026-11", 7, "pdf", "finální faktura") -> "2026-11_07_finální faktura.pdf"
 */
export function fileName(month, num, ext, suffix = "", kdy = null) {
  const clean = String(suffix || "").replace(BAD_CHARS, "").replace(/\s+/g, " ").trim();
  return `${docBase(month, num, kdy)}${clean ? "_" + clean : ""}.${ext}`;
}

/** Od prosince 2026 (Michal 2026-12-15) začíná název souboru datem: RR-MM-DD_NN. Starší měsíce RRRR-MM_NN. */
export const DATE_NAMES_FROM = "2026-12";

/** Začátek názvu souboru dokladu: "26-12-14_03" (od prosince 2026) nebo "2026-11_07" (starší). */
export function docBase(month, num, kdy = null) {
  const nn = String(num).padStart(2, "0");
  if (kdy && month >= DATE_NAMES_FROM && /^\d{4}-\d{2}-\d{2}$/.test(kdy)) return `${kdy.slice(2)}_${nn}`;
  return `${month}_${nn}`;
}

/** Název souboru s novým začátkem (číslo / datum), zbytek (dovětek, přípona) zůstane. Cizí názvy beze změny. */
export function rebaseFileName(name, base) {
  const m = /^(\d{4}-\d{2}_\d{2,}|\d{2}-\d{2}-\d{2}_\d{2,})(?=[_.]|$)/.exec(String(name));
  return m ? base + String(name).slice(m[0].length) : name;
}

/** Datum "RRRR-MM-DD" jako číslo dne pro Google Sheets (pak ho Sheets ukáže podle formátu buňky). */
export function sheetSerial(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return iso;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000);
}

/** Název souboru příjmu: RRRR-MM_P_NN.ext (vlastní řada, aby se nepletla s doklady). */
export function incomeFileName(month, num, ext, kdy = null) {
  const base = kdy && month >= DATE_NAMES_FROM && /^\d{4}-\d{2}-\d{2}$/.test(kdy) ? kdy.slice(2) : month;
  return `${base}_P${String(num).padStart(2, "0")}.${ext}`;
}

/** Normalizace textu pro porovnávání: malá písmena, bez diakritiky, jen písmena a čísla. */
export function norm(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokens(text) {
  return norm(text).split(" ").filter((t) => t.length >= 3);
}

/**
 * Navrhne hodnotu (kategorii nebo akci) pro popis.
 * rules: [{ name, keywords: [..], learned: [..] }]
 * history: [{ co, value }] starší záznamy (nejnovější na konci)
 * Vrací { value, reason } kde reason je "naučeno" | "podle historie" | "klíčové slovo" | null.
 */
export function suggest(text, rules, history = [], fallback = null) {
  const n = norm(text);
  if (!n) return { value: fallback, reason: null };

  // 1) naučené popisy (přesná shoda)
  for (const r of rules) {
    if ((r.learned || []).some((l) => norm(l) === n)) return { value: r.name, reason: "naučeno" };
  }
  // 2) historie: stejný popis, jinak nejvíc společných slov
  const known = new Set(rules.map((r) => r.name));
  const hist = history.filter((h) => h.value && known.has(h.value));
  for (let i = hist.length - 1; i >= 0; i--) {
    if (norm(hist[i].co) === n) return { value: hist[i].value, reason: "podle historie" };
  }
  const tk = new Set(tokens(text));
  let best = null;
  let bestScore = 0;
  for (let i = hist.length - 1; i >= 0; i--) {
    const score = tokens(hist[i].co).filter((t) => tk.has(t)).length;
    if (score > bestScore) { best = hist[i]; bestScore = score; }
  }
  if (best) return { value: best.value, reason: "podle historie" };

  // 3) klíčová slova (začátek slova, bez diakritiky). Když sedí víc kategorií,
  //    vyhraje ta, jejíž slovo je v popisu nejdřív ("Shoptet předplatné" -> e-shop).
  const words = n.split(" ");
  let hitRule = null;
  let hitPos = Infinity;
  for (const r of rules) {
    for (const kw of r.keywords || []) {
      const k = norm(kw);
      if (!k) continue;
      let pos;
      if (k.includes(" ")) {
        const i = n.indexOf(k);
        pos = i < 0 ? -1 : n.slice(0, i).split(" ").filter(Boolean).length;
      } else {
        pos = words.findIndex((w) => w.startsWith(k));
      }
      if (pos >= 0 && pos < hitPos) { hitRule = r; hitPos = pos; }
    }
  }
  if (hitRule) return { value: hitRule.name, reason: "klíčové slovo" };
  return { value: fallback, reason: null };
}

/** Přidá popis do naučených u vybraného pravidla a odebere ho z ostatních. Vrací nové pole. */
export function learn(rules, text, value) {
  const n = norm(text);
  if (!n) return rules;
  return rules.map((r) => {
    const learned = (r.learned || []).filter((l) => norm(l) !== n);
    if (r.name === value) learned.push(String(text).trim());
    return { ...r, learned };
  });
}

/** Nejčastější akce mezi doklady měsíce (akce často kopíruje měsíc). */
export function mostCommonAkce(dokladyInMonth) {
  const c = new Map();
  for (const d of dokladyInMonth) if (d.akce) c.set(d.akce, (c.get(d.akce) || 0) + 1);
  let best = null;
  let bestN = 0;
  for (const [a, n] of c) if (n > bestN) { best = a; bestN = n; }
  return best;
}

/** Možné duplicity: stejná částka a stejné datum. */
export function findDuplicates(doklady, { kolik, kdy, co = "", sizes = [] }, ignoreId = null) {
  const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
  const who = norm(co);
  const sz = new Set(sizes.filter((x) => Number(x) > 0).map(Number));
  return doklady.filter((d) => {
    if (d.id === ignoreId) return false;
    // stejný soubor (stejná velikost v bajtech)
    if (sz.size && (d.files || []).some((f) => sz.has(Number(f.size)))) return true;
    if (Number(d.kolik) !== Number(kolik)) return false;
    const when = d.kdy || d.splatnost;
    // stejná částka a stejný den, nebo stejná částka od stejného dodavatele do 40 dní
    return when === kdy || (who && norm(d.co) === who && when && kdy && days(when, kdy) <= 40);
  });
}

/** Součty měsíce: karta, pokladna, celkem. */
export function monthTotals(dokladyInMonth) {
  const t = { karta: 0, pokladna: 0, celkem: 0 };
  for (const d of dokladyInMonth) {
    if (d.mimo) continue; // tabulka ho v Celkem nemá
    const k = Number(d.kolik) || 0;
    t[d.uhrada === "pokladna" ? "pokladna" : "karta"] += k;
    t.celkem += k;
  }
  return t;
}

/**
 * Vyrovnání: kdo kolik zaplatil ze svého (pokladna), po měsících.
 * Vrací [{ month, people: [{ who, total, items }], total }] od nejnovějšího.
 */
export function settlement(doklady) {
  const byMonth = new Map();
  for (const d of doklady) {
    if (d.uhrada !== "pokladna" || d.mimo) continue; // osobní náklady firma nevrací
    const m = d.month || monthOf(d.kdy);
    if (!byMonth.has(m)) byMonth.set(m, new Map());
    const who = d.platil || "neuvedeno";
    const people = byMonth.get(m);
    if (!people.has(who)) people.set(who, { who, total: 0, items: [] });
    const p = people.get(who);
    p.total += Number(d.kolik) || 0;
    p.items.push(d);
  }
  return [...byMonth]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([month, people]) => {
      const list = [...people.values()].sort((a, b) => b.total - a.total);
      return { month, people: list, total: list.reduce((s, p) => s + p.total, 0) };
    });
}

/** Celkové součty za osobu přes všechny měsíce. */
export function settlementTotals(doklady) {
  const m = new Map();
  for (const d of doklady) {
    if (d.uhrada !== "pokladna" || d.mimo) continue; // osobní náklady firma nevrací
    const who = d.platil || "neuvedeno";
    m.set(who, (m.get(who) || 0) + (Number(d.kolik) || 0));
  }
  return [...m].map(([who, total]) => ({ who, total })).sort((a, b) => b.total - a.total);
}

/** Částka zadaná česky ("1 234,50", "1234.5", "1.234,50 Kč") -> číslo, nebo null. */
export function parseAmount(input) {
  let s = String(input ?? "").replace(/[^\d,.\-]/g, "");
  if (!s || s === "-") return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    // tisíce jedním, desetinné druhým oddělovačem
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma > -1) {
    s = s.replace(/,/g, (m, i) => (i === lastComma ? "." : ""));
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/**
 * Česká QR Platba (SPD) nebo QR Faktura (SID). Vrací { amount, currency, vs, date, dueDate, msg } nebo null.
 * "SPD*1.0*ACC:CZ...*AM:480.50*CC:CZK*X-VS:123*DT:20261220*MSG:Faktura 2026/15"
 */
export function parseQRPayment(text) {
  const s = String(text || "").trim();
  if (!/^(SPD|SID)\*/i.test(s)) return null;
  const fields = {};
  for (const part of s.split("*").slice(2)) {
    const i = part.indexOf(":");
    if (i > 0) fields[part.slice(0, i).toUpperCase()] = part.slice(i + 1);
  }
  const iso = (d) => (/^\d{8}$/.test(d || "") ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null);
  const amount = fields.AM != null ? Number(fields.AM) : null;
  return {
    amount: Number.isFinite(amount) ? amount : null,
    currency: (fields.CC || "CZK").toUpperCase(),
    vs: (fields["X-VS"] || fields.VS || "").replace(/^0+/, "") || null,
    date: iso(fields.DD), // datum vystavení (QR Faktura)
    dueDate: iso(fields.DT),
    msg: (fields.MSG || fields.ON || "").replace(/\+/g, " ").trim() || null,
  };
}

// ---------- faktury k zaplacení ----------

/** Počet dní od dneška do splatnosti (záporné = po splatnosti). Data "RRRR-MM-DD". */
export function daysUntil(due, today) {
  const t = (s) => { const [y, m, d] = String(s).split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(due) - t(today)) / 86400000);
}

/** "za 3 dny", "dnes", "2 dny po splatnosti" */
export function dueText(days) {
  if (days === 0) return "splatná dnes";
  if (days === 1) return "zaplatit zítra";
  const n = Math.abs(days);
  const dny = n === 1 ? "den" : n <= 4 ? "dny" : "dní";
  return days > 0 ? `zaplatit za ${n} ${dny}` : `${n} ${dny} po splatnosti`;
}

/**
 * Číslo pro fakturu zaplacenou dne payDate: zařadí se mezi doklady měsíce podle data.
 * rows: [{ num, kdy, own }] (own = doklad appky, jen ty jde přečíslovat).
 * Vrací { num, shift } – shift jsou čísla, která se posunou o +1 (od nejvyššího).
 * Když by se musel posunout ručně zapsaný řádek, faktura dostane prostě další volné číslo.
 */
export function numberByDate(rows, payDate) {
  const numbered = rows.filter((r) => r.num != null && Number.isInteger(Number(r.num)) && Number(r.num) > 0);
  const next = nextNumber(numbered);
  const later = numbered.filter((r) => r.kdy && String(r.kdy) > payDate);
  if (!later.length) return { num: next, shift: [] };
  const num = Math.min(...later.map((r) => Number(r.num)));
  const after = numbered.filter((r) => Number(r.num) >= num);
  if (after.some((r) => !r.own)) return { num: next, shift: [], manual: true };
  return { num, shift: [...new Set(after.map((r) => Number(r.num)))].sort((a, b) => b - a) };
}

/** Název souboru faktury, která čeká na zaplacení: "k zaplacení 2026-12-24 Shoptet.pdf" */
export function unpaidFileName(splatnost, co, ext, suffix = "") {
  const clean = (s) => String(s || "").replace(BAD_CHARS, "").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[.\s]+$/, "");
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(splatnost || "")) ? String(splatnost).slice(2) : splatnost;
  return `k zaplacení ${d} ${clean(co)}${suffix ? " " + clean(suffix) : ""}.${ext}`;
}

/** Kdy appka záznam vytvořila (id končí časem v ms, např. g-1765800000000). */
export function createdAt(id) {
  const m = /(\d{12,})$/.exec(String(id || ""));
  return m ? Number(m[1]) : 0;
}

/**
 * Stav účtu: ručně zadaný stav (start = { kolik, at }) mínus firemní platby z účtu
 * (karta, převod, výběr hotovosti; ne pokladna a ne osobní) plus příjmy, které appka
 * zapsala po zadání stavu. Bere aktuální hodnoty, takže úprava i smazání dokladu se projeví.
 */
export function accountBalance(start, doklady = [], prijmy = [], vyrovnani = []) {
  if (!start || start.kolik == null) return null;
  const after = (x) => createdAt(x.id) > Number(start.at || 0);
  let v = Number(start.kolik) || 0, out = 0, inc = 0, n = 0;
  for (const d of doklady) {
    if (d.fromSheet || !after(d) || d.osobni || d.mimo || d.uhrada === "pokladna") continue;
    out += Number(d.kolik) || 0; n++;
  }
  for (const p of prijmy) {
    if (!after(p)) continue;
    inc += Number(p.kolik) || 0; n++;
  }
  // vyrovnání firmy s někým z nás, zaplacené z firemního účtu
  for (const v of vyrovnani) {
    if (!v.ucet || !after(v)) continue;
    out += Number(v.kolik) || 0; n++;
  }
  v = v - out + inc;
  return { kolik: Math.round(v * 100) / 100, start: Number(start.kolik), at: start.at, vydaje: Math.round(out * 100) / 100, prijmy: Math.round(inc * 100) / 100, pohyby: n };
}

/** Hledání v dokladech: všechna slova dotazu musí sedět (název, kategorie, aktivita, poznámka), číslo hledá i částku. */
export function searchDoklady(list, query) {
  const words = norm(query).split(" ").filter(Boolean);
  const amount = parseAmount(query);
  const isNum = /^[\d\s.,-]+$/.test(String(query).trim()) && amount != null;
  return list.filter((d) => {
    if (isNum) {
      const k = Math.abs(Number(d.kolik) || 0);
      if (Math.abs(k - Math.abs(amount)) < 0.005) return true;
      if (String(Math.round(k)).includes(String(Math.round(Math.abs(amount))))) return true;
    }
    const hay = norm([d.co, d.kategorie, d.akce, d.pozn, d.platil].filter(Boolean).join(" "));
    return words.length && words.every((w) => hay.includes(w));
  }).sort((a, b) => (String(b.kdy || b.month) > String(a.kdy || a.month) ? 1 : -1));
}

/**
 * Kolik firma dluží každému z nás: částka z Michalova listu Vyrovnání (sloupec J, do listopadu 2026)
 * + neproplacená pokladna od prosince − vyrovnání zadaná v appce.
 */
export function debts(people, fromSheet = [], pokladna = new Map(), vyrovnani = []) {
  const names = [...new Set([...fromSheet.map((p) => p.who), ...pokladna.keys(), ...people, ...vyrovnani.map((v) => v.who)])];
  return names.map((who) => {
    const list = Math.round((fromSheet.find((p) => p.who === who)?.kolik || 0) * 100) / 100;
    const pok = Math.round((pokladna.get(who) || 0) * 100) / 100;
    const vyr = Math.round(vyrovnani.filter((v) => v.who === who).reduce((a, v) => a + (Number(v.kolik) || 0), 0) * 100) / 100;
    return { who, list, pokladna: pok, vyrovnano: vyr, zbyva: Math.round((list + pok - vyr) * 100) / 100 };
  });
}
