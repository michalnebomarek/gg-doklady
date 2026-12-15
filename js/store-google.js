// Úložiště napojené na Google Disk a účetní tabulku. Stejné rozhraní jako DemoStore.
//
// Co kam jde:
// - soubory: <Účetnictví>/<RRMM_Měsíc>/Karta|Pokladna, příjmy do <RRMM_Měsíc>/Příjmy, smlouvy do <Účetnictví>/Zápůjčky
// - měsíční list "<Měsíc RR>": řádek nad "Celkem" (A–I, číslo dokladu je proklik na soubor)
// - listy, které appka založí a spravuje: Kategorie, Akce, Příjmy, Zápůjčky, Pokladna, Přehled, _appka (skrytý)
// - _appka je deník appky: jen se do něj přidávají řádky, z něj se při startu složí stav.
// Appka nic nemaže. Přepisuje jen: součet "Celkem" (prostý SUM), datum platby po potvrzené opravě
// podle výpisu a vlastní list Přehled, který celý generuje sama.

import { DEFAULT_AKCE, DEFAULT_CATEGORIES } from "./defaults.js";
import { folderName, monthLabel, sheetName } from "./format.js";
import * as G from "./google.js";
import { learn, monthOf, nextNumber } from "./logic.js";
import { cellDate, findLayout, fstr, nextFromRows, rowValues, scanMonthRows, sumRanges } from "./sheet-logic.js";

const LOG = "_appka";
const MONTHS = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];
// tolerantní: "Listopad 26", "listopad 2026", "Listopad26", "Listopad_26"
const MONTH_SHEET = new RegExp(`^\\s*(${MONTHS.join("|")})[\\s_-]*(?:20)?(\\d{2})\\s*$`, "i");
const KC = { type: "CURRENCY", pattern: '#,##0.00 "Kč"' };
const EUR_FMT = { type: "CURRENCY", pattern: '#,##0.00 "€"' };
const DATE_FMT = { type: "DATE", pattern: "d. m. yyyy" };
const CHUNK = 40000; // max. znaků JSON v jedné buňce deníku

function sheetToMonth(title) {
  const m = MONTH_SHEET.exec(title);
  if (!m) return null;
  const i = MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase());
  return `20${m[2]}-${String(i + 1).padStart(2, "0")}`;
}

const APP_SHEETS = {
  [LOG]: [["čas", "druh", "id", "data"]],
  Kategorie: [["kategorie", "klíčová slova (oddělená čárkou)"]],
  Akce: [["akce", "klíčová slova (oddělená čárkou)"]],
  "Příjmy": [["měsíc", "co", "kolik", "kdy", "akce", "poznámka", "soubor"]],
  "Zápůjčky": [["typ", "kdo", "kolik", "kdy", "poznámka", "smlouva"]],
  Pokladna: [["měsíc", "č.", "co", "kolik", "kdo platil", "kdy", "", "kdo", "firma dluží"]],
};

export class GoogleStore {
  constructor() {
    this.mode = "google";
    this.cfg = G.loadConfig();
    this.sid = this.cfg.sheetId;
    this.db = null;
    this.monthCache = new Map(); // month -> { rows, at }
    this.warnings = [];
  }

  // ---------- start ----------

  async init() {
    await G.getToken();
    const meta = await G.sheetMeta(this.sid);
    this.sheets = new Map(meta.sheets.map((s) => [s.properties.title, s.properties]));
    this.title = meta.properties.title;
    this.S = G.argSep(meta.properties.locale);
    await this.ensureAppSheets();
    try { await this.tidyAppSheets(); } catch (e) { this.warnings.push(`pomocné listy se nepodařilo uklidit: ${e.message}`); }
    await this.loadLog();
    await this.loadLists();
    return this;
  }

  /** Skutečný název listu appky (když v tabulce už je cizí list se stejným jménem, appka má svůj „… (appka)“). */
  N(t) {
    return this.names?.[t] || t;
  }

  async ensureAppSheets() {
    // Cizí list se stejným jménem nikdy nepoužijeme (nepřepisujeme ho ani do něj nepřidáváme).
    this.names = {};
    const all = [...Object.keys(APP_SHEETS), "Přehled"];
    const present = all.filter((t) => this.sheets.has(t));
    const heads = await G.batchGet(this.sid, present.map((t) => G.rng(t, "A1:I1")), "FORMATTED_VALUE");
    present.forEach((t, i) => {
      const got = (heads[i][0] || []).map((v) => String(v).trim());
      const want = t === "Přehled" ? ["náklady podle kategorií"] : APP_SHEETS[t][0];
      const mine = want.every((w, j) => !w || got[j] === w);
      if (!mine) this.names[t] = `${t} (appka)`;
    });
    const missing = Object.keys(APP_SHEETS).filter((t) => !this.sheets.has(this.N(t)));
    if (!missing.length) return;
    const res = await G.batchUpdate(this.sid, missing.map((title) => ({
      addSheet: { properties: { title: this.N(title), hidden: title === LOG } },
    })));
    for (const r of res.replies) this.sheets.set(r.addSheet.properties.title, r.addSheet.properties);
    for (const t of missing) {
      const rows = [...APP_SHEETS[t]];
      if (t === "Kategorie") rows.push(...DEFAULT_CATEGORIES.map((c) => [c.name, c.keywords.join(", ")]));
      if (t === "Akce") rows.push(...DEFAULT_AKCE.map((a) => [a.name, a.keywords.join(", ")]));
      if (t === "Pokladna") rows[1] = ["", "", "", "", "", "", "", `=QUERY(A2:F${this.S}"select E, sum(D) where E is not null group by E label E '', sum(D) ''"${this.S}0)`];
      await G.updateValues(this.sid, G.rng(this.N(t), "A1"), rows);
    }
  }

  async loadLog() {
    const rows = await G.getValues(this.sid, G.rng(LOG, "A2:D"));
    const db = { doklady: [], prijmy: [], zapujcky: [], people: ["Michal", "Martin", "Václav"], learnedCat: {}, learnedAkce: {}, folders: {}, vypisy: {}, vyreseno: {}, proplaceno: [], uzaverky: {} };
    const parts = new Map();
    for (const [, kind, id, json] of rows) {
      let data;
      if (kind === "část") { parts.set(id, (parts.get(id) || "") + json); continue; }
      try { data = JSON.parse(parts.has(id) && kind !== "část" ? parts.get(id) + (json || "") : json); } catch { continue; }
      parts.delete(id);
      this.apply(db, kind, id, data);
    }
    this.db = db;
  }

  /** Jeden záznam deníku -> stav. */
  apply(db, kind, id, data) {
    const upsert = (list, rec) => {
      const i = list.findIndex((x) => x.id === rec.id);
      if (i >= 0) list[i] = { ...list[i], ...rec };
      else list.push(rec);
    };
    switch (kind) {
      case "doklad": upsert(db.doklady, { ...data, id }); break;
      case "prijem": upsert(db.prijmy, { ...data, id }); break;
      case "zapujcka": upsert(db.zapujcky, { ...data, id }); break;
      case "slozky": db.folders[id] = data; break;
      case "vypis": db.vypisy[id] = data; break;
      case "vyreseno": if (data) db.vyreseno[id] = data; else delete db.vyreseno[id]; break;
      case "proplaceno": db.proplaceno.push(data); break;
      case "neproplaceno": db.proplaceno = db.proplaceno.filter((p) => !(p.month === data.month && p.who === data.who)); break;
      case "uzaverka": if (data) db.uzaverky[id] = data; else delete db.uzaverky[id]; break;
      case "lidi": db.people = data; break;
      case "naucenoKat": db.learnedCat[data.text] = data.value; break;
      case "naucenoAkce": db.learnedAkce[data.text] = data.value; break;
      default: break;
    }
  }

  async log(kind, id, data) {
    const json = JSON.stringify(data);
    const now = new Date().toISOString();
    const rows = [];
    if (json.length > CHUNK) {
      for (let i = 0; i < json.length - CHUNK; i += CHUNK) rows.push([now, "část", id, json.slice(i, i + CHUNK)]);
      rows.push([now, kind, id, json.slice(Math.floor((json.length - 1) / CHUNK) * CHUNK)]);
    } else rows.push([now, kind, id, json]);
    // apostrof na začátku by Sheets bral jako text navíc; JSON začíná { nebo [, takže je to v pořádku
    await G.appendValues(this.sid, G.rng(LOG, "A:D"), rows, true);
    this.apply(this.db, kind, id, data);
  }

  async loadLists() {
    const [cats, akce] = await G.batchGet(this.sid, [G.rng(this.N("Kategorie"), "A2:B"), G.rng(this.N("Akce"), "A2:B")], "FORMATTED_VALUE");
    const split = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
    this.cats = cats.filter((r) => r[0]).map((r) => ({ name: String(r[0]).trim(), keywords: split(r[1]), learned: [] }));
    this.akceList = akce.filter((r) => r[0]).map((r) => ({ name: String(r[0]).trim(), keywords: split(r[1]), learned: [] }));
  }

  withLearned(list, learned) {
    return list.map((r) => ({ ...r, learned: Object.entries(learned).filter(([, v]) => v === r.name).map(([t]) => t) }));
  }

  // ---------- měsíce: složky a listy ----------

  monthSheets() {
    return [...this.sheets.keys()].map((t) => ({ title: t, month: sheetToMonth(t) })).filter((x) => x.month).sort((a, b) => (a.month < b.month ? -1 : 1));
  }

  /** Skutečný název listu měsíce v tabulce (může se lišit zápisem), jinak nový název. */
  monthTitle(month) {
    const found = this.monthSheets().find((x) => x.month === month);
    return found ? found.title : sheetName(month);
  }

  /** Co appka v tabulce vidí: měsíční listy a kolik z nich přečte řádků. Jen pro Michala na obrazovce. */
  async diagnose() {
    const all = [...this.sheets.keys()];
    const months = this.monthSheets();
    const out = [];
    for (const m of months) {
      try {
        const { rows, skipped, layout, values } = await this.sheetRows(m.month, true);
        const sum = rows.reduce((a, r) => a + (Number(r.kolik) || 0), 0);
        const tv = layout && layout.total ? Number((values[layout.totalRow] || [])[layout.cols.kolik]) : NaN;
        // řádky dokladů, které vzorec Celkem nepočítá (jen tvar vzorce, ne data)
        const { formula } = await this.sheetRows(m.month);
        const outside = layout?.sumRanges ? rows.filter((r) => !layout.sumRanges.some(([a, b]) => r.row + 1 >= a && r.row + 1 <= b)).map((r) => r.row + 1) : [];
        const headerIn = layout?.sumRanges ? layout.sumRanges.some(([a, b]) => layout.headerRow + 1 >= a && layout.headerRow + 1 <= b) : false;
        const fixable = /^=\s*SUM\(\s*\$?[A-Z]\$?\d+\s*:\s*\$?[A-Z]\$?\d+\s*\)\s*$/i.test(formula) && (outside.length > 0 || headerIn);
        out.push({ title: m.title, month: m.month, rows: rows.length, ok: !!layout, sum, celkem: Number.isFinite(tv) ? tv : null,
          skipped: skipped.length, skippedSum: skipped.reduce((a, r) => a + r.kolik, 0),
          head: layout ? (values[layout.headerRow] || []).map((v) => String(v).trim()).filter(Boolean).join(" · ") : "", std: layout?.std,
          hasNum: layout?.hasNum, formula: formula.startsWith("=") ? formula : "", outside, fixable, headerIn });
      } catch (e) {
        out.push({ title: m.title, month: m.month, rows: 0, ok: false, err: e.message });
      }
    }
    const other = all.filter((t) => !months.some((m) => m.title === t) && !(t in APP_SHEETS && !this.names[t]) && !Object.values(this.names).includes(t));
    return { months: out, other };
  }

  hasMonthFolders(month) {
    const f = this.db.folders[month];
    return !!(f?.karta && f?.pokladna);
  }

  /** Složka měsíce s Karta, Pokladna (a Příjmy). Založí, co chybí. */
  async ensureMonthFolders(month) {
    let f = this.db.folders[month];
    if (f?.karta && f?.pokladna) return f;
    const monthFolder = f?.month ? { id: f.month } : await G.ensureFolder(folderName(month), this.cfg.rootFolderId);
    const karta = f?.karta ? { id: f.karta } : await G.ensureFolder("Karta", monthFolder.id);
    const pokladna = f?.pokladna ? { id: f.pokladna } : await G.ensureFolder("Pokladna", monthFolder.id);
    f = { month: monthFolder.id, karta: karta.id, pokladna: pokladna.id, prijmy: f?.prijmy || null };
    await this.log("slozky", month, f);
    return f;
  }

  /** Ručně připojené existující složky měsíce (vybrané přes Picker). */
  async attachMonthFolders(month, picked) {
    const by = (n) => picked.find((p) => p.name.trim().toLowerCase() === n)?.id;
    const cur = this.db.folders[month] || {};
    const f = { ...cur, karta: by("karta") || cur.karta, pokladna: by("pokladna") || cur.pokladna };
    if (!f.karta || !f.pokladna) throw new Error("vyber obě složky: Karta i Pokladna");
    f.month = f.month || null;
    await this.log("slozky", month, f);
    return f;
  }

  async ensureMonthSheet(month) {
    const title = this.monthTitle(month);
    if (this.sheets.has(title)) return title;
    // založí se jako kopie posledního měsíce, z kopie se smažou položky (je to nový list appky)
    const prev = this.monthSheets().filter((s) => s.month < month).pop() || this.monthSheets().pop();
    if (!prev) throw new Error("v tabulce není žádný měsíční list, podle kterého by šel založit nový");
    const src = this.sheets.get(prev.title);
    const res = await G.batchUpdate(this.sid, [{ duplicateSheet: { sourceSheetId: src.sheetId, newSheetName: title, insertSheetIndex: src.index + 1 } }]);
    const props = res.replies[0].duplicateSheet.properties;
    this.sheets.set(title, props);
    const values = await G.getValues(this.sid, G.rng(title, "A1:I"));
    const layout = findLayout(values);
    if (layout && layout.total) {
      const requests = [];
      if (layout.totalRow - layout.headerRow > 1) {
        requests.push({ deleteDimension: { range: { sheetId: props.sheetId, dimension: "ROWS", startIndex: layout.headerRow + 1, endIndex: layout.totalRow } } });
      }
      if (requests.length) await G.batchUpdate(this.sid, requests);
      const totalRow1 = layout.headerRow + 2; // Celkem je teď hned pod hlavičkou
      const folders = await this.ensureMonthFolders(month);
      const totalVals = (await G.getFormulas(this.sid, G.rng(title, `A${totalRow1}:I${totalRow1}`)))[0] || [];
      // nový list: součet zatím prázdný (C hlavičky je text), první doklad ho rozšíří
      await G.updateValues(this.sid, G.rng(title, `C${totalRow1}`), [[`=SUM(C${layout.headerRow + 1}:C${layout.headerRow + 1})`]]);
      const linkCol = totalVals.findIndex((v) => /link|HYPERLINK/i.test(String(v)));
      if (linkCol >= 0) {
        const c = String.fromCharCode(65 + linkCol);
        await G.updateValues(this.sid, G.rng(title, `${c}${totalRow1}`), [[`=HYPERLINK(${fstr(G.folderUrl(folders.month || folders.karta))}${this.S}"link")`]]);
      }
      // nový list appky dostane minimalistický vzhled
      await G.batchUpdate(this.sid, this.formatRequests(props.sheetId, { headerRow: layout.headerRow, totalRow: layout.headerRow + 1 }));
    }
    await this.rebuildPrehled();
    return title;
  }

  /**
   * Minimalistický vzhled měsíčního listu: šedá tučná hlavička, bílé řádky, Celkem tučně s čarou.
   * Mění jen formát (barvy, písmo, čáry, formát čísel), nikdy hodnoty.
   */
  formatRequests(sheetId, layout) {
    const h = layout.headerRow, t = layout.totalRow;
    const c = layout.cols || { kolik: 2, eur: 3, kdy: 5 };
    const width = Math.max(9, ...Object.values(c).map((x) => x + 1));
    const R = (r0, r1, c0 = 0, c1 = width) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
    const ink = { red: 0.13, green: 0.13, blue: 0.13 };
    const line = (g) => ({ style: "SOLID", width: 1, color: { red: g, green: g, blue: g } });
    const fmt = (col, r0, r1, numberFormat) => ({ repeatCell: { range: R(r0, r1, col, col + 1), cell: { userEnteredFormat: { numberFormat } }, fields: "userEnteredFormat.numberFormat" } });
    return [
      { repeatCell: { range: R(h, t + 1), cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 1, blue: 1 }, borders: {}, textFormat: { bold: false, italic: false, foregroundColor: ink } } },
        fields: "userEnteredFormat.backgroundColor,userEnteredFormat.borders,userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.italic,userEnteredFormat.textFormat.foregroundColor" } },
      { repeatCell: { range: R(h, h + 1), cell: { userEnteredFormat: { backgroundColor: { red: 0.95, green: 0.95, blue: 0.95 }, textFormat: { bold: true, foregroundColor: ink }, borders: { bottom: line(0.75) } } },
        fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.borders" } },
      { repeatCell: { range: R(t, t + 1), cell: { userEnteredFormat: { textFormat: { bold: true, foregroundColor: ink }, borders: { top: line(0.2) } } },
        fields: "userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.borders" } },
      fmt(c.kolik, h + 1, t + 1, KC),
      fmt(c.eur, h + 1, t + 1, EUR_FMT),
      fmt(c.kdy, h + 1, t, DATE_FMT),
      ...(h <= 3 ? [{ updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: h + 1 } }, fields: "gridProperties.frozenRowCount" } }] : []),
    ];
  }

  /** Nový vzhled všech měsíčních listů téhle tabulky (jen formát, hodnoty se nemění). */
  async restyleAll() {
    let n = 0;
    for (const m of this.monthSheets()) {
      const { layout } = await this.sheetRows(m.month, true);
      if (!layout || !layout.total) continue;
      await G.batchUpdate(this.sid, this.formatRequests(this.sheets.get(m.title).sheetId, layout));
      n++;
    }
    return n;
  }


  /** Na Michalovo klepnutí: součet Celkem přes všechny řádky mezi hlavičkou a Celkem. Mění jen tu jednu buňku. */
  async fixSum(month) {
    const { title, layout, formula } = await this.sheetRows(month, true);
    if (!layout || !layout.total || !/^=\s*SUM\(/i.test(formula)) throw new Error("tenhle součet neumím opravit sám");
    const col = layout.sumCol;
    await G.updateValues(this.sid, G.rng(title, `${col}${layout.totalRow + 1}`), [[`=SUM(${col}${layout.headerRow + 2}:${col}${layout.totalRow})`]]);
    this.monthCache.delete(month);
  }

  /** Pomocné listy appky: na konec tabulky a skryté (kromě Přehledu pro společníky). */
  async tidyAppSheets() {
    const mine = [...Object.keys(APP_SHEETS), "Přehled"].map((t) => this.N(t)).filter((t) => this.sheets.has(t));
    const total = this.sheets.size;
    const requests = [];
    mine.forEach((t, i) => {
      const p = this.sheets.get(t);
      const hidden = t !== this.N("Přehled");
      const index = total - mine.length + i;
      if (p.index !== index || !!p.hidden !== hidden) {
        requests.push({ updateSheetProperties: { properties: { sheetId: p.sheetId, index: total, hidden }, fields: "index,hidden" } });
        p.hidden = hidden;
      }
    });
    if (requests.length) await G.batchUpdate(this.sid, requests);
  }

  /** Řádky měsíčního listu (z tabulky). */
  async sheetRows(month, fresh = false) {
    const title = this.monthTitle(month);
    if (!this.sheets.has(title)) return { title, rows: [], layout: null, values: [] };
    const c = this.monthCache.get(month);
    if (c && !fresh && Date.now() - c.at < 60_000) return c;
    const values = await G.getValues(this.sid, G.rng(title, "A1:I"));
    const layout = findLayout(values);
    let formula = "";
    if (layout && layout.total) {
      // vzorec Celkem: appka počítá přesně ty řádky, které počítá tabulka
      const col = String.fromCharCode(65 + layout.cols.kolik);
      formula = String((await G.getFormulas(this.sid, G.rng(title, `${col}${layout.totalRow + 1}`)))[0]?.[0] ?? "");
      layout.sumRanges = sumRanges(formula, col);
      layout.sumCol = col;
    }
    const { rows, skipped } = layout ? scanMonthRows(values, layout, month) : { rows: [], skipped: [] };
    const out = { title, rows, skipped, layout, values, formula, at: Date.now() };
    this.monthCache.set(month, out);
    return out;
  }

  // ---------- čtení ----------

  async allDoklady() {
    return [...this.db.doklady];
  }

  /** Doklady měsíce: záznamy appky + řádky, které jsou jen v tabulce (zapsané ručně). */
  async doklady(month) {
    const own = this.db.doklady.filter((d) => d.month === month);
    let fromSheet = [];
    try {
      const { rows } = await this.sheetRows(month);
      const ownNums = new Set(own.map((d) => Number(d.num)));
      fromSheet = rows.filter((r) => r.num == null || !ownNums.has(r.num)).map((r) => ({ ...r, id: r.num == null ? `list-${month}-r${r.row}` : `list-${month}-${r.num}`, month, fromSheet: true, files: [] }));
    } catch (e) {
      this.warnings.push(e.message);
    }
    return [...own, ...fromSheet].sort((a, b) => (b.num ?? 0) - (a.num ?? 0) || (b.row ?? 0) - (a.row ?? 0));
  }

  async doklad(id) {
    const own = this.db.doklady.find((d) => d.id === id);
    if (own) return own;
    const m = /^list-(\d{4}-\d{2})-(r?\d+)$/.exec(id);
    if (!m) return null;
    return (await this.doklady(m[1])).find((d) => d.id === id) || null;
  }

  async nextNumber(month) {
    let sheetNext = 1;
    try { sheetNext = nextFromRows((await this.sheetRows(month)).rows); } catch { /* offline */ }
    return Math.max(sheetNext, nextNumber(this.db.doklady.filter((d) => d.month === month)));
  }

  async prijmy(month) { return this.db.prijmy.filter((p) => p.month === month).sort((a, b) => (a.kdy < b.kdy ? 1 : -1)); }
  async allPrijmy() { return [...this.db.prijmy]; }
  async categories() { return this.withLearned(this.cats, this.db.learnedCat); }
  async akce() { return this.withLearned(this.akceList, this.db.learnedAkce); }
  async people() { return this.db.people; }
  async zapujcky() { return [...this.db.zapujcky].sort((a, b) => (a.kdy < b.kdy ? 1 : -1)); }
  async statement(month) { return this.db.vypisy[month] || null; }
  async resolutions() { return this.db.vyreseno; }
  async proplaceno() { return this.db.proplaceno; }
  async uzaverka(month) { return this.db.uzaverky[month] || null; }

  // ---------- zápis dokladu ----------

  /** d.files = popisy, d.blobs = soubory k nahrání (ve stejném pořadí). */
  async addDoklad(d) {
    const month = monthOf(d.kdy);
    const { blobs = [], ...rec } = d;
    const folders = await this.ensureMonthFolders(month);
    const folderId = rec.uhrada === "pokladna" ? folders.pokladna : folders.karta;
    const files = [];
    for (let i = 0; i < blobs.length; i++) {
      const up = await G.uploadFile(blobs[i], rec.files[i].name, folderId);
      files.push({ ...rec.files[i], name: up.name, id: up.id, url: up.webViewLink });
    }
    const id = `g-${Date.now()}`;
    const full = { ...rec, files, month, id };
    await this.writeRow(month, full);
    if (rec.uhrada === "pokladna") {
      await G.appendValues(this.sid, G.rng(this.N("Pokladna"), "A:F"), [[monthLabel(month), rec.num, rec.co, rec.kolik, rec.platil || "", rec.kdy]]);
    }
    await this.log("doklad", id, stripThumbs(full));
    return full;
  }

  async writeRow(month, d) {
    const title = await this.ensureMonthSheet(month);
    const { layout, rows } = await this.sheetRows(month, true);
    if (!layout || !layout.total) throw new Error(`v listu „${title}“ jsem nenašel hlavičku „fa“ nebo řádek „Celkem“. nic jsem nezapsal.`);
    if (!layout.std) throw new Error(`list „${title}“ má sloupce v jiném pořadí než fa, Co, Kolik, EUR, Kdo, Kdy. nic jsem nezapsal, ať nic nerozbiju.`);
    if (rows.some((r) => r.num === Number(d.num))) this.warnings.push(`číslo ${d.num} už v listu „${title}“ je, řádek jsem přesto přidal`);
    const props = this.sheets.get(title);
    const at = layout.totalRow; // 0-based: nový řádek bude tam, kde je teď Celkem
    const row1 = at + 1;
    const totalRow1 = row1 + 1; // Celkem bude o řádek níž
    // přečti součet předem: po vložení řádku ho opravíme jen když je to prostý SUM ve sloupci C
    const before = (await G.getFormulas(this.sid, G.rng(title, `C${at + 1}`)))[0]?.[0];
    await G.batchUpdate(this.sid, [
      { insertDimension: { range: { sheetId: props.sheetId, dimension: "ROWS", startIndex: at, endIndex: at + 1 }, inheritFromBefore: true } },
      // nový řádek: bílý, obyčejné písmo, částky a datum čitelně
      { repeatCell: { range: { sheetId: props.sheetId, startRowIndex: at, endRowIndex: at + 1, startColumnIndex: 0, endColumnIndex: 9 },
        cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 1, blue: 1 }, textFormat: { bold: false, italic: false, foregroundColor: { red: 0.13, green: 0.13, blue: 0.13 } } } },
        fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.italic,userEnteredFormat.textFormat.foregroundColor" } },
      { repeatCell: { range: { sheetId: props.sheetId, startRowIndex: at, endRowIndex: at + 1, startColumnIndex: 2, endColumnIndex: 3 },
        cell: { userEnteredFormat: { numberFormat: KC } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: { sheetId: props.sheetId, startRowIndex: at, endRowIndex: at + 1, startColumnIndex: 3, endColumnIndex: 4 },
        cell: { userEnteredFormat: { numberFormat: EUR_FMT } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: { sheetId: props.sheetId, startRowIndex: at, endRowIndex: at + 1, startColumnIndex: 5, endColumnIndex: 6 },
        cell: { userEnteredFormat: { numberFormat: DATE_FMT } }, fields: "userEnteredFormat.numberFormat" } },
    ]);
    await G.updateValues(this.sid, G.rng(title, `A${row1}:I${row1}`), [rowValues(d, d.files?.[0]?.url, this.S)]);
    // součet Celkem: prostý SUM ve sloupci C přepíšeme tak, aby bral všechny řádky dokladů
    const simple = /^=\s*SUM\(\s*(C\d+\s*:\s*C\d+|#REF!)\s*\)\s*$/i;
    if (simple.test(String(before || ""))) {
      await G.updateValues(this.sid, G.rng(title, `C${totalRow1}`), [[`=SUM(C${layout.headerRow + 2}:C${row1})`]]);
    } else if (before !== undefined && before !== "") {
      this.warnings.push(`součet „Celkem“ v listu „${title}“ není obyčejný SUM, nový řádek do něj možná nepočítá. zkontroluj ho prosím.`);
    }
    this.monthCache.delete(month);
  }

  async addFile(id, file) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("tenhle doklad je jen v tabulce, soubor k němu přidej na Disku ručně");
    const folders = await this.ensureMonthFolders(d.month);
    const up = await G.uploadFile(file.blob, file.name, d.uhrada === "pokladna" ? folders.pokladna : folders.karta);
    const files = [...(d.files || []), { name: up.name, mime: file.mime, size: file.size, id: up.id, url: up.webViewLink }];
    await this.log("doklad", id, { files });
    if (files.length === 1) {
      // doklad byl bez souboru: číslo v tabulce se stane proklikem
      const { rows, title } = await this.sheetRows(d.month, true);
      const r = rows.find((x) => x.num === Number(d.num));
      if (r) await G.updateValues(this.sid, G.rng(title, `A${r.row + 1}`), [[rowValues(d, up.webViewLink, this.S)[0]]]);
    }
    return this.db.doklady.find((x) => x.id === id);
  }

  /** Oprava data podle výpisu (po potvrzení uživatelem): sloupec F v měsíčním listu. */
  async fixDate(id, kdy) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("doklad nenalezen");
    const { rows, title } = await this.sheetRows(d.month, true);
    const r = rows.find((x) => x.num === Number(d.num));
    if (r) await G.updateValues(this.sid, G.rng(title, `F${r.row + 1}`), [[kdy]]);
    await this.log("doklad", id, { kdy, kdyPuvodne: d.kdyPuvodne || d.kdy });
    this.monthCache.delete(d.month);
    return this.db.doklady.find((x) => x.id === id);
  }

  // ---------- příjmy, zápůjčky ----------

  async addPrijem(p) {
    const month = monthOf(p.kdy);
    const { blobs = [], ...rec } = p;
    const num = this.db.prijmy.filter((x) => x.month === month).length + 1;
    const files = [];
    if (blobs.length) {
      const folders = await this.ensureMonthFolders(month);
      let prijmyId = folders.prijmy;
      if (!prijmyId) {
        prijmyId = (await G.ensureFolder("Příjmy", folders.month || this.cfg.rootFolderId)).id;
        await this.log("slozky", month, { ...folders, prijmy: prijmyId });
      }
      for (let i = 0; i < blobs.length; i++) {
        const up = await G.uploadFile(blobs[i], rec.files[i].name, prijmyId);
        files.push({ ...rec.files[i], name: up.name, id: up.id, url: up.webViewLink });
      }
    }
    const id = `gp-${Date.now()}`;
    const full = { ...rec, files, month, num, id };
    await G.appendValues(this.sid, G.rng(this.N("Příjmy"), "A:G"), [[monthLabel(month), rec.co, rec.kolik, rec.kdy, rec.akce || "", rec.pozn || "", files[0] ? this.link(files[0].url, files[0].name) : ""]]);
    await this.log("prijem", id, full);
    return full;
  }

  async addZapujcka(z) {
    const month = monthOf(z.kdy);
    const num = this.db.zapujcky.filter((x) => monthOf(x.kdy) === month).length + 1;
    const id = `gz-${Date.now()}`;
    const rec = { ...z, id, month, num, splatky: [], files: [] };
    await G.appendValues(this.sid, G.rng(this.N("Zápůjčky"), "A:F"), [["zápůjčka", z.who, z.kolik, z.kdy, z.pozn || "", ""]]);
    await this.log("zapujcka", id, rec);
    return rec;
  }

  async addSplatka(id, s) {
    const z = this.db.zapujcky.find((x) => x.id === id);
    if (!z) throw new Error("zápůjčka nenalezena");
    const splatky = [...(z.splatky || []), { ...s, id: `s-${Date.now()}` }];
    await G.appendValues(this.sid, G.rng(this.N("Zápůjčky"), "A:F"), [["vrácení", z.who, -Number(s.kolik), s.kdy, "", ""]]);
    await this.log("zapujcka", id, { splatky });
    return this.db.zapujcky.find((x) => x.id === id);
  }

  async addZapujckaFile(id, file) {
    const z = this.db.zapujcky.find((x) => x.id === id);
    const folder = await G.ensureFolder("Zápůjčky", this.cfg.rootFolderId);
    const up = await G.uploadFile(file.blob, file.name, folder.id);
    const files = [...(z.files || []), { name: up.name, mime: file.mime, id: up.id, url: up.webViewLink }];
    await G.appendValues(this.sid, G.rng(this.N("Zápůjčky"), "A:F"), [["smlouva", z.who, "", z.kdy, `k zápůjčce z ${z.kdy}`, this.link(up.webViewLink, up.name)]]);
    await this.log("zapujcka", id, { files });
    return this.db.zapujcky.find((x) => x.id === id);
  }

  // ---------- výpis, vyrovnání, uzávěrka ----------

  async saveStatement(month, st) {
    await this.log("vypis", month, { ...st, importedAt: new Date().toISOString() });
  }

  async resolve(txId, value) {
    await this.log("vyreseno", txId, value || null);
  }

  async markProplaceno(month, who, kolik) {
    const kdy = new Date().toISOString().slice(0, 10);
    await G.appendValues(this.sid, G.rng(this.N("Pokladna"), "A:F"), [[monthLabel(month), "", "proplaceno", -Number(kolik), who, kdy]]);
    await this.log("proplaceno", `${month}|${who}`, { month, who, kolik, kdy });
  }

  async unmarkProplaceno(month, who) {
    const p = this.db.proplaceno.find((x) => x.month === month && x.who === who);
    if (p) await G.appendValues(this.sid, G.rng(this.N("Pokladna"), "A:F"), [[monthLabel(month), "", "proplacení zrušeno", Number(p.kolik), who, new Date().toISOString().slice(0, 10)]]);
    await this.log("neproplaceno", `${month}|${who}`, { month, who });
  }

  async setUzaverka(month, value) {
    await this.log("uzaverka", month, value || null);
  }

  // ---------- seznamy ----------

  async learnCategory(text, value) { await this.log("naucenoKat", "", { text: String(text).trim(), value }); }
  async learnAkce(text, value) { await this.log("naucenoAkce", "", { text: String(text).trim(), value }); }

  async addCategory(name) {
    const n = String(name || "").replace(/\s+/g, " ").trim();
    if (!n) return null;
    const found = this.cats.find((c) => c.name.toLowerCase() === n.toLowerCase());
    if (found) return found.name;
    await G.appendValues(this.sid, G.rng(this.N("Kategorie"), "A:B"), [[n, ""]]);
    this.cats.push({ name: n, keywords: [], learned: [] });
    await this.rebuildPrehled();
    return n;
  }

  async addAkce(name) {
    const n = String(name || "").replace(/\s+/g, " ").trim();
    if (!n) return null;
    const found = this.akceList.find((c) => c.name.toLowerCase() === n.toLowerCase());
    if (found) return found.name;
    await G.appendValues(this.sid, G.rng(this.N("Akce"), "A:B"), [[n, n.toLowerCase()]]);
    this.akceList.push({ name: n, keywords: [n.toLowerCase()], learned: [] });
    await this.rebuildPrehled();
    return n;
  }

  async setPeople(list) {
    await this.log("lidi", "", list.map((s) => s.trim()).filter(Boolean));
  }

  link(url, text) {
    return `=HYPERLINK(${fstr(url)}${this.S}${fstr(text)})`;
  }

  // ---------- Přehled pro společníky ----------

  /** List "Přehled": měsíce × kategorie a akce, součty vzorci z měsíčních listů. Celý ho generuje appka. */
  async rebuildPrehled() {
    const months = this.monthSheets();
    if (!months.length) return;
    const PR = this.N("Přehled");
    if (!this.sheets.has(PR)) {
      const res = await G.batchUpdate(this.sid, [{ addSheet: { properties: { title: PR, index: this.sheets.size } } }]);
      this.sheets.set(PR, res.replies[0].addSheet.properties);
    }
    const ref = (t) => `'${t.replace(/'/g, "''")}'`;
    const S = this.S;
    const head = ["náklady podle kategorií", ...months.map((m) => m.title), "celkem"];
    const colL = (i) => String.fromCharCode(66 + i); // B, C, ...
    const lastCol = colL(months.length - 1);
    const rows = [head];
    const catStart = rows.length + 1;
    for (const c of this.cats) {
      const r = rows.length + 1;
      rows.push([c.name, ...months.map((m) => `=SUMIF(${ref(m.title)}!H:H${S}$A${r}${S}${ref(m.title)}!C:C)`), `=SUM(B${r}:${lastCol}${r})`]);
    }
    const r0 = rows.length + 1;
    rows.push(["bez kategorie", ...months.map((m, i) => `=${colL(i)}${r0 + 1}-SUM(${colL(i)}${catStart}:${colL(i)}${r0 - 1})`), `=SUM(B${r0}:${lastCol}${r0})`]);
    rows.push(["náklady celkem", ...months.map((m) => `=SUMIF(${ref(m.title)}!A:A${S}">0"${S}${ref(m.title)}!C:C)`), `=SUM(B${r0 + 1}:${lastCol}${r0 + 1})`]);
    rows.push([]);
    rows.push(["náklady podle akcí", ...months.map((m) => m.title), "celkem"]);
    for (const a of this.akceList) {
      const r = rows.length + 1;
      rows.push([a.name, ...months.map((m) => `=SUMIF(${ref(m.title)}!I:I${S}$A${r}${S}${ref(m.title)}!C:C)`), `=SUM(B${r}:${lastCol}${r})`]);
    }
    rows.push([]);
    const rp = rows.length + 1;
    rows.push(["příjmy", ...months.map((m) => `=SUMIF(${ref(this.N("Příjmy"))}!A:A${S}"${monthLabel(m.month)}"${S}${ref(this.N("Příjmy"))}!C:C)`), `=SUM(B${rp}:${lastCol}${rp})`]);
    rows.push([]);
    rows.push(["tenhle list generuje appka gg doklady. ruční úpravy se při dalším měsíci přepíšou."]);
    await G.updateValues(this.sid, G.rng(this.N("Přehled"), "A1"), rows);
  }
}

function stripThumbs(d) {
  return { ...d, files: (d.files || []).map(({ thumb, ...f }) => f) };
}

export { cellDate };
