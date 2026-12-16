// Úložiště napojené na Google Disk a účetní tabulku. Stejné rozhraní jako DemoStore.
//
// Co kam jde:
// - soubory: <Účetnictví>/<RRMM_Měsíc>/Karta|Pokladna, příjmy do <RRMM_Měsíc>/Příjmy, smlouvy do <Účetnictví>/Zápůjčky
// - měsíční list "<Měsíc RR>": řádek nad "Celkem" (A–I, číslo dokladu je proklik na soubor)
// - listy, které appka založí a spravuje: Kategorie, Akce, Příjmy, Zápůjčky, Pokladna, Přehled, _appka (skrytý)
// - _appka je deník appky: jen se do něj přidávají řádky, z něj se při startu složí stav.
// Appka nic nemaže. Přepisuje jen: součet "Celkem" (prostý SUM), datum platby po potvrzené opravě
// podle výpisu a čísla v Michalově listu Přehled (vzhled nemění).

import { DEFAULT_AKCE, DEFAULT_CATEGORIES } from "./defaults.js";
import { folderName, monthLabel, sheetName, today } from "./format.js";
import * as G from "./google.js";
import { accountBalance, createdAt, DATE_NAMES_FROM, docBase, fileName, incomeFileName, learn, monthOf, nextNumber, numberByDate, rebaseFileName, sheetSerial } from "./logic.js";
import { cellDate, findLayout, fstr, nextFromRows, parseMasterIncome, parseMasterMonths, personMatch, rowValues, scanMonthRows, sumRanges } from "./sheet-logic.js";

const LOG = "_appka";
const MONTHS = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];
// tolerantní: "Listopad 26", "listopad 2026", "Listopad26", "Listopad_26"
const MONTH_SHEET = new RegExp(`^\\s*(${MONTHS.join("|")})[\\s_-]*(?:20)?(\\d{2})\\s*$`, "i");
const YELLOW3 = { red: 1, green: 0.949, blue: 0.8 }; // Google „světle žlutá 3“ #fff2cc
const LINK_TEXT = { foregroundColor: { red: 0.067, green: 0.333, blue: 0.8 }, underline: true }; // #1155cc
const KC = { type: "CURRENCY", pattern: '#,##0.00 "Kč"' };
const EUR_FMT = { type: "CURRENCY", pattern: '#,##0.00 "€"' };
const DATE_FMT_OLD = { type: "DATE", pattern: "d. m. yyyy" }; // listopad 2026 a starší
const DATE_FMT = { type: "DATE", pattern: "yy-mm-dd" }; // od prosince 2026 (Michal 2026-12-15)
const dateFmt = (month) => (month && month < DATE_NAMES_FROM ? DATE_FMT_OLD : DATE_FMT);
/** Hodnoty řádku dokladu, datum jako skutečné datum (číslo dne), ne text. */
const rowVals = (d, link, sep) => { const v = rowValues(d, link, sep); v[5] = sheetSerial(d.kdy); return v; };
const CHUNK = 40000;
// prostý součet jednoho rozsahu nebo buňky: =SUM(C2:C20), =SUM(C1), =SUM(#REF!)
const SIMPLE_SUM = /^=\s*SUM\(\s*(\$?[A-Z]\$?\d+(\s*:\s*\$?[A-Z]\$?\d+)?|#REF!)\s*\)\s*$/i; // max. znaků JSON v jedné buňce deníku

const monthOfTitle = (t) => sheetToMonth(t);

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
  "K zaplacení": [["splatnost", "co", "kolik", "EUR", "kategorie", "aktivita", "poznámka", "soubor", "zaplaceno", "doklad", "id"]],
};
const VISIBLE = ["Přehled", "Zápůjčky", "K zaplacení"];
const OWN_ALWAYS = ["K zaplacení", "Přehled"];
// skrytá záloha Michalova listu Přehled (kdyby ho přegenerovala starší verze appky na jiném zařízení)
const PREHLED_BACKUP = "_přehled záloha";
/** Popis řádku pro porovnání: malá písmena, jedna mezera. */
const normLabel = (v) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const hex = (h) => ({ red: parseInt(h.slice(1, 3), 16) / 255, green: parseInt(h.slice(3, 5), 16) / 255, blue: parseInt(h.slice(5, 7), 16) / 255 });
const DK = hex("#202124"), WHITE_C = hex("#ffffff"), MUTED_C = hex("#80868b"), LINE_C = hex("#e8eaed");
const OUT_C = hex("#a50e0e"), IN_C = hex("#137333"), TILE_C = hex("#f8f9fa"), ZEBRA_C = hex("#fafafa");
const PCT = { type: "PERCENT", pattern: "0 %" };
// Hlavička, kterou poznají i starší verze appky (do 0.9.x). Je ve skrytém 1. řádku listu K zaplacení,
// aby starší verze na jiném zařízení nezakládala „K zaplacení (appka)“. Viditelná hlavička je ve 2. řádku.
const KZ_COMPAT = ["splatnost", "co", "kolik", "EUR", "kategorie", "akce", "poznámka", "soubor", "zaplaceno", "doklad", "id"];
// „akce“ se přejmenovala na „aktivita“: starší hlavičky listů appky se pořád poznají
const sameHead = (want, got) => want === got || (want === "aktivita" && got === "akce");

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
    await this.rebuildPrehled({ guard: true });
    try { await this.styleZapujcky(); } catch (e) { this.warnings.push(`list Zápůjčky se nepodařilo upravit: ${e.message}`); }
    try { await this.rebuildKZaplaceni(); } catch (e) { this.warnings.push(`list K zaplacení se nepodařilo obnovit: ${e.message}`); }
    try { await this.styleKZaplaceni(); } catch (e) { this.warnings.push(`list K zaplacení se nepodařilo upravit: ${e.message}`); }
    try { await this.tidySheets2(); } catch (e) { this.warnings.push(`úprava listů (K zaplacení, Očekávané příjmy, Aktivita) se nepovedla: ${e.message}`); }
    for (const m of [...new Set(this.db.doklady.map((d) => d.month))].filter((m) => m >= "2026-12")) {
      try { await this.resequence(m); } catch (e) { this.warnings.push(`seřazení ${m} podle data se nepovedlo: ${e.message}`); }
    }
    try { await this.migrateCategoryToG(); } catch (e) { this.warnings.push(`přesun kategorií do sloupce G se nepovedl: ${e.message}`); }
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
    const heads = await G.batchGet(this.sid, present.map((t) => G.rng(t, "A1:Z1")), "FORMATTED_VALUE");
    present.forEach((t, i) => {
      // K zaplacení a Přehled jsou vždycky listy appky (Michal 2026-12-15), nikdy „… (appka)“
      if (OWN_ALWAYS.includes(t)) return;
      const got = (heads[i][0] || []).map((v) => String(v).trim().toLowerCase());
      // ostatní poznáme podle prvních tří sloupců hlavičky (tolerantně k různým verzím appky)
      const mine = APP_SHEETS[t][0].slice(0, 3).every((w, j) => sameHead(w.toLowerCase(), got[j]));
      if (!mine) this.names[t] = `${t} (appka)`;
    });
    // dvojníky od starších verzí appky pryč (data jsou v deníku, listy se při startu složí znovu)
    const twins = [...this.sheets.keys()].filter((x) =>
      /^(K zaplacení|Přehled) \(appka\)( \d+)?$/.test(x) || /^Očekávané příjmy( \(appka\))?( \d+)?$/.test(x)
      // návrhy Přehled B a C (0.10.4), Michal je zamítl
      || /^Přehled [BC]$/.test(x));
    const del = [];
    for (const x of twins) {
      if (x.startsWith("Očekávané")) {
        const h = ((await G.getValues(this.sid, G.rng(x, "A1:D1"), "FORMATTED_VALUE"))[0] || []).map((v) => String(v).trim().toLowerCase());
        if (h[0] !== "splatnost" || h[1] !== "co") continue; // cizí list nemažeme
      }
      del.push(x);
    }
    if (del.length) {
      await G.batchUpdate(this.sid, del.map((t) => ({ deleteSheet: { sheetId: this.sheets.get(t).sheetId } })));
      for (const t of del) this.sheets.delete(t);
    }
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
    const db = { doklady: [], prijmy: [], zapujcky: [], people: ["Michal", "Martin", "Václav"], learnedCat: {}, learnedAkce: {}, folders: {}, vypisy: {}, vyreseno: {}, proplaceno: [], uzaverky: {}, neresit: {}, zapImport: {}, faktury: [], ocekavane: [], vyrovnani: [] };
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
      case "smazano": db.doklady = db.doklady.filter((x) => x.id !== id); break;
      case "prijem": upsert(db.prijmy, { ...data, id }); break;
      case "faktura": upsert(db.faktury, { ...data, id }); break;
      case "fakturaSmazana": db.faktury = db.faktury.filter((x) => x.id !== id); break;
      case "ocekavany": upsert(db.ocekavane, { ...data, id }); break;
      case "ocekavanySmazan": db.ocekavane = db.ocekavane.filter((x) => x.id !== id); break;
      case "zapujcka": upsert(db.zapujcky, { ...data, id }); break;
      case "vyrovnani": upsert(db.vyrovnani, { ...data, id }); break;
      case "vyrovnaniSmazano": db.vyrovnani = db.vyrovnani.filter((x) => x.id !== id); break;
      case "slozky": db.folders[id] = data; break;
      case "vypis": db.vypisy[id] = data; break;
      case "vyreseno": if (data) db.vyreseno[id] = data; else delete db.vyreseno[id]; break;
      case "proplaceno": db.proplaceno.push(data); break;
      case "neproplaceno": db.proplaceno = db.proplaceno.filter((p) => !(p.month === data.month && p.who === data.who)); break;
      case "uzaverka": if (data) db.uzaverky[id] = data; else delete db.uzaverky[id]; break;
      case "lidi": db.people = data; break;
      case "neresit": if (data) db.neresit[id] = data; else delete db.neresit[id]; break;
      case "zapImport": db.zapImport[id] = data; break;
      case "sladeno": db.sladeno = data; break;
      case "zustatek": db.zustatek = data; break;
      case "migrace": db.migrace = { ...(db.migrace || {}), [id]: true }; break;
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
        const sum = rows.filter((r) => !r.mimo).reduce((a, r) => a + (Number(r.kolik) || 0), 0);
        const mimo = rows.filter((r) => r.mimo);
        const tv = layout && layout.total ? Number((values[layout.totalRow] || [])[layout.cols.kolik]) : NaN;
        // řádky dokladů, které vzorec Celkem nepočítá (jen tvar vzorce, ne data)
        const { formula } = await this.sheetRows(m.month);
        const between = mimo.filter((r) => !layout.total || r.row < layout.totalRow);
        const outside = between.map((r) => r.row + 1);
        const betweenText = between.map((r) => `${r.row + 1}: ${r.co}`);
        const headerIn = layout?.sumRanges ? layout.sumRanges.some(([a, b]) => layout.headerRow + 1 >= a && layout.headerRow + 1 <= b) : false;
        const fixable = SIMPLE_SUM.test(formula) && (outside.length > 0 || headerIn);
        out.push({ title: m.title, month: m.month, rows: rows.length, ok: !!layout, sum, celkem: Number.isFinite(tv) ? tv : null,
          skipped: skipped.length, skippedSum: skipped.reduce((a, r) => a + r.kolik, 0),
          head: layout ? (values[layout.headerRow] || []).map((v) => String(v).trim()).filter(Boolean).join(" · ") : "", std: layout?.std,
          hasNum: layout?.hasNum, formula: formula.startsWith("=") ? formula : "", outside, betweenText, betweenSum: between.reduce((a, r) => a + (Number(r.kolik) || 0), 0), mimoSum: mimo.reduce((a, r) => a + (Number(r.kolik) || 0), 0), fixable, headerIn, neresit: !!this.db.neresit?.[m.month] });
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
      // nový list: součet zatím 0, první doklad ho nahradí =SUM přes řádky dokladů
      await G.updateValues(this.sid, G.rng(title, `C${totalRow1}`), [[0]]);
      const linkCol = totalVals.findIndex((v) => /link|HYPERLINK/i.test(String(v)));
      if (linkCol >= 0) {
        const c = String.fromCharCode(65 + linkCol);
        await G.updateValues(this.sid, G.rng(title, `${c}${totalRow1}`), [[`=HYPERLINK(${fstr(G.folderUrl(folders.month || folders.karta))}${this.S}"link")`]]);
      }
      await this.headerLabels(title, layout, values);
      // nový list appky dostane minimalistický vzhled
      await G.batchUpdate(this.sid, this.formatRequests(props.sheetId, { headerRow: layout.headerRow, totalRow: layout.headerRow + 1 }, linkCol >= 0 ? [[layout.headerRow + 1, linkCol]] : [], month));
    }
    await this.rebuildPrehled();
    return title;
  }

  /**
   * Minimalistický vzhled měsíčního listu: šedá tučná hlavička, bílé řádky, Celkem tučně s čarou.
   * Mění jen formát (barvy, písmo, čáry, formát čísel), nikdy hodnoty.
   */
  formatRequests(sheetId, layout, links = [], month = null) {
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
      { repeatCell: { range: R(h, h + 1), cell: { userEnteredFormat: { backgroundColor: YELLOW3, textFormat: { bold: true, foregroundColor: ink }, borders: { bottom: line(0.75) } } },
        fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.borders" } },
      { repeatCell: { range: R(t, t + 1), cell: { userEnteredFormat: { backgroundColor: YELLOW3, textFormat: { bold: true, foregroundColor: ink }, borders: { top: line(0.75) } } },
        fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat.bold,userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.borders" } },
      // odkazy modře a podtržené, ať je jasné, že jsou proklik
      ...links.map(([r, col]) => ({ repeatCell: { range: R(r, r + 1, col, col + 1), cell: { userEnteredFormat: { textFormat: LINK_TEXT } }, fields: "userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.underline" } })),
      fmt(c.kolik, h + 1, t + 1, KC),
      fmt(c.eur, h + 1, t + 1, EUR_FMT),
      fmt(c.kdy, h + 1, t, dateFmt(month)),
      ...(h <= 3 ? [{ updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: h + 1 } }, fields: "gridProperties.frozenRowCount" } }] : []),
    ];
  }

  /** Nový vzhled všech měsíčních listů téhle tabulky (jen formát, hodnoty se nemění). */
  async restyleAll() {
    let n = 0;
    for (const m of this.monthSheets()) {
      const { layout, values } = await this.sheetRows(m.month, true);
      if (!layout || !layout.total) continue;
      await this.headerLabels(m.title, layout, values);
      const f = await G.getFormulas(this.sid, G.rng(m.title, "A1:Z"));
      const links = [];
      f.forEach((row, r) => (row || []).forEach((v, c) => { if (/HYPERLINK\(/i.test(String(v))) links.push([r, c]); }));
      await G.batchUpdate(this.sid, this.formatRequests(this.sheets.get(m.title).sheetId, layout, links, m.month));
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

  /**
   * Jednorázově: kategorie se dřív zapisovala do H, Michal ji chce v G (poznámka do H).
   * Týká se jen řádků, které zapsala appka sama.
   */
  async migrateCategoryToG() {
    for (const month of [...new Set(this.db.doklady.map((d) => d.month))]) {
      const { title, layout, values } = await this.sheetRows(month);
      await this.headerLabels(title, layout, values);
    }
    if (this.db.migrace?.kategorieG) return;
    const months = [...new Set(this.db.doklady.map((d) => d.month))];
    for (const month of months) {
      const { rows, title } = await this.sheetRows(month, true);
      for (const d of this.db.doklady.filter((x) => x.month === month && x.kategorie)) {
        const r = rows.find((x) => x.num === Number(d.num));
        if (!r) continue;
        const raw = (await G.getValues(this.sid, G.rng(title, `G${r.row + 1}:H${r.row + 1}`), "FORMATTED_VALUE"))[0] || [];
        if (!String(raw[0] ?? "").trim() && String(raw[1] ?? "").trim() === d.kategorie) {
          await G.updateValues(this.sid, G.rng(title, `G${r.row + 1}:H${r.row + 1}`), [[d.kategorie, d.pozn || ""]]);
        }
      }
      this.monthCache.delete(month);
    }
    await this.log("migrace", "kategorieG", true);
  }

  /** Popisky Kategorie / Poznámka / Akce do hlavičky (G–I), jen do prázdných buněk. */
  async headerLabels(title, layout, values) {
    if (!layout || !layout.std) return;
    const hv = values[layout.headerRow] || [];
    const want = ["Kategorie", "Poznámka", "Aktivita"];
    const cur = [6, 7, 8].map((c) => String(hv[c] ?? "").trim());
    // „Akce“ se přejmenovala na „Aktivita“ (Michal 2026-12-15); jiné popisky necháváme
    if (cur.every(Boolean) && cur[2] !== "Akce") return;
    const labels = cur.map((v, i) => (i === 2 && v === "Akce" ? "Aktivita" : v || want[i]));
    await G.updateValues(this.sid, G.rng(title, `G${layout.headerRow + 1}:I${layout.headerRow + 1}`), [labels]);
    this.monthCache.delete(monthOfTitle(title));
  }

  /**
   * Sladění tabulky s appkou: co se stane (jen čte). Pro obrazovku před spuštěním.
   */
  async syncPreview() {
    const diag = await this.diagnose();
    const mm = await this.masterMonths().catch(() => null);
    const by = new Map();
    for (const d of await this.allMonthDoklady()) {
      const x = by.get(d.month) || { firm: 0, os: 0 };
      if (d.mimo) x.os += Number(d.kolik) || 0; else x.firm += Number(d.kolik) || 0;
      by.set(d.month, x);
    }
    const bad = [];
    if (mm?.ok) for (const [m, x] of Object.entries(mm.months)) {
      const a = by.get(m) || { firm: 0, os: 0 };
      if ((x.firm != null && Math.abs(x.firm - a.firm) > 0.5) || (x.osobni != null && Math.abs(x.osobni - a.os) > 0.5)) bad.push(m);
    }
    const loans = await this.findLoanRows();
    const owe = new Map();
    for (const it of loans) owe.set(it.who || "?", (owe.get(it.who || "?") || 0) + (it.typ === "zápůjčka" ? it.kolik : -it.kolik));
    return { months: diag.months.filter((m) => m.ok).length, masterOk: !!mm?.ok, masterInfo: mm?.info || "", bad, loans, owe: [...owe], loanTotal: [...owe.values()].reduce((a, b) => a + b, 0) };
  }

  /**
   * Sladění jedním tlačítkem (Michal 2026-12-15). Mění jen vzhled měsíčních listů a popisky
   * prázdných buněk hlavičky, listy appky (Zápůjčky, Přehled, skryté pomocné). Hodnoty v měsících
   * ani Master sheet nemění. step(text) hlásí průběh.
   */
  async syncAll(loans, step = () => {}) {
    step("pomocné listy appky: založit, dát na konec a skrýt");
    await this.ensureAppSheets();
    await this.tidyAppSheets();
    step("měsíční listy: hlavička, Kč, data, odkazy a barvy");
    const n = await this.restyleAll();
    step(`zápůjčky: načíst ${loans.length} řádků z měsíčních listů`);
    if (loans.length) await this.importLoans(loans);
    else await this.styleZapujcky();
    step("přehled pro společníky");
    await this.rebuildPrehled();
    await this.tidyAppSheets();
    await this.log("sladeno", "", { kdy: new Date().toISOString(), listy: n, zapujcky: loans.length });
    step("hotovo");
    return n;
  }

  /** Michal: tenhle měsíc neřešit (rozdíl je v pořádku). */
  async setNeresit(month, on) {
    await this.log("neresit", month, on ? { kdy: new Date().toISOString() } : null);
  }

  /** Pomocné listy appky: na konec tabulky a skryté (kromě Přehledu a Zápůjček). */
  async tidyAppSheets() {
    // listy appky na konec (skryté), jen Zápůjčky jako třetí list (Michal 2026-12-15)
    const zap = this.N("Zápůjčky");
    const mine = [...Object.keys(APP_SHEETS), "Přehled", PREHLED_BACKUP].map((t) => this.N(t)).filter((t) => this.sheets.has(t) && t !== zap);
    const order = [...this.sheets.values()].sort((a, b) => a.index - b.index).map((p) => p.title);
    const others = order.filter((t) => !mine.includes(t) && t !== zap);
    const want = [...others.slice(0, 2), ...(this.sheets.has(zap) ? [zap] : []), ...others.slice(2), ...mine];
    const requests = [];
    want.forEach((t, i) => {
      const p = this.sheets.get(t);
      const hidden = mine.includes(t) || t === zap ? !VISIBLE.some((v) => this.N(v) === t) : !!p.hidden;
      if (p.index !== i || !!p.hidden !== hidden) {
        requests.push({ updateSheetProperties: { properties: { sheetId: p.sheetId, index: i, hidden }, fields: "index,hidden" } });
        p.hidden = hidden;
      }
    });
    if (requests.length) await G.batchUpdate(this.sid, requests);
    want.forEach((t, i) => { this.sheets.get(t).index = i; });
  }

  /**
   * Jednorázově (Michal 2026-12-15): jeden list „K zaplacení“ místo dvou, list „Očekávané příjmy“ pryč
   * (očekávané příjmy jsou v Přehledu), v hlavičkách „Akce“ → „Aktivita“. Data jsou v deníku appky,
   * listy K zaplacení appka složí znovu z něj, takže se nic neztratí. Cizí (ručně založené) listy nemaže.
   */
  async tidySheets2() {
    if (this.db.migrace?.listy2) return;
    const head = async (t) => ((await G.getValues(this.sid, G.rng(t, "A1:K1"), "FORMATTED_VALUE"))[0] || []).map((v) => String(v).trim().toLowerCase());
    const appHead = (h, first) => h[0] === "splatnost" && h[1] === "co" && h[2] === "kolik" && h[3] === first;
    const del = [];
    const plain = "K zaplacení", alt = "K zaplacení (appka)";
    if (this.sheets.has(alt)) {
      let ok = true;
      if (this.sheets.has(plain)) {
        if (appHead(await head(plain), "eur")) del.push(plain);
        else { ok = false; this.warnings.push("list „K zaplacení“ nezaložila appka, nechávám ho být. appka dál píše do „K zaplacení (appka)“."); }
      }
      if (ok) {
        if (del.length) await G.batchUpdate(this.sid, [{ deleteSheet: { sheetId: this.sheets.get(plain).sheetId } }]);
        this.sheets.delete(plain);
        const p = this.sheets.get(alt);
        await G.batchUpdate(this.sid, [{ updateSheetProperties: { properties: { sheetId: p.sheetId, title: plain }, fields: "title" } }]);
        p.title = plain;
        this.sheets.delete(alt); this.sheets.set(plain, p);
        delete this.names[plain];
      }
    }
    for (const t of ["Očekávané příjmy", "Očekávané příjmy (appka)"]) {
      if (!this.sheets.has(t)) continue;
      if (!appHead(await head(t), "vs")) { this.warnings.push(`list „${t}“ nezaložila appka, nechávám ho být.`); continue; }
      await G.batchUpdate(this.sid, [{ deleteSheet: { sheetId: this.sheets.get(t).sheetId } }]);
      this.sheets.delete(t);
    }
    await this.rebuildKZaplaceni();
    for (const m of this.monthSheets()) {
      try { const { title, layout, values } = await this.sheetRows(m.month); await this.headerLabels(title, layout, values); } catch { /* nevadí */ }
    }
    await this.log("migrace", "listy2", true);
  }

  /** List „K zaplacení“ znovu z deníku appky (nezaplacené i zaplacené faktury). */
  async rebuildKZaplaceni() {
    const t = this.N("K zaplacení");
    const p = this.sheets.get(t);
    if (!p) return;
    const link = (f) => (f?.url ? `=HYPERLINK(${fstr(f.url)}${this.S}${fstr(f.name)})` : "");
    const rows = [...this.db.faktury].sort((a, b) => createdAt(a.id) - createdAt(b.id)).map((x) => {
      const d = x.doklad ? this.db.doklady.find((y) => y.id === x.doklad) : null;
      return [sheetSerial(x.splatnost), x.co, x.kolik, x.eur ?? "", x.kategorie || "", x.akce || "", x.pozn || "",
        link((d || x).files?.[0]), x.zaplaceno ? sheetSerial(x.zaplaceno) : "", d ? `${monthLabel(d.month)} č. ${d.num}` : x.zaplaceno ? `${monthLabel(x.month)} č. ${x.num}` : "", x.id];
    });
    await G.batchUpdate(this.sid, [{ updateCells: { range: { sheetId: p.sheetId, startRowIndex: 0, endRowIndex: 2000, startColumnIndex: 0, endColumnIndex: 11 }, fields: "userEnteredValue" } }]);
    await G.updateValues(this.sid, G.rng(t, "A1"), [KZ_COMPAT, ...APP_SHEETS["K zaplacení"], ...rows]);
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
    let formulas = [];
    if (layout) {
      // vzorce ve sloupci Kolik: Celkem říká, co je firemní; mezisoučty pod ním se nepočítají
      const col = String.fromCharCode(65 + layout.cols.kolik);
      formulas = await G.getFormulas(this.sid, G.rng(title, `${col}1:${col}`));
      layout.sumCol = col;
      if (layout.total) {
        formula = String(formulas[layout.totalRow]?.[0] ?? "");
        layout.sumRanges = sumRanges(formula, col);
      }
    }
    const { rows, skipped } = layout ? scanMonthRows(values, layout, month, { people: this.db?.people || [], formulas }) : { rows: [], skipped: [] };
    const out = { title, rows, skipped, layout, values, formula, at: Date.now() };
    this.monthCache.set(month, out);
    return out;
  }

  // ---------- čtení ----------

  async allDoklady() {
    return [...this.db.doklady];
  }

  /** Všechny doklady ze všech měsíců: záznamy appky + řádky z měsíčních listů (i osobní, mimo firmu). */
  async allMonthDoklady() {
    const months = new Set([...this.monthSheets().map((m) => m.month), ...this.db.doklady.map((d) => d.month)]);
    const out = [];
    for (const m of [...months].sort()) out.push(...(await this.doklady(m)));
    return out;
  }

  /** Dřívější příjmy z Michalova Master sheetu (jen čtení, živě, nic se nekopíruje). */
  async masterIncome() {
    const t = [...this.sheets.keys()].find((x) => /^master/i.test(x.trim()));
    if (!t) return { sheet: null, items: [] };
    const [raw, formulas] = await Promise.all([G.getValues(this.sid, G.rng(t, "A1:B500")), G.getFormulas(this.sid, G.rng(t, "A1:B500"))]);
    return { sheet: t, items: parseMasterIncome(raw, formulas) };
  }

  /** Měsíční součty z Master sheetu pro kontrolu appky (jen čtení). */
  async masterMonths() {
    const t = [...this.sheets.keys()].find((x) => /^master/i.test(x.trim()));
    if (!t) return null;
    const [raw, txt] = await Promise.all([G.getValues(this.sid, G.rng(t, "A1:Z300")), G.getValues(this.sid, G.rng(t, "A1:Z300"), "FORMATTED_VALUE")]);
    return { sheet: t, ...parseMasterMonths(raw, txt) };
  }

  /** Cizí list (např. Michalův „Vyrovnání“) jen ke čtení: hodnoty jako text a jako čísla. */
  async readSheet(name) {
    if (!this.sheets.has(name) || Object.values(this.names || {}).includes(name)) return null;
    const [txt, raw] = await Promise.all([G.getValues(this.sid, G.rng(name, "A1:L80"), "FORMATTED_VALUE"), G.getValues(this.sid, G.rng(name, "A1:L80"))]);
    return { txt, raw };
  }

  /** Doklady měsíce: záznamy appky + řádky, které jsou jen v tabulce (zapsané ručně). */
  async doklady(month) {
    const own = this.db.doklady.filter((d) => d.month === month);
    let fromSheet = [];
    try {
      const { rows } = await this.sheetRows(month);
      const ownNums = new Set(own.map((d) => Number(d.num)));
      const ownMimo = new Set(own.filter((d) => d.mimo).map((d) => Number(d.num)));
      fromSheet = rows.filter((r) => r.num == null || (r.mimo ? !ownMimo.has(r.num) : !ownNums.has(r.num))).map((r) => ({ ...r, id: `list-${month}-r${r.row}`, month, fromSheet: true, files: [] }));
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

  /** Stav účtu (ručně zadaný + nové firemní doklady a příjmy z appky). */
  async balance() { return accountBalance(this.db.zustatek, this.db.doklady, this.db.prijmy, this.db.vyrovnani); }

  // ---------- vyrovnání firmy s námi (Michal 2026-12-16) ----------

  async vyrovnani() { return [...this.db.vyrovnani].sort((a, b) => (a.kdy < b.kdy ? 1 : -1)); }

  /** Nové nebo upravené vyrovnání (stejné id = úprava). Do tabulky ho zapíše writeVyrovnani. */
  async saveVyrovnani(v) {
    const item = { who: v.who, kolik: Number(v.kolik), kdy: v.kdy, pozn: v.pozn || "", ucet: !!v.ucet, id: v.id || `v-${Date.now()}` };
    const { id, ...data } = item;
    await this.log("vyrovnani", id, data);
    await this.rebuildPrehled();
    return item;
  }

  async deleteVyrovnani(id) {
    await this.log("vyrovnaniSmazano", id, {});
    await this.rebuildPrehled();
  }

  /**
   * Blok „Vyrovnání firmy“ v Michalově listu Vyrovnání: vpravo vedle jeho tabulky (od sloupce N,
   * v prvních pěti sloupcích, které jsou celé prázdné), aby nezasáhl do jeho vzorců. Nahoře stav po lidech
   * (podle listu, pokladna od prosince, vyrovnáno, zbývá), pod tím všechna vyrovnání. Blok je celý appky,
   * při každé změně se přepíše; Michalovy buňky appka nemění.
   */
  async writeVyrovnani(stav) {
    const name = "Vyrovnání";
    if (!this.sheets.has(name)) { this.warnings.push("v tabulce není list Vyrovnání, vyrovnání je jen v appce"); return; }
    const HEAD = "Vyrovnání firmy (zapisuje appka gg doklady)";
    const grid = await G.getValues(this.sid, G.rng(name, "A1:AZ600"), "FORMATTED_VALUE");
    const used = (r, c) => { const v = grid[r]?.[c]; return v !== "" && v != null; };
    const W = 5;
    let col = -1;
    for (let c = 13; c < 50; c++) if (String(grid[0]?.[c] ?? "").trim() === HEAD) { col = c; break; }
    if (col < 0) {
      for (let c = 13; c < 50 - W; c++) {
        let free = true;
        for (let r = 0; r < Math.max(grid.length, 1) && free; r++) for (let k = 0; k < W; k++) if (used(r, c + k)) { free = false; break; }
        if (free) { col = c; break; }
      }
    }
    if (col < 0) { this.warnings.push("v listu Vyrovnání není vpravo volné místo pro vyrovnání"); return; }
    // dosavadní blok končí prvními dvěma prázdnými řádky po sobě
    let end = 0;
    if (String(grid[0]?.[col] ?? "").trim() === HEAD) {
      const rowEmpty = (r) => ![...Array(W).keys()].some((k) => used(r, col + k));
      end = 1;
      while (end < 600 && !(rowEmpty(end) && rowEmpty(end + 1))) end++;
    }
    const people = stav.filter((s) => s.list || s.pokladna || s.vyrovnano || this.db.people.includes(s.who));
    const list = [...this.db.vyrovnani].sort((a, b) => (a.kdy < b.kdy ? -1 : 1));
    const rows = [
      [HEAD, "", "", "", ""],
      ["kdo", "podle listu", "pokladna od 12/26", "vyrovnáno", "zbývá"],
      ...people.map((s) => [s.who, s.list, s.pokladna, s.vyrovnano, s.zbyva]),
      ["", "", "", "", ""],
      ["datum", "komu", "kolik", "jak", "z účtu"],
      ...list.map((v) => [sheetSerial(v.kdy), v.who, Number(v.kolik), v.pozn || "", v.ucet ? "ano" : "ne"]),
    ];
    const sheetId = this.sheets.get(name).sheetId;
    const R = (r0, r1, c0 = col, c1 = col + W) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
    const total = Math.max(end, rows.length);
    const YEL = { red: 1, green: 0.949, blue: 0.8 };
    const pr = people.length, er = 2 + pr + 2; // řádek hlavičky seznamu = 2 + pr + 1, data od er
    await G.batchUpdate(this.sid, [{ updateCells: { range: R(0, total + 1), fields: "userEnteredValue,userEnteredFormat" } }]);
    await G.batchUpdateValues(this.sid, [{ range: G.rng(name, `${A1c(0, col)}:${A1c(rows.length - 1, col + W - 1)}`), values: rows }]);
    await G.batchUpdate(this.sid, [
      { repeatCell: { range: R(0, 1, col, col + 1), cell: { userEnteredFormat: { textFormat: { bold: true }, wrapStrategy: "OVERFLOW_CELL" } }, fields: "userEnteredFormat.textFormat,userEnteredFormat.wrapStrategy" } },
      { repeatCell: { range: R(1, 2), cell: { userEnteredFormat: { backgroundColor: YEL, textFormat: { bold: true } } }, fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat" } },
      { repeatCell: { range: R(2 + pr + 1, 2 + pr + 2), cell: { userEnteredFormat: { backgroundColor: YEL, textFormat: { bold: true } } }, fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat" } },
      { repeatCell: { range: R(2, 2 + pr, col + 1, col + W), cell: { userEnteredFormat: { numberFormat: KC } }, fields: "userEnteredFormat.numberFormat" } },
      ...(list.length ? [
        { repeatCell: { range: R(er, er + list.length, col, col + 1), cell: { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "yy-mm-dd" }, horizontalAlignment: "LEFT" } }, fields: "userEnteredFormat.numberFormat,userEnteredFormat.horizontalAlignment" } },
        { repeatCell: { range: R(er, er + list.length, col + 2, col + 3), cell: { userEnteredFormat: { numberFormat: KC } }, fields: "userEnteredFormat.numberFormat" } },
      ] : []),
    ]);
  }
  async setBalance(kolik) {
    await this.log("zustatek", "", { kolik: Number(kolik), at: Date.now() });
    await this.rebuildPrehled();
  }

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
    if (rec.uhrada === "pokladna" && !rec.osobni) {
      await G.appendValues(this.sid, G.rng(this.N("Pokladna"), "A:F"), [[monthLabel(month), rec.num, rec.co, rec.kolik, rec.platil || "", rec.kdy]]);
    }
    await this.log("doklad", id, stripThumbs(full));
    try { await this.resequence(month); } catch (e) { this.warnings.push(`seřazení dokladů podle data se nepovedlo: ${e.message}`); }
    try { await this.rebuildPrehled(); } catch (e) { this.warnings.push(`přehled se nepodařilo obnovit: ${e.message}`); }
    return this.db.doklady.find((x) => x.id === id) || full;
  }

  async writeRow(month, d, opts = {}) {
    const title = await this.ensureMonthSheet(month);
    const { layout, rows } = await this.sheetRows(month, true);
    if (!layout || !layout.total) throw new Error(`v listu „${title}“ jsem nenašel hlavičku „fa“ nebo řádek „Celkem“. nic jsem nezapsal.`);
    if (!layout.std) throw new Error(`list „${title}“ má sloupce v jiném pořadí než fa, Co, Kolik, EUR, Kdo, Kdy. nic jsem nezapsal, ať nic nerozbiju.`);
    await this.headerLabels(title, layout, (await this.sheetRows(month)).values);
    if (rows.some((r) => r.num === Number(d.num))) this.warnings.push(`číslo ${d.num} už v listu „${title}“ je, řádek jsem přesto přidal`);
    const props = this.sheets.get(title);
    // firemní doklad: hned za poslední řádek, který sčítá Celkem; osobní: těsně nad Celkem, mimo součet
    let at = layout.totalRow; // 0-based index vloženého řádku
    let start = layout.headerRow + 2;
    const ranges = layout.sumRanges;
    let end = null; // poslední řádek součtu po vložení (1-based)
    if (!d.osobni && ranges && ranges.length === 1 && ranges[0][0] > layout.headerRow + 1) {
      start = ranges[0][0];
      if (ranges[0][1] < layout.totalRow) at = ranges[0][1];
      end = ranges[0][1] + 1;
      // zaplacená faktura se řadí podle čísla: před řádek dokladu, který teď má číslo o jedno vyšší
      const next = opts.before != null && rows.find((r) => r.num === Number(opts.before) && !r.mimo);
      if (next && next.row + 1 >= start && next.row + 1 <= ranges[0][1]) at = next.row;
    }
    const row1 = at + 1;
    if (end == null || end < row1) end = row1;
    const totalRow1 = layout.totalRow + 2; // Celkem bude o řádek níž
    // přečti součet předem: po vložení řádku ho opravíme jen když je to prostý SUM ve sloupci C
    const before = (await G.getFormulas(this.sid, G.rng(title, `C${layout.totalRow + 1}`)))[0]?.[0];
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
        cell: { userEnteredFormat: { numberFormat: dateFmt(month) } }, fields: "userEnteredFormat.numberFormat" } },
    ]);
    await G.updateValues(this.sid, G.rng(title, `A${row1}:I${row1}`), [rowVals(d, d.files?.[0]?.url, this.S)]);
    if (d.files?.[0]?.url) {
      await G.batchUpdate(this.sid, [{ repeatCell: { range: { sheetId: props.sheetId, startRowIndex: at, endRowIndex: at + 1, startColumnIndex: 0, endColumnIndex: 1 },
        cell: { userEnteredFormat: { textFormat: LINK_TEXT } }, fields: "userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.underline" } }]);
    }
    // součet Celkem: prostý SUM ve sloupci C přepíšeme tak, aby bral všechny řádky dokladů
    if (d.osobni) {
      // osobní řádek do součtu nepatří; prostý SUM končí nad ním, takže se nic neopravuje
    } else if (SIMPLE_SUM.test(String(before ?? "")) || before === 0 || before === "0") {
      await G.updateValues(this.sid, G.rng(title, `C${totalRow1}`), [[`=SUM(C${start}:C${end})`]]);
    } else if (before !== undefined && before !== "") {
      this.warnings.push(`součet „Celkem“ v listu „${title}“ není obyčejný SUM, nový řádek do něj možná nepočítá. zkontroluj ho prosím.`);
    }
    this.monthCache.delete(month);
  }

  /** Řádek dokladu appky v měsíčním listu (podle čísla; osobní a firemní zvlášť). */
  async findOwnRow(d) {
    const { rows, title } = await this.sheetRows(d.month, true);
    const r = rows.find((x) => x.num === Number(d.num) && !!x.mimo === !!d.mimo) || rows.find((x) => x.num === Number(d.num));
    return { r, title };
  }

  /**
   * Smazání dokladu (Michal o to požádal, potvrzuje se v appce dvakrát): soubory do koše na Disku,
   * řádek z měsíčního listu pryč, další doklady appky v měsíci se přečíslují (soubory i čísla v listu).
   */
  async deleteDoklad(id) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("smazat jde jen doklad nahraný appkou. řádek, který je jen v tabulce, smaž v tabulce.");
    const { r, title } = await this.findOwnRow(d);
    for (const f of d.files || []) if (f.id) { try { await G.trashFile(f.id); } catch (e) { this.warnings.push(`soubor ${f.name} se nepodařilo dát do koše: ${e.message}`); } }
    if (r) {
      const props = this.sheets.get(title);
      await G.batchUpdate(this.sid, [{ deleteDimension: { range: { sheetId: props.sheetId, dimension: "ROWS", startIndex: r.row, endIndex: r.row + 1 } } }]);
    }
    if (d.uhrada === "pokladna" && !d.osobni) {
      await G.appendValues(this.sid, G.rng(this.N("Pokladna"), "A:F"), [[monthLabel(d.month), d.num, `smazáno: ${d.co}`, -Number(d.kolik), d.platil || "", new Date().toISOString().slice(0, 10)]]);
    }
    await this.log("smazano", id, { num: d.num, month: d.month });
    this.monthCache.delete(d.month);
    // když po smazání zbyl v Celkem neplatný odkaz (smazaný jediný řádek), dej tam 0
    const after = await this.sheetRows(d.month, true);
    if (after.layout?.total && /#REF!/i.test(after.formula)) await G.updateValues(this.sid, G.rng(title, `${after.layout.sumCol}${after.layout.totalRow + 1}`), [[0]]);
    this.monthCache.delete(d.month);
    await this.renumberAfter(d.month, Number(d.num));
    try { await this.rebuildPrehled(); } catch { /* nevadí */ }
  }

  /** Po smazání čísla n: doklady appky s vyšším číslem posune o jedno dolů (jen když vyšší čísla jsou všechna appky). */
  async renumberAfter(month, n) {
    const { rows } = await this.sheetRows(month, true);
    const own = this.db.doklady.filter((x) => x.month === month && Number(x.num) > n).sort((a, b) => a.num - b.num);
    const ownNums = new Set(own.map((x) => Number(x.num)));
    const foreign = rows.filter((x) => x.num > n && !ownNums.has(x.num));
    if (foreign.length) { this.warnings.push(`čísla za ${n} jsou i v řádcích zapsaných ručně, nepřečísloval jsem je`); return; }
    for (const d of own) await this.setNumber(d, Number(d.num) - 1);
  }

  /** Nové číslo dokladu appky: přejmenuje jeho soubory (RRRR-MM_NN…) a opraví číslo v listu. Nic nemaže. */
  async setNumber(d, nn) {
    const month = d.month;
    const { r, title } = await this.findOwnRow(d); // řádek hledáme ještě podle starého čísla
    const files = [];
    for (const f of d.files || []) {
      const name = rebaseFileName(f.name, docBase(month, nn, d.kdy));
      if (f.id && name !== f.name) { try { await G.renameFile(f.id, name); } catch (e) { this.warnings.push(`soubor ${f.name} se nepodařilo přejmenovat: ${e.message}`); } }
      files.push({ ...f, name });
    }
    const upd = { ...d, num: nn, files };
    if (r) await G.updateValues(this.sid, G.rng(title, `A${r.row + 1}`), [[rowValues(upd, files[0]?.url, this.S)[0]]]);
    else this.warnings.push(`doklad ${d.num} (${d.co}) jsem v listu nenašel, číslo jsem změnil jen u souborů`);
    await this.log("doklad", d.id, { num: nn, files });
    this.monthCache.delete(month);
  }

  /** Smaže jeden soubor dokladu (do koše na Disku). Když to byl hlavní, odkaz v listu vede na další soubor. */
  async removeFile(id, fileId) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("doklad nenalezen");
    const f = (d.files || []).find((x) => x.id === fileId);
    if (!f) throw new Error("soubor nenalezen");
    await G.trashFile(fileId);
    const files = d.files.filter((x) => x.id !== fileId);
    if (d.files[0]?.id === fileId) {
      const { r, title } = await this.findOwnRow(d);
      if (r) await G.updateValues(this.sid, G.rng(title, `A${r.row + 1}`), [[rowValues(d, files[0]?.url, this.S)[0]]]);
    }
    await this.log("doklad", id, { files });
    return this.db.doklady.find((x) => x.id === id);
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

  /**
   * Úprava dokladu nahraného appkou (Michal o to požádal 2026-12-15): přepíše jeho řádek v měsíčním listu
   * (B–I, číslo a odkaz zůstávají), u změny karta ↔ pokladna přesune soubory do druhé složky a list
   * Pokladna dostane opravný řádek. Datum jen v rámci stejného měsíce.
   */
  async updateDoklad(id, patch) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("upravit jde jen doklad nahraný appkou. řádek zapsaný ručně uprav v tabulce.");
    if (patch.kdy && monthOf(patch.kdy) !== d.month) throw new Error("datum musí zůstat ve stejném měsíci. když doklad patří jinam, smaž ho a nahraj znovu.");
    const upd = { ...d, ...patch };
    const { r, title } = await this.findOwnRow(d);
    if (!r) throw new Error(`doklad ${d.num} jsem v listu „${title}“ nenašel, nic jsem nezměnil`);
    let files = d.files || [];
    const wasP = d.uhrada === "pokladna", isP = upd.uhrada === "pokladna";
    if (wasP !== isP && files.length) {
      const folders = await this.ensureMonthFolders(d.month);
      const to = isP ? folders.pokladna : folders.karta, from = isP ? folders.karta : folders.pokladna;
      const moved = [];
      for (const f of files) {
        if (!f.id) { moved.push(f); continue; }
        try { const res = await G.moveFile(f.id, f.name, to, f.folder || from); moved.push({ ...f, folder: to, url: res.webViewLink || f.url }); }
        catch (e) { this.warnings.push(`soubor ${f.name} se nepodařilo přesunout: ${e.message}`); moved.push(f); }
      }
      files = moved;
    }
    upd.files = files;
    await G.updateValues(this.sid, G.rng(title, `B${r.row + 1}:I${r.row + 1}`), [rowVals(upd, files[0]?.url, this.S).slice(1)]);
    await this.dateFormatRows(title, d.month, [r.row]);
    if (!d.osobni && (wasP || isP) && (wasP !== isP || d.kolik !== upd.kolik || d.platil !== upd.platil)) {
      const rows = [];
      if (wasP) rows.push([monthLabel(d.month), d.num, `oprava: ${d.co}`, -Number(d.kolik), d.platil || "", d.kdy]);
      if (isP) rows.push([monthLabel(d.month), d.num, upd.co, Number(upd.kolik), upd.platil || "", upd.kdy]);
      await G.appendValues(this.sid, G.rng(this.N("Pokladna"), "A:F"), rows);
    }
    const { co, kolik, eur, kdy, uhrada, platil, kategorie, akce, pozn } = upd;
    await this.log("doklad", id, { co, kolik, eur, kdy, uhrada, platil, kategorie, akce, pozn, files });
    this.monthCache.delete(d.month);
    { try { await this.resequence(d.month); } catch (e) { this.warnings.push(`seřazení podle data se nepovedlo: ${e.message}`); } }
    try { await this.rebuildPrehled(); } catch { /* nevadí */ }
    return this.db.doklady.find((x) => x.id === id);
  }

  /** Číslo, které doklad s tímhle datem dostane (podle data zaplacení mezi doklady měsíce). */
  async numberForDate(month, kdy) {
    const all = await this.doklady(month);
    return numberByDate(all.filter((d) => d.num != null).map((d) => ({ num: d.num, kdy: d.kdy, own: !d.fromSheet })), kdy).num;
  }

  /**
   * Seřadí doklady appky v měsíci podle data zaplacení (Michal 2026-12-15): čísla se přidělí znovu
   * (stejná sada čísel, jen v pořadí podle data), soubory se přejmenují a řádky v listu se přeskládají
   * tak, aby šly po sobě. Obsah řádků se jen přesouvá tak, jak je v tabulce (i s ručními úpravami),
   * mění se jen číslo v A. Když jsou v měsíci čísla zapsaná ručně, nic se nemění.
   */
  async resequence(month) {
    const { rows, title, layout } = await this.sheetRows(month, true);
    if (!layout?.std) return 0;
    const own = this.db.doklady.filter((d) => d.month === month && d.num != null);
    if (!own.length) return 0;
    const used = new Set();
    const slotOf = new Map();
    for (const d of own) {
      const r = rows.find((x) => !used.has(x.row) && x.num === Number(d.num) && !!x.mimo === !!d.mimo) || rows.find((x) => !used.has(x.row) && x.num === Number(d.num));
      if (!r) { this.warnings.push(`doklad ${d.num} (${d.co}) jsem v listu nenašel, pořadí podle data jsem nechal být`); return 0; }
      used.add(r.row); slotOf.set(d.id, r.row);
    }
    const manual = rows.some((r) => r.num != null && !used.has(r.row)); // ručně číslované řádky: čísla neměnit
    const sorted = [...own].sort((a, b) => (a.kdy < b.kdy ? -1 : a.kdy > b.kdy ? 1 : a.num - b.num));
    const nums = own.map((d) => Number(d.num)).sort((a, b) => a - b);
    const newNum = new Map(manual ? own.map((d) => [d.id, Number(d.num)]) : sorted.map((d, i) => [d.id, nums[i]]));
    const renumber = own.some((d) => newNum.get(d.id) !== Number(d.num));
    // obsah řádků tak, jak je v tabulce
    const rowIdx = [...slotOf.values()];
    const minR = Math.min(...rowIdx), maxR = Math.max(...rowIdx);
    const block = await G.getFormulas(this.sid, G.rng(title, `A${minR + 1}:I${maxR + 1}`));
    // datum od prosince vždy jako skutečné datum (text „2026-12-14“ nebo „8. 12. 2026“ se převede)
    const fixDate = (x) => {
      if (month < DATE_NAMES_FROM || typeof x !== "string") return x;
      const iso = cellDate(x);
      return iso ? sheetSerial(iso) : x;
    };
    // text, který by Sheets při zápisu převedly na číslo nebo datum (např. „12/1“), zůstane textem
    const keepText = (x) => (typeof x === "string" && !x.startsWith("=") && /^[\s\d+\-.,/:]/.test(x) && x.trim() !== "" ? `'${x}` : x);
    const content = (row) => { const v = (block[row - minR] || []).map((x, i) => (i === 5 ? fixDate(x) : keepText(x))); while (v.length < 9) v.push(""); return v; };
    const textDates = rowIdx.some((r) => typeof (block[r - minR] || [])[5] === "string" && month >= DATE_NAMES_FROM);
    const props = this.sheets.get(title);
    if (renumber || textDates) {
      const writes = [], fmt = [];
      // každý blok (firemní / osobní) zvlášť: sloty seřazené podle řádku, doklady podle nového čísla
      for (const mimo of [false, true]) {
        const group = own.filter((d) => !!d.mimo === mimo);
        const slots = group.map((d) => slotOf.get(d.id)).sort((a, b) => a - b);
        const byNum = [...group].sort((a, b) => newNum.get(a.id) - newNum.get(b.id));
        byNum.forEach((d, k) => {
          const v = content(slotOf.get(d.id));
          const nn = newNum.get(d.id);
          const url = d.files?.[0]?.url;
          v[0] = url ? `=HYPERLINK(${fstr(url)}${this.S}${nn})` : nn;
          writes.push({ row: slots[k], v });
          fmt.push({ repeatCell: { range: { sheetId: props.sheetId, startRowIndex: slots[k], endRowIndex: slots[k] + 1, startColumnIndex: 0, endColumnIndex: 1 },
            cell: { userEnteredFormat: { textFormat: url ? LINK_TEXT : { foregroundColor: { red: 0.13, green: 0.13, blue: 0.13 }, underline: false } } },
            fields: "userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.underline" } });
        });
      }
      // zapisují se jen řádky dokladů appky (souvislé úseky najednou), cizí řádky mezi nimi zůstanou netknuté
      const ws = writes.sort((a, b) => a.row - b.row);
      for (let i = 0; i < ws.length;) {
        let j = i;
        while (j + 1 < ws.length && ws[j + 1].row === ws[j].row + 1) j++;
        await G.updateValues(this.sid, G.rng(title, `A${ws[i].row + 1}:I${ws[j].row + 1}`), ws.slice(i, j + 1).map((w) => w.v));
        i = j + 1;
      }
      await G.batchUpdate(this.sid, fmt);
    }
    if (month >= DATE_NAMES_FROM) await this.dateFormatRows(title, month, rowIdx);
    // soubory: od prosince RR-MM-DD_NN, starší RRRR-MM_NN (podle čísla a data)
    let changed = 0;
    for (const d of own) {
      const nn = newNum.get(d.id);
      const files = [];
      let diff = false;
      for (const f of d.files || []) {
        const name = rebaseFileName(f.name, docBase(month, nn, d.kdy));
        if (name !== f.name) {
          diff = true;
          if (f.id) { try { await G.renameFile(f.id, name); } catch (e) { this.warnings.push(`soubor ${f.name} se nepodařilo přejmenovat: ${e.message}`); files.push(f); continue; } }
        }
        files.push({ ...f, name });
      }
      if (diff || nn !== Number(d.num)) { await this.log("doklad", d.id, { num: nn, files }); changed++; }
    }
    this.monthCache.delete(month);
    return changed;
  }

  /** Formát data ve sloupci F u daných řádků (od prosince RR-MM-DD). */
  async dateFormatRows(title, month, rowIdx) {
    const props = this.sheets.get(title);
    if (!props || !rowIdx.length) return;
    await G.batchUpdate(this.sid, rowIdx.map((r) => ({ repeatCell: { range: { sheetId: props.sheetId, startRowIndex: r, endRowIndex: r + 1, startColumnIndex: 5, endColumnIndex: 6 },
      cell: { userEnteredFormat: { numberFormat: dateFmt(month) } }, fields: "userEnteredFormat.numberFormat" } })));
  }


  /** Oprava data podle výpisu (po potvrzení uživatelem): sloupec F v měsíčním listu. */
  async fixDate(id, kdy) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("doklad nenalezen");
    const { rows, title } = await this.sheetRows(d.month, true);
    const r = rows.find((x) => x.num === Number(d.num));
    if (r) { await G.updateValues(this.sid, G.rng(title, `F${r.row + 1}`), [[sheetSerial(kdy)]]); await this.dateFormatRows(title, d.month, [r.row]); }
    await this.log("doklad", id, { kdy, kdyPuvodne: d.kdyPuvodne || d.kdy });
    this.monthCache.delete(d.month);
    try { await this.resequence(d.month); } catch (e) { this.warnings.push(`seřazení podle data se nepovedlo: ${e.message}`); }
    return this.db.doklady.find((x) => x.id === id);
  }

  // ---------- faktury k zaplacení ----------
  // Faktura, která ještě není zaplacená: soubor do <Účetnictví>/K zaplacení, řádek do listu „K zaplacení“.
  // Do měsíčního listu (a do součtu Celkem) jde až po zaplacení, s číslem podle data zaplacení.

  async faktury() {
    return [...this.db.faktury].filter((x) => !x.zaplaceno).sort((a, b) => (a.splatnost < b.splatnost ? -1 : 1));
  }

  async faktura(id) {
    return this.db.faktury.find((x) => x.id === id) || null;
  }

  async unpaidFolder() {
    const cur = this.db.folders["k-zaplaceni"];
    if (cur?.id) return cur.id;
    const f = await G.ensureFolder("K zaplacení", this.cfg.rootFolderId);
    await this.log("slozky", "k-zaplaceni", { id: f.id });
    return f.id;
  }

  /** Řádek faktury v listu K zaplacení (podle id ve sloupci K). */
  async fakturaRow(id) {
    const t = this.N("K zaplacení");
    const ids = await G.getValues(this.sid, G.rng(t, "K1:K"));
    const i = ids.findIndex((r) => String(r?.[0] ?? "") === id);
    return i >= 0 ? i + 1 : null;
  }

  async addFaktura(x) {
    const { blobs = [], ...rec } = x;
    const folderId = await this.unpaidFolder();
    const files = [];
    for (let i = 0; i < blobs.length; i++) {
      const up = await G.uploadFile(blobs[i], rec.files[i].name, folderId);
      files.push({ ...rec.files[i], name: up.name, id: up.id, url: up.webViewLink, folder: folderId });
    }
    const id = `f-${Date.now()}`;
    const full = { ...rec, files, id };
    await G.appendValues(this.sid, G.rng(this.N("K zaplacení"), "A:K"), [[
      sheetSerial(rec.splatnost), rec.co, rec.kolik, rec.eur ?? "", rec.kategorie || "", rec.akce || "", rec.pozn || "",
      files[0]?.url ? `=HYPERLINK(${fstr(files[0].url)}${this.S}${fstr(files[0].name)})` : "", "", "", id,
    ]]);
    await this.log("faktura", id, stripThumbs(full));
    return full;
  }

  /**
   * Faktura je zaplacená: dostane číslo podle data zaplacení (doklady appky s pozdějším datem se
   * posunou o jedno), soubory se přesunou do měsíce Karta/Pokladna a přejmenují, řádek jde do měsíčního listu.
   * Pořadí kroků je takové, aby se při chybě nic neztratilo: nejdřív posun čísel, pak soubor, pak řádek.
   */
  async payFaktura(id, pay) {
    const fa = this.db.faktury.find((x) => x.id === id);
    if (!fa) throw new Error("faktura nenalezena");
    if (fa.zaplaceno) throw new Error("tahle faktura už je zaplacená");
    const month = monthOf(pay.kdy);
    if (this.db.uzaverky[month]) this.warnings.push(`${monthLabel(month)} už byl připravený pro účetní. faktura do něj přibyla, dej jí vědět.`);
    const folders = await this.ensureMonthFolders(month);
    await this.ensureMonthSheet(month);
    const { rows } = await this.sheetRows(month, true);
    const own = this.db.doklady.filter((d) => d.month === month);
    const isOwn = (r) => own.some((d) => Number(d.num) === r.num);
    const plan = numberByDate(rows.map((r) => ({ num: r.num, kdy: r.kdy, own: isOwn(r) })), pay.kdy);
    const num = plan.num;
    const moved = [];
    for (const n of plan.shift) {
      const d = this.db.doklady.find((x) => x.month === month && Number(x.num) === n);
      if (d) { await this.setNumber(d, n + 1); moved.push([n, n + 1]); }
    }
    const uhrada = pay.uhrada === "pokladna" ? "pokladna" : "karta";
    const folderId = uhrada === "pokladna" ? folders.pokladna : folders.karta;
    const files = [];
    for (const [i, f] of (fa.files || []).entries()) {
      const ext = /\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1]?.toLowerCase() || "pdf";
      const name = fileName(month, num, ext, i ? f.suffix || `soubor ${i + 1}` : "", pay.kdy);
      if (f.id) {
        try { const res = await G.moveFile(f.id, name, folderId, f.folder); files.push({ ...f, name: res.name, url: res.webViewLink || f.url, folder: folderId }); continue; }
        catch (e) { this.warnings.push(`soubor ${f.name} se nepodařilo přesunout: ${e.message}. zůstal ve složce K zaplacení.`); }
      }
      files.push(f);
    }
    const dId = `g-${Date.now()}`;
    const { id: _faId, splatnost, zaplaceno, ...base } = fa;
    const full = {
      ...base, num, kdy: pay.kdy, kolik: pay.kolik ?? fa.kolik, uhrada, platil: uhrada === "pokladna" ? pay.platil || null : null,
      files, month, id: dId, faktura: { id, splatnost },
      ...(fa.osobni ? { osobni: true, mimo: true } : {}),
    };
    try {
      await this.writeRow(month, full, { before: plan.shift.length ? num + 1 : null });
    } catch (e) {
      // čísla i soubory už jsou hotové, deník to ví; řádek chybí -> ať to Michal ví
      await this.log("doklad", dId, stripThumbs(full));
      await this.log("faktura", id, { zaplaceno: pay.kdy, doklad: dId, num, month });
      throw new Error(`soubor je přesunutý a doklad má číslo ${num}, ale řádek do listu se nezapsal: ${e.message}`);
    }
    if (uhrada === "pokladna" && !full.osobni) {
      await G.appendValues(this.sid, G.rng(this.N("Pokladna"), "A:F"), [[monthLabel(month), num, full.co, full.kolik, full.platil || "", pay.kdy]]);
    }
    await this.log("doklad", dId, stripThumbs(full));
    await this.log("faktura", id, { zaplaceno: pay.kdy, doklad: dId, num, month });
    try { await this.resequence(month); } catch (e) { this.warnings.push(`seřazení podle data se nepovedlo: ${e.message}`); }
    try {
      const r = await this.fakturaRow(id);
      if (r) await G.updateValues(this.sid, G.rng(this.N("K zaplacení"), `H${r}:J${r}`), [[
        files[0]?.url ? `=HYPERLINK(${fstr(files[0].url)}${this.S}${fstr(files[0].name)})` : "", sheetSerial(pay.kdy), `${monthLabel(month)} č. ${this.db.doklady.find((x) => x.id === dId)?.num ?? num}`,
      ]]);
    } catch (e) { this.warnings.push(`v listu K zaplacení se nepodařilo označit zaplacení: ${e.message}`); }
    try { await this.rebuildPrehled(); } catch { /* nevadí */ }
    return { doklad: this.db.doklady.find((x) => x.id === dId) || full, moved };
  }

  /** Smazání nezaplacené faktury nahrané omylem (dvojí potvrzení v appce): soubory do koše, v listu „smazáno“. */
  async deleteFaktura(id) {
    const fa = this.db.faktury.find((x) => x.id === id);
    if (!fa) throw new Error("faktura nenalezena");
    if (fa.zaplaceno) throw new Error("zaplacená faktura je už doklad, smaž ji tam");
    for (const f of fa.files || []) if (f.id) { try { await G.trashFile(f.id); } catch (e) { this.warnings.push(`soubor ${f.name} se nepodařilo dát do koše: ${e.message}`); } }
    const r = await this.fakturaRow(id);
    if (r) await G.updateValues(this.sid, G.rng(this.N("K zaplacení"), `I${r}`), [["smazáno"]]);
    await this.log("fakturaSmazana", id, {});
  }

  async styleKZaplaceni() {
    const p = this.sheets.get(this.N("K zaplacení"));
    if (!p) return;
    const R = (r0, r1, c0, c1) => ({ sheetId: p.sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
    const ink = { red: 0.13, green: 0.13, blue: 0.13 };
    const grey = { red: 0.6, green: 0.6, blue: 0.6 };
    await G.batchUpdate(this.sid, [
      // 1. řádek je skrytá hlavička pro starší verze appky, viditelná hlavička je ve 2. řádku
      { updateDimensionProperties: { range: { sheetId: p.sheetId, dimension: "ROWS", startIndex: 0, endIndex: 1 }, properties: { hiddenByUser: true }, fields: "hiddenByUser" } },
      { repeatCell: { range: R(1, 2, 0, 10), cell: { userEnteredFormat: { backgroundColor: YELLOW3, textFormat: { bold: true, foregroundColor: ink } } }, fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat" } },
      { repeatCell: { range: R(1, 2000, 0, 1), cell: { userEnteredFormat: { numberFormat: DATE_FMT } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: R(1, 2000, 2, 3), cell: { userEnteredFormat: { numberFormat: KC } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: R(1, 2000, 3, 4), cell: { userEnteredFormat: { numberFormat: EUR_FMT } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: R(1, 2000, 7, 8), cell: { userEnteredFormat: { textFormat: LINK_TEXT } }, fields: "userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.underline" } },
      { repeatCell: { range: R(1, 2000, 8, 9), cell: { userEnteredFormat: { numberFormat: DATE_FMT } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: R(0, 2000, 10, 11), cell: { userEnteredFormat: { textFormat: { foregroundColor: grey, fontSize: 8 } } }, fields: "userEnteredFormat.textFormat" } },
      { updateSheetProperties: { properties: { sheetId: p.sheetId, gridProperties: { frozenRowCount: 2 } }, fields: "gridProperties.frozenRowCount" } },
      { updateDimensionProperties: { range: { sheetId: p.sheetId, dimension: "COLUMNS", startIndex: 1, endIndex: 2 }, properties: { pixelSize: 240 }, fields: "pixelSize" } },
      { updateDimensionProperties: { range: { sheetId: p.sheetId, dimension: "COLUMNS", startIndex: 7, endIndex: 8 }, properties: { pixelSize: 220 }, fields: "pixelSize" } },
    ]);
  }

  // ---------- příjmy, zápůjčky ----------

  async addPrijem(p) {
    const month = monthOf(p.kdy);
    const { blobs = [], ...rec } = p;
    const num = this.db.prijmy.filter((x) => x.month === month).length + 1;
    const files = [];
    if (blobs.length) {
      const prijmyId = await this.prijmyFolder(month);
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

  async prijmyFolder(month) {
    const folders = await this.ensureMonthFolders(month);
    if (folders.prijmy) return folders.prijmy;
    const id = (await G.ensureFolder("Příjmy", folders.month || this.cfg.rootFolderId)).id;
    await this.log("slozky", month, { ...folders, prijmy: id });
    return id;
  }

  // ---------- očekávané příjmy (vydané faktury) ----------
  // Soubor do <Účetnictví>/Očekávané příjmy, řádek do listu „Očekávané příjmy“. Po zaplacení
  // (z výpisu nebo ručně) se z něj stane příjem v měsíci zaplacení a soubor se přesune do jeho složky Příjmy.

  async ocekavane() {
    return this.db.ocekavane.filter((x) => !x.prislo).sort((a, b) => (a.splatnost < b.splatnost ? -1 : 1));
  }

  async ocekavany(id) {
    return this.db.ocekavane.find((x) => x.id === id) || null;
  }

  async addOcekavany(x) {
    const { blobs = [], ...rec } = x;
    const files = [];
    if (blobs.length) {
      let folderId = this.db.folders["ocekavane"]?.id;
      if (!folderId) {
        folderId = (await G.ensureFolder("Očekávané příjmy", this.cfg.rootFolderId)).id;
        await this.log("slozky", "ocekavane", { id: folderId });
      }
      for (let i = 0; i < blobs.length; i++) {
        const up = await G.uploadFile(blobs[i], rec.files[i].name, folderId);
        files.push({ ...rec.files[i], name: up.name, id: up.id, url: up.webViewLink, folder: folderId });
      }
    }
    const id = `o-${Date.now()}`;
    const full = { ...rec, files, id };
    await this.log("ocekavany", id, full);
    try { await this.rebuildPrehled(); } catch { /* nevadí */ }
    return full;
  }

  /** Očekávaný příjem přišel: zapíše se jako příjem měsíce zaplacení, soubor se přesune a přejmenuje. */
  async confirmOcekavany(id, pay) {
    const x = this.db.ocekavane.find((o) => o.id === id);
    if (!x) throw new Error("očekávaný příjem nenalezen");
    if (x.prislo) throw new Error("tenhle příjem už je potvrzený");
    const month = monthOf(pay.kdy);
    const num = this.db.prijmy.filter((p) => p.month === month).length + 1;
    const files = [];
    if ((x.files || []).length) {
      const folderId = await this.prijmyFolder(month);
      for (const [i, f] of x.files.entries()) {
        const ext = /\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1]?.toLowerCase() || "pdf";
        const name = incomeFileName(month, num, ext, pay.kdy).replace(`.${ext}`, `${i ? `_soubor ${i + 1}` : ""}.${ext}`);
        try { const r = await G.moveFile(f.id, name, folderId, f.folder); files.push({ ...f, name: r.name, url: r.webViewLink || f.url, folder: folderId }); }
        catch (e) { this.warnings.push(`soubor ${f.name} se nepodařilo přesunout: ${e.message}. zůstal ve složce Očekávané příjmy.`); files.push(f); }
      }
    }
    const pid = `gp-${Date.now()}`;
    const kolik = pay.kolik ?? x.kolik;
    const rec = { co: x.co, kolik, kdy: pay.kdy, akce: x.akce || null, pozn: x.pozn || "", vs: x.vs || null, files, month, num, id: pid, ocekavany: id, ...(pay.txId ? { txId: pay.txId } : {}) };
    await G.appendValues(this.sid, G.rng(this.N("Příjmy"), "A:G"), [[monthLabel(month), rec.co, kolik, rec.kdy, rec.akce || "", rec.pozn || "", files[0] ? this.link(files[0].url, files[0].name) : ""]]);
    await this.log("prijem", pid, rec);
    await this.log("ocekavany", id, { prislo: pay.kdy, prijem: pid });
    try { await this.rebuildPrehled(); } catch { /* nevadí */ }
    return rec;
  }

  async deleteOcekavany(id) {
    const x = this.db.ocekavane.find((o) => o.id === id);
    if (!x) throw new Error("očekávaný příjem nenalezen");
    if (x.prislo) throw new Error("tenhle příjem už je potvrzený");
    for (const f of x.files || []) if (f.id) { try { await G.trashFile(f.id); } catch (e) { this.warnings.push(`soubor ${f.name} se nepodařilo dát do koše: ${e.message}`); } }
    await this.log("ocekavanySmazan", id, {});
    try { await this.rebuildPrehled(); } catch { /* nevadí */ }
  }

  /** Přidá řádky do listu Zápůjčky (A:F) pod poslední vyplněný řádek ve sloupci A. Vpravo je souhrn. */
  async appendZap(rows) {
    const t = this.N("Zápůjčky");
    const colA = await G.getValues(this.sid, G.rng(t, "A1:A"));
    let last = 0;
    colA.forEach((r, i) => { if (String(r?.[0] ?? "").trim()) last = i + 1; });
    await G.updateValues(this.sid, G.rng(t, `A${last + 1}:F${last + rows.length}`), rows);
  }

  async addZapujcka(z) {
    const month = monthOf(z.kdy);
    const num = this.db.zapujcky.filter((x) => monthOf(x.kdy) === month).length + 1;
    const id = `gz-${Date.now()}`;
    const rec = { ...z, id, month, num, splatky: [], files: [] };
    await this.appendZap([["zápůjčka", z.who, z.kolik, z.kdy, z.pozn || "", ""]]);
    await this.log("zapujcka", id, rec);
    return rec;
  }

  async addSplatka(id, s) {
    const z = this.db.zapujcky.find((x) => x.id === id);
    if (!z) throw new Error("zápůjčka nenalezena");
    const splatky = [...(z.splatky || []), { ...s, id: `s-${Date.now()}` }];
    await this.appendZap([["vrácení", z.who, -Number(s.kolik), s.kdy, "", ""]]);
    await this.log("zapujcka", id, { splatky });
    return this.db.zapujcky.find((x) => x.id === id);
  }

  async addZapujckaFile(id, file) {
    const z = this.db.zapujcky.find((x) => x.id === id);
    const folder = await G.ensureFolder("Zápůjčky", this.cfg.rootFolderId);
    const up = await G.uploadFile(file.blob, file.name, folder.id);
    const files = [...(z.files || []), { name: up.name, mime: file.mime, id: up.id, url: up.webViewLink }];
    await this.appendZap([["smlouva", z.who, "", z.kdy, `k zápůjčce z ${z.kdy}`, this.link(up.webViewLink, up.name)]]);
    await this.log("zapujcka", id, { files });
    return this.db.zapujcky.find((x) => x.id === id);
  }

  /**
   * Řádky zápůjček a vrácení v měsíčních listech (podle textu), které ještě nejsou načtené.
   * Jen čte. Michal je před načtením zkontroluje.
   */
  async findLoanRows() {
    const RE = /(za|zá)?půjč|pujc|vklad|vrác|vrac|splát|splac|splác/i;
    const BACK = /vrác|vrac|splát|splac|splác/i;
    const out = [];
    for (const m of this.monthSheets()) {
      let res;
      try { res = await this.sheetRows(m.month, true); } catch { continue; }
      const { rows, skipped, values, layout, title } = res;
      const cand = [...rows.map((r) => ({ row: r.row, co: r.co, kolik: r.kolik, kdy: r.kdy, kdo: r.platil || "" })),
        ...skipped.map((r) => ({ row: r.row, co: r.co, kolik: r.kolik, kdy: null, kdo: "" }))];
      for (const c of cand) {
        if (!RE.test(c.co)) continue;
        const key = `${title}!${c.row + 1}`;
        if (this.db.zapImport[key]) continue;
        const raw = values[c.row] || [];
        const text = [c.co, raw[layout.cols.kdo], raw[layout.cols.pozn], raw[layout.cols.kategorie]].map((x) => String(x ?? "")).join(" ");
        const who = this.db.people.find((p) => text.split(/[\s,;()]+/).some((w) => personMatch(w, p))) || "";
        out.push({ key, month: m.month, title, row: c.row + 1, co: c.co, kolik: Math.abs(Number(c.kolik) || 0), sign: Math.sign(Number(c.kolik) || 0),
          kdy: c.kdy || `${m.month}-01`, who, typ: BACK.test(c.co) ? "vrácení" : "zápůjčka" });
      }
    }
    return out.sort((a, b) => (a.kdy < b.kdy ? -1 : 1));
  }

  /** Načte vybrané řádky do zápůjček (list Zápůjčky + deník). Měsíční listy se nemění. */
  async importLoans(items) {
    for (const it of [...items].sort((x, y) => (x.kdy < y.kdy ? -1 : 1))) {
      const who = it.who || "?";
      const pozn = `${it.co} (z listu ${it.title}, ř. ${it.row})`;
      if (it.typ === "zápůjčka") {
        await this.addZapujcka({ who, kolik: it.kolik, kdy: it.kdy, pozn });
      } else {
        const open = this.db.zapujcky.filter((z) => z.who === who && (Number(z.kolik) - (z.splatky || []).reduce((a, x) => a + Number(x.kolik), 0)) > 0)
          .sort((a, b) => (a.kdy < b.kdy ? -1 : 1))[0];
        if (open) await this.addSplatka(open.id, { kolik: it.kolik, kdy: it.kdy });
        else {
          // vrácení bez zápůjčky v appce: zapíše se jako řádek „vrácení“, ať souhrn sedí
          const id = `gz-${Date.now()}`;
          await this.appendZap([["vrácení", who, -it.kolik, it.kdy, pozn, ""]]);
          await this.log("zapujcka", id, { who, kolik: -it.kolik, kdy: it.kdy, pozn, id, month: monthOf(it.kdy), num: 0, splatky: [], files: [] });
        }
      }
      await this.log("zapImport", it.key, { typ: it.typ });
    }
    await this.styleZapujcky();
  }

  /** List Zápůjčky: hezky naformátovaný a se souhrnem, kolik firma komu dluží. Je to list appky. */
  async styleZapujcky() {
    const t = this.N("Zápůjčky");
    const p = this.sheets.get(t);
    if (!p) return;
    const S = this.S;
    const people = this.db.people;
    const sum = [["kdo", "firma dluží"], ...people.map((who, i) => [who, `=SUMIF(B:B${S}H${i + 2}${S}C:C)`]), ["celkem", `=SUM(I2:I${people.length + 1})`]];
    await G.updateValues(this.sid, G.rng(t, "H1"), sum);
    const n = people.length + 2;
    const R = (r0, r1, c0, c1) => ({ sheetId: p.sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
    const ink = { red: 0.13, green: 0.13, blue: 0.13 };
    const head = { backgroundColor: YELLOW3, textFormat: { bold: true, foregroundColor: ink } };
    await G.batchUpdate(this.sid, [
      { repeatCell: { range: R(0, 1, 0, 6), cell: { userEnteredFormat: head }, fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat" } },
      { repeatCell: { range: R(0, 1, 7, 9), cell: { userEnteredFormat: head }, fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat" } },
      { repeatCell: { range: R(n - 1, n, 7, 9), cell: { userEnteredFormat: head }, fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat" } },
      { repeatCell: { range: R(1, 2000, 2, 3), cell: { userEnteredFormat: { numberFormat: KC } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: R(1, n, 8, 9), cell: { userEnteredFormat: { numberFormat: KC } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: R(1, 2000, 3, 4), cell: { userEnteredFormat: { numberFormat: DATE_FMT } }, fields: "userEnteredFormat.numberFormat" } },
      { repeatCell: { range: R(1, 2000, 5, 6), cell: { userEnteredFormat: { textFormat: LINK_TEXT } }, fields: "userEnteredFormat.textFormat.foregroundColor,userEnteredFormat.textFormat.underline" } },
      { updateSheetProperties: { properties: { sheetId: p.sheetId, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } },
      { updateDimensionProperties: { range: { sheetId: p.sheetId, dimension: "COLUMNS", startIndex: 4, endIndex: 5 }, properties: { pixelSize: 280 }, fields: "pixelSize" } },
    ]);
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

  /**
   * List „Přehled“ (celý ho generuje appka, od prosince 2026). Nahoře shrnutí roku, pod ním měsíce
   * od nejnovějšího: náklady po kategoriích (s příklady a podílem), příjmy po aktivitách, očekávané příjmy.
   * Vzhled minimalistický: bílé pozadí, žádné barevné plochy, tenké šedé linky, čísla vpravo,
   * barva jen u čísel (náklady tmavě červené, příjmy tmavě zelené), vedlejší text šedě. Žádné větší písmo.
   */
  /**
   * List „Přehled“ je od 2026-12-16 Michalův: vzhled si upravil sám a appka ho nesmí měnit.
   * Appka jen přepisuje čísla u řádků, které v něm najde podle popisu (žádné formáty, řádky, sloupce),
   * buňky se vzorcem nechá být a do řádku „Aktuálně na účtu“ píše stav účtu jako v appce.
   * Při startu (guard) si list zálohuje do skrytého listu; kdyby ho starší verze appky na jiném
   * zařízení přegenerovala po svém, appka ho ze zálohy vrátí. Jen když Přehled v tabulce vůbec není,
   * založí ho v původní podobě (generatePrehled).
   */
  async rebuildPrehled({ guard = false } = {}) {
    try {
      if (!this.sheets.has(this.N("Přehled"))) return await this.generatePrehled();
      if (guard) await this.guardPrehled();
      await this.fillPrehled();
    } catch (e) {
      this.warnings.push(`přehled se nepodařilo aktualizovat: ${e.message}`);
    }
  }

  /** Jak poznáme Michalův Přehled: má řádek „Aktuálně na účtu“. */
  static isOwnPrehled(rows) {
    return rows.some((r) => (r || []).some((v) => normLabel(v) === "aktuálně na účtu"));
  }

  async guardPrehled() {
    const PR = this.N("Přehled");
    const rows = await G.getValues(this.sid, G.rng(PR, "A1:Z400"), "FORMATTED_VALUE");
    const own = GoogleStore.isOwnPrehled(rows);
    const backup = this.sheets.get(PREHLED_BACKUP);
    if (own) {
      // zálohu obnovit (smazat starou, zkopírovat aktuální list), skrytá na konci
      const req = [];
      if (backup) req.push({ deleteSheet: { sheetId: backup.sheetId } });
      req.push({ duplicateSheet: { sourceSheetId: this.sheets.get(PR).sheetId, insertSheetIndex: this.sheets.size - (backup ? 1 : 0), newSheetName: PREHLED_BACKUP } });
      const res = await G.batchUpdate(this.sid, req);
      if (backup) this.sheets.delete(PREHLED_BACKUP);
      const props = res.replies[res.replies.length - 1].duplicateSheet.properties;
      await G.batchUpdate(this.sid, [{ updateSheetProperties: { properties: { sheetId: props.sheetId, hidden: true }, fields: "hidden" } }]);
      this.sheets.set(PREHLED_BACKUP, { ...props, hidden: true });
      return;
    }
    // Přehled bez „Aktuálně na účtu“, ale s poznámkou starší appky = přegenerovala ho starší verze → vrátit ze zálohy
    // (poznámka pod nadpisem: „aktualizuje appka gg doklady…“ od 0.10.1, dřív „generuje appka gg doklady…“)
    const generated = rows.slice(0, 4).some((r) => (r || []).some((v) => /^(aktualizuje|generuje) appka gg doklady/.test(String(v).trim())));
    if (!backup || !generated) return;
    const old = this.sheets.get(PR);
    const res = await G.batchUpdate(this.sid, [
      { deleteSheet: { sheetId: old.sheetId } },
      { duplicateSheet: { sourceSheetId: backup.sheetId, insertSheetIndex: old.index, newSheetName: PR } },
    ]);
    this.sheets.delete(PR);
    const props = res.replies[1].duplicateSheet.properties;
    await G.batchUpdate(this.sid, [{ updateSheetProperties: { properties: { sheetId: props.sheetId, hidden: false, index: old.index }, fields: "hidden,index" } }]);
    this.sheets.set(PR, { ...props, hidden: false, index: old.index });
    this.warnings.push("list Přehled přepsala starší verze appky na jiném zařízení, vrátil jsem ho ze zálohy");
  }

  /**
   * Nový rok / nový měsíc do Michalova Přehledu (Michal 2026-12-16: „sama“, ve stylu jeho prosince).
   * Rok: zkopíruje celý blok nejnovějšího roku (hodnoty, vzorce i vzhled) nad něj a přepíše letopočet,
   * řádek „Aktuálně na účtu“ nekopíruje. Měsíc: nad nejnovější měsíc vloží řádky a každému dá vzhled
   * odpovídajícího řádku z nejnovějšího měsíce (nadpis, Náklady, kategorie, Příjmy, aktivita, mezera).
   * Čísla pak doplní fillPrehled. Nic nemaže, starší bloky nechává být.
   */
  async extendPrehled(data, years) {
    const PR = this.N("Přehled");
    const sheetId = () => this.sheets.get(PR).sheetId;
    const cap = (t, like) => (like === like.toUpperCase() && like !== like.toLowerCase() ? t.toUpperCase() : t);
    const MONTHS_CZ = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];
    for (let guard = 0; guard < 6; guard++) {
      const vals = await G.getValues(this.sid, G.rng(PR, "A1:Z400"));
      const P = parsePrehled(vals);
      const yb = P.blocks.filter((b) => b.key.startsWith("y")).sort((a, b) => (a.key < b.key ? 1 : -1))[0];
      const mb = P.blocks.filter((b) => b.key.startsWith("m")).sort((a, b) => (a.key < b.key ? 1 : -1))[0];
      const heights = await G.rowHeights(this.sid, G.rng(PR, "A1:A400")).catch(() => []);
      const copyH = (from, to) => (heights[from] ? [{ updateDimensionProperties: { range: { sheetId: sheetId(), dimension: "ROWS", startIndex: to, endIndex: to + 1 }, properties: { pixelSize: heights[from] }, fields: "pixelSize" } }] : []);
      const rowRange = (r0, r1) => ({ sheetId: sheetId(), startRowIndex: r0, endRowIndex: r1, startColumnIndex: 0, endColumnIndex: 26 });
      // --- nový rok ---
      const newYear = yb && years.map((y) => y.y).filter((y) => y > yb.key.slice(1)).sort()[0];
      if (newYear) {
        let end = yb.end;
        const balRow = P.rows.find((x) => x.r >= yb.start && x.r < yb.end && x.label === "aktuálně na účtu");
        if (balRow) end = balRow.r;
        const S = yb.start, N = end - S;
        if (N < 1) return;
        const req = [{ insertDimension: { range: { sheetId: sheetId(), dimension: "ROWS", startIndex: S, endIndex: S + N }, inheritFromBefore: false } },
          { copyPaste: { source: rowRange(S + N, end + N), destination: rowRange(S, S + N), pasteType: "PASTE_NORMAL" } }];
        for (let i = 0; i < N; i++) req.push(...copyH(S + i, S + i));
        await G.batchUpdate(this.sid, req);
        const h = P.rows.find((x) => x.r === S);
        const old = vals[S][h.yi];
        await G.batchUpdateValues(this.sid, [{ range: G.rng(PR, A1c(S, h.yi)), values: [[typeof old === "number" ? Number(newYear) : String(old).replace(/\d{4}/, newYear)]] }]);
        continue;
      }
      // --- nový měsíc ---
      if (!mb) return;
      const missing = data.map((d) => d.m).filter((m) => m > mb.key.slice(1)).sort();
      if (!missing.length) return;
      const d = data.find((x) => x.m === missing[0]);
      const inB = P.rows.filter((x) => x.r >= mb.start && x.r < mb.end);
      const head = inB.find((x) => x.kind === "mhead");
      // vzor řádku hledáme v nejnovějším měsíci, a když tam není (třeba očekávané příjmy), ve starších
      const monthRows = P.blocks.filter((x) => x.key.startsWith("m")).sort((a, b) => (a.key < b.key ? 1 : -1))
        .flatMap((bl) => P.rows.filter((x) => x.r >= bl.start && x.r < bl.end));
      const find = (pred) => monthRows.find(pred);
      const T = {
        naklady: find((x) => x.label === "náklady"),
        itemN: find((x) => x.sub === "n" && x.kind === "row" && x.label !== "náklady" && !x.label.startsWith("osobní výdaje") && x.num >= 0),
        osobni: find((x) => x.kind === "row" && x.label.startsWith("osobní výdaje")),
        prijmy: find((x) => x.label === "příjmy"),
        itemP: find((x) => x.sub === "p" && x.kind === "row" && x.label !== "příjmy" && x.num >= 0),
        ocek: find((x) => x.label === "očekávané příjmy"),
        itemE: find((x) => x.sub === "e" && x.kind === "row" && x.label !== "očekávané příjmy" && x.num >= 0),
      };
      if (!T.naklady || !T.prijmy) return; // neznámá stavba bloku: radši nic
      T.itemN ||= T.naklady; T.itemP ||= T.itemN; T.ocek ||= T.prijmy; T.itemE ||= T.itemP; T.osobni ||= T.itemN;
      const blankBefore = (t) => t && !(vals[t.r - 1] || []).some((v) => v !== "" && v != null) && t.r - 1 > head.r;
      let spacing = 0;
      while (head.r - 1 - spacing >= 0 && !(vals[head.r - 1 - spacing] || []).some((v) => v !== "" && v != null)) spacing++;
      spacing = Math.min(spacing, 3);
      const blankSrc = spacing ? head.r - 1 : (inB.find((x) => x.kind === "blank") || {}).r;
      const out = []; // { t: řádek vzoru, label, num, pct, grey }
      const raw = (t) => String(vals[t.r][t.li]);
      const hasEx = /\S\s{2,}\S/.test(raw(T.itemN));
      out.push({ t: head, label: cap(`${MONTHS_CZ[Number(d.m.slice(5)) - 1]} ${d.m.slice(0, 4)}`, raw(head)) });
      out.push({ t: T.naklady, label: raw(T.naklady), num: d.provozni });
      for (const [k, c] of d.cats) {
        const ex = hasEx ? [...c.co].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([n]) => n) : [];
        const extra = ex.length ? `  ${ex.join(", ")}${c.co.size > 3 ? ", …" : ""}` : "";
        out.push({ t: T.itemN, label: k + extra, num: c.sum, pct: d.provozni ? c.sum / d.provozni : null, grey: extra ? k.length : null });
      }
      if (d.osobni) out.push({ t: T.osobni, label: T.osobni === T.itemN ? "Osobní výdaje (mimo firmu)" : raw(T.osobni), num: d.osobni });
      if (blankBefore(T.prijmy) && blankSrc != null) out.push({ blank: true });
      out.push({ t: T.prijmy, label: raw(T.prijmy), num: d.prijmy });
      for (const [k, v] of d.inc) out.push({ t: T.itemP, label: k, num: v });
      if (d.exp.length) {
        if (blankBefore(T.ocek) && blankSrc != null) out.push({ blank: true });
        out.push({ t: T.ocek, label: T.ocek === T.prijmy ? "Očekávané příjmy" : raw(T.ocek), num: d.exp.reduce((a, x) => a + (Number(x.kolik) || 0), 0) });
        const spl = /splatnost/i.test(raw(T.itemE));
        for (const x of d.exp) {
          const [, mm, dd] = String(x.splatnost).split("-");
          out.push({ t: T.itemE, label: spl ? `${x.co}  splatnost ${Number(dd)}. ${Number(mm)}.` : String(x.co), num: Number(x.kolik) || 0, grey: spl ? String(x.co).length : null });
        }
      }
      for (let i = 0; i < spacing; i++) out.push({ blank: true });
      const S = head.r, N = out.length;
      const shift = (r) => (r >= S ? r + N : r);
      const req = [{ insertDimension: { range: { sheetId: sheetId(), dimension: "ROWS", startIndex: S, endIndex: S + N }, inheritFromBefore: false } }];
      out.forEach((o, i) => {
        const src = o.blank ? blankSrc : o.t.r;
        if (src == null) return;
        req.push({ copyPaste: { source: rowRange(shift(src), shift(src) + 1), destination: rowRange(S + i, S + i + 1), pasteType: "PASTE_FORMAT" } });
        req.push(...copyH(src, S + i));
      });
      await G.batchUpdate(this.sid, req);
      const writes = [], runs = [];
      out.forEach((o, i) => {
        if (o.blank) return;
        writes.push({ range: G.rng(PR, A1c(S + i, o.t.li)), values: [[o.label]] });
        if (o.num != null && o.t.num >= 0) writes.push({ range: G.rng(PR, A1c(S + i, o.t.num)), values: [[Math.round(o.num * 100) / 100]] });
        if (o.pct != null && o.t.pct >= 0) writes.push({ range: G.rng(PR, A1c(S + i, o.t.pct)), values: [[Math.round(o.pct * 10000) / 10000]] });
        if (o.grey != null) runs.push({ updateCells: { range: { sheetId: sheetId(), startRowIndex: S + i, endRowIndex: S + i + 1, startColumnIndex: o.t.li, endColumnIndex: o.t.li + 1 }, fields: "textFormatRuns", rows: [{ values: [{ textFormatRuns: [
          { startIndex: 0, format: {} }, { startIndex: o.grey, format: { foregroundColor: { red: 0.5, green: 0.525, blue: 0.545 }, bold: false } },
        ] }] }] } });
      });
      await G.batchUpdateValues(this.sid, writes);
      if (runs.length) await G.batchUpdate(this.sid, runs);
    }
  }

  /** Čísla pro Přehled: roky (celý rok) a měsíce od prosince 2026 do dneška. */
  async prehledData() {
    const FROM = "2026-12";
    const sum = (list) => list.reduce((a, x) => a + (Number(x.kolik) || 0), 0);
    const now = today().slice(0, 7);
    const exp = this.db.ocekavane.filter((x) => !x.prislo).sort((a, b) => (a.splatnost < b.splatnost ? -1 : 1));
    const cand = [...new Set([
      ...this.monthSheets().map((m) => m.month),
      ...this.db.prijmy.map((p) => p.month),
    ])].filter((m) => m >= FROM && m <= now).sort().reverse();
    const data = [];
    for (const m of cand) {
      const all = this.sheets.has(this.monthTitle(m)) ? await this.doklady(m) : [];
      const firm = all.filter((d) => !d.mimo);
      const cats = new Map();
      for (const d of firm) {
        const k = d.kategorie || "bez kategorie";
        const c = cats.get(k) || { sum: 0, co: new Map() };
        c.sum += Number(d.kolik) || 0;
        const name = String(d.co || "").trim();
        if (name) c.co.set(name, (c.co.get(name) || 0) + (Number(d.kolik) || 0));
        cats.set(k, c);
      }
      const prijmy = this.db.prijmy.filter((p) => p.month === m);
      const inc = new Map();
      for (const p of prijmy) { const k = p.akce || "ostatní"; inc.set(k, (inc.get(k) || 0) + (Number(p.kolik) || 0)); }
      const d = {
        m, provozni: sum(firm), osobni: sum(all.filter((x) => x.mimo)), prijmy: sum(prijmy),
        cats: [...cats].filter(([, c]) => Math.abs(c.sum) > 0.004).sort((x, y) => y[1].sum - x[1].sum),
        inc: [...inc].filter(([, v]) => Math.abs(v) > 0.004).sort((x, y) => y[1] - x[1]),
        exp: [],
      };
      if (all.length || prijmy.length || m === now) data.push(d);
    }
    if (exp.length) {
      if (!data.length || data[0].m !== now) data.unshift({ m: now, provozni: 0, osobni: 0, prijmy: 0, cats: [], inc: [], exp: [] });
      data[0].exp = exp;
    }
    const allDocs = await this.allMonthDoklady();
    const mi = await this.masterIncome().catch(() => ({ items: [] }));
    const years = [...new Set([...data.map((d) => d.m.slice(0, 4)), ...allDocs.map((d) => String(d.month || "").slice(0, 4))])]
      .filter((y) => y && y <= now.slice(0, 4)).sort().reverse()
      .map((y) => {
        const docs = allDocs.filter((d) => String(d.month || "").startsWith(y));
        const provozni = sum(docs.filter((d) => !d.mimo)), osobni = sum(docs.filter((d) => d.mimo));
        const prijmy = sum(this.db.prijmy.filter((p) => String(p.month).startsWith(y))) + (y === "2026" ? sum(mi.items || []) : 0);
        return { y, provozni, osobni, prijmy, exp: sum(data.filter((d) => d.m.startsWith(y)).flatMap((d) => d.exp)) };
      });
    return { data, years };
  }

  /**
   * Do Michalova Přehledu jen čísla: řádky najde podle popisu v rámci bloku (rok „2026“, měsíc „Prosinec 2026“),
   * číslo zapíše do první číselné buňky vpravo od popisu (podíl do buňky hned za ní, když tam je).
   * Vzorce, formáty, řádky ani popisy nemění. Řádky, které v listu nejsou (nový měsíc, nová kategorie), nepřidává.
   */
  async fillPrehled() {
    const PR = this.N("Přehled");
    const { data, years } = await this.prehledData();
    try { await this.extendPrehled(data, years); } catch (e) { this.warnings.push(`nový měsíc do Přehledu se nepodařilo přidat: ${e.message}`); }
    const vals = await G.getValues(this.sid, G.rng(PR, "A1:Z400"));
    const formulas = await G.getFormulas(this.sid, G.rng(PR, "A1:Z400"));
    const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
    // co kam patří: blok → podsekce → popis → [částka, podíl]
    const want = new Map();
    const put = (block, sub, label, v, pct = null) => want.set(`${block}|${sub}|${normLabel(label)}`, [v, pct]);
    for (const y of years) {
      const b = `y${y.y}`;
      put(b, "", "provozní výdaje", y.provozni); put(b, "", "osobní výdaje", y.osobni); put(b, "", "příjmy", y.prijmy);
      put(b, "", "očekávané příjmy", y.exp); put(b, "", "čistý zůstatek", y.prijmy - y.provozni - y.osobni); put(b, "", "provozní zisk", y.prijmy - y.provozni);
    }
    for (const d of data) {
      const b = `m${d.m}`;
      put(b, "n", "náklady", d.provozni);
      for (const [k, c] of d.cats) put(b, "n", k, c.sum, d.provozni ? c.sum / d.provozni : null);
      put(b, "n", "osobní výdaje (mimo firmu)", d.osobni); put(b, "n", "osobní výdaje", d.osobni);
      put(b, "p", "příjmy", d.prijmy);
      for (const [k, v] of d.inc) put(b, "p", k, v);
      put(b, "e", "očekávané příjmy", d.exp.reduce((a, x) => a + (Number(x.kolik) || 0), 0));
      for (const x of d.exp) put(b, "e", x.co, Number(x.kolik) || 0);
    }
    const bal = await this.balance();
    const isNum = (v) => typeof v === "number" && Number.isFinite(v);
    const isFormula = (r, c) => String(formulas[r]?.[c] ?? "").startsWith("=");
    const A1 = (r, c) => `${String.fromCharCode(65 + c)}${r + 1}`;
    const writes = [], numFmt = [];
    let block = "", sub = "";
    vals.forEach((row, r) => {
      row = row || [];
      const li = row.findIndex((v) => typeof v === "string" && v.trim() && !(r === 0 && v === "přehled nákladů a příjmů"));
      const yi = row.findIndex((v) => /^\d{4}$/.test(String(v).trim()));
      // nadpis roku: jen rok a vedle žádné číslo
      if (yi >= 0 && (li < 0 || li > yi) && !row.slice(yi + 1).some(isNum)) { block = `y${String(row[yi]).trim()}`; sub = ""; return; }
      if (li < 0) return;
      const raw = String(row[li]).trim();
      const label = normLabel(raw);
      const mh = /^(\S+)\s+(\d{4})$/.exec(label);
      if (mh && MONTHS.includes(mh[1])) { block = `m${mh[2]}-${String(MONTHS.indexOf(mh[1]) + 1).padStart(2, "0")}`; sub = "n"; return; }
      if (label === "aktuálně na účtu") {
        if (!bal) return;
        let c = row.findIndex((v, j) => j > li && /^\[\s*doplnit\s*\]$/i.test(String(v).trim()));
        const first = c >= 0;
        if (c < 0) c = row.findIndex((v, j) => j > li && isNum(v));
        if (c < 0) c = li + 1;
        if (isFormula(r, c)) return;
        if (!first && isNum(row[c]) && Math.abs(row[c] - bal.kolik) < 0.005) return;
        writes.push({ range: G.rng(PR, A1(r, c)), values: [[bal.kolik]] });
        // poprvé tam byl text „[doplnit]“ → buňka dostane formát Kč (jinak by ukazovala holé číslo)
        if (first) numFmt.push({ r, c });
        return;
      }
      if (block.startsWith("m")) {
        if (label === "příjmy") sub = "p";
        else if (label === "očekávané příjmy") sub = "e";
      }
      const key = normLabel(raw.split(/\s{2,}/)[0]);
      const w = want.get(`${block}|${block.startsWith("m") ? sub : ""}|${key}`) || want.get(`${block}|${block.startsWith("m") ? sub : ""}|${label}`);
      if (!w) return;
      const c = row.findIndex((v, j) => j > li && isNum(v));
      if (c < 0 || isFormula(r, c)) return;
      const v = Math.round(w[0] * 100) / 100;
      if (Math.abs(row[c] - v) >= 0.005) writes.push({ range: G.rng(PR, A1(r, c)), values: [[v]] });
      if (w[1] != null && isNum(row[c + 1]) && Math.abs(row[c + 1]) <= 1 && !isFormula(r, c + 1) && Math.abs(row[c + 1] - w[1]) >= 0.0005) {
        writes.push({ range: G.rng(PR, A1(r, c + 1)), values: [[Math.round(w[1] * 10000) / 10000]] });
      }
    });
    if (writes.length) await G.batchUpdateValues(this.sid, writes);
    if (numFmt.length) {
      const sheetId = this.sheets.get(PR).sheetId;
      await G.batchUpdate(this.sid, numFmt.map(({ r, c }) => ({ repeatCell: {
        range: { sheetId, startRowIndex: r, endRowIndex: r + 1, startColumnIndex: c, endColumnIndex: c + 1 },
        cell: { userEnteredFormat: { numberFormat: KC } }, fields: "userEnteredFormat.numberFormat",
      } })));
    }
  }

  async generatePrehled() {
    const FROM = "2026-12";
    const MONTHS_CZ = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];
    const GEN = ["ledna", "února", "března", "dubna", "května", "června", "července", "srpna", "září", "října", "listopadu", "prosince"];
    const title = (m) => `${MONTHS_CZ[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
    const sum = (list) => list.reduce((a, x) => a + (Number(x.kolik) || 0), 0);
    const now = today().slice(0, 7);
    const exp = this.db.ocekavane.filter((x) => !x.prislo).sort((a, b) => (a.splatnost < b.splatnost ? -1 : 1));

    // data po měsících: jen měsíce od prosince 2026 do dneška, které něco mají (žádné budoucí měsíce)
    const cand = [...new Set([
      ...this.monthSheets().map((m) => m.month),
      ...this.db.prijmy.map((p) => p.month),
    ])].filter((m) => m >= FROM && m <= now).sort().reverse();
    const data = [];
    for (const m of cand) {
      const all = this.sheets.has(this.monthTitle(m)) ? await this.doklady(m) : [];
      const firm = all.filter((d) => !d.mimo);
      const cats = new Map();
      for (const d of firm) {
        const k = d.kategorie || "bez kategorie";
        const c = cats.get(k) || { sum: 0, co: new Map() };
        c.sum += Number(d.kolik) || 0;
        const name = String(d.co || "").trim();
        if (name) c.co.set(name, (c.co.get(name) || 0) + (Number(d.kolik) || 0));
        cats.set(k, c);
      }
      const prijmy = this.db.prijmy.filter((p) => p.month === m);
      const inc = new Map();
      for (const p of prijmy) { const k = p.akce || "ostatní"; inc.set(k, (inc.get(k) || 0) + (Number(p.kolik) || 0)); }
      const d = {
        m, provozni: sum(firm), osobni: sum(all.filter((x) => x.mimo)), prijmy: sum(prijmy),
        cats: [...cats].filter(([, c]) => Math.abs(c.sum) > 0.004).sort((x, y) => y[1].sum - x[1].sum),
        inc: [...inc].filter(([, v]) => Math.abs(v) > 0.004).sort((x, y) => y[1] - x[1]),
        exp: [],
      };
      if (all.length || prijmy.length || m === now) data.push(d);
    }
    // očekávané příjmy patří k aktuálnímu (nejnovějšímu) měsíci, i když mají splatnost později
    if (exp.length) {
      if (!data.length || data[0].m !== now) data.unshift({ m: now, provozni: 0, osobni: 0, prijmy: 0, cats: [], inc: [], exp: [] });
      data[0].exp = exp;
    }
    if (!data.length) return;
    const PR = this.N("Přehled");
    if (!this.sheets.has(PR)) {
      const res = await G.batchUpdate(this.sid, [{ addSheet: { properties: { title: PR, index: this.sheets.size } } }]);
      this.sheets.set(PR, res.replies[0].addSheet.properties);
    }
    const sheetId = this.sheets.get(PR).sheetId;

    // řádky: sloupec A je jen okraj, B popis, C částka, D podíl
    const rows = [], style = [], runs = [];
    const push = (kind, b = "", c = "", d = "", grey = null) => {
      if (grey != null) runs.push({ r: rows.length, from: grey });
      style.push(kind); rows.push(["", b, c, d]);
    };
    push("title", "Přehled nákladů a příjmů");
    // neviditelná značka v A1: podle ní list poznají i starší verze appky (jinak by zakládaly „Přehled (appka)“)
    rows[0][0] = "přehled nákladů a příjmů";
    push("note", "aktualizuje appka gg doklady, ručně neupravovat");
    push("space");
    // shrnutí roku za celý rok (všechny měsíční listy, jako appka), příjmy do listopadu 2026 z Master sheetu
    const allDocs = await this.allMonthDoklady();
    const mi = await this.masterIncome().catch(() => ({ items: [] }));
    const years = [...new Set([...data.map((d) => d.m.slice(0, 4)), ...allDocs.map((d) => String(d.month || "").slice(0, 4))])]
      .filter((y) => y && y <= now.slice(0, 4)).sort().reverse();
    for (const y of years) {
      const docs = allDocs.filter((d) => String(d.month || "").startsWith(y));
      const provozni = sum(docs.filter((d) => !d.mimo)), osobni = sum(docs.filter((d) => d.mimo));
      const prijmy = sum(this.db.prijmy.filter((p) => String(p.month).startsWith(y))) + (y === "2026" ? sum(mi.items || []) : 0);
      const expY = sum(data.filter((d) => d.m.startsWith(y)).flatMap((d) => d.exp));
      push("yhead", y);
      push("yout", "Provozní výdaje", provozni);
      if (osobni) push("yminor", "Osobní výdaje", osobni);
      push("yin", "Příjmy", prijmy);
      if (expY) push("yexp", "Očekávané příjmy", expY);
      push("yres1", "Čistý zůstatek", prijmy - provozni - osobni);
      push("yres", "Provozní zisk", prijmy - provozni);
      push("space"); push("space");
    }
    for (const d of data) {
      push("head", title(d.m));
      push("out", "Náklady", d.provozni);
      for (const [k, c] of d.cats) {
        const ex = [...c.co].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([n]) => n);
        const extra = ex.length ? `  ${ex.join(", ")}${c.co.size > 3 ? ", …" : ""}` : "";
        push("item", `${k}${extra}`, c.sum, d.provozni ? c.sum / d.provozni : "", extra ? k.length : null);
      }
      if (d.osobni) push("minor", "Osobní výdaje (mimo firmu)", d.osobni);
      push("gap");
      push("in", "Příjmy", d.prijmy);
      for (const [k, v] of d.inc) push("item", k, v);
      if (d.exp.length) {
        push("gap");
        push("exp", "Očekávané příjmy", sum(d.exp));
        for (const x of d.exp) {
          const [, mm, dd] = String(x.splatnost).split("-");
          push("expItem", `${x.co}  splatnost ${Number(dd)}. ${Number(mm)}.`, Number(x.kolik) || 0, "", String(x.co).length);
        }
      }
      push("space"); push("space");
    }

    const C = (hex) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });
    const INK = C("#202124"), MUTED = C("#80868b"), LINE = C("#e8eaed"), RULE = C("#5f6368");
    const OUT = C("#a50e0e"), IN = C("#137333"), WHITE = C("#ffffff"), SOFT = C("#fff2cc"), LINE2 = C("#dadce0");
    const FONT = "Inter";
    // vzhled řádku: label = sloupec B, num = C, line = linka pod řádkem
    const look = {
      title: { bold: true, size: 12 }, note: { fg: MUTED, size: 9 },
      head: { bold: true, line: RULE },
      out: { bold: true, num: OUT }, in: { bold: true, num: IN },
      minor: { fg: MUTED, num: MUTED }, exp: { italic: true, fg: MUTED, num: MUTED, bold: true },
      res1: { bold: true, top: LINE }, res: { bold: true },
      item: { indent: 1, line: LINE, pct: true },
      // shrnutí roku: stejné styly, jen jemně šedé pozadí, ať se odliší od měsíců
      yhead: { bold: true, line: RULE, bg: SOFT }, yout: { bold: true, num: OUT, bg: SOFT }, yin: { bold: true, num: IN, bg: SOFT },
      yminor: { fg: MUTED, num: MUTED, bg: SOFT }, yexp: { italic: true, fg: MUTED, num: MUTED, bold: true, bg: SOFT },
      yres1: { top: LINE2, bg: SOFT }, yres: { bg: SOFT }, expItem: { indent: 1, italic: true, fg: MUTED, num: MUTED, line: LINE },
    };
    const R = (r0, r1, c0 = 0, c1 = 4) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
    const tf = (o) => ({ fontFamily: FONT, fontSize: o.size || 10, bold: !!o.bold, italic: !!o.italic, foregroundColor: o.fg || INK });
    const fmt = [
      { repeatCell: { range: R(0, rows.length + 50, 0, 4), cell: { userEnteredFormat: { backgroundColor: WHITE, verticalAlignment: "MIDDLE", textFormat: tf({}), padding: { left: 4, right: 8, top: 2, bottom: 2 } } }, fields: "userEnteredFormat.backgroundColor,userEnteredFormat.verticalAlignment,userEnteredFormat.textFormat,userEnteredFormat.padding" } },
    ];
    style.forEach((k, r) => {
      const l = look[k];
      if (!l) return;
      if (l.bg) fmt.push({ repeatCell: { range: R(r, r + 1, 1, 4), cell: { userEnteredFormat: { backgroundColor: l.bg } }, fields: "userEnteredFormat.backgroundColor" } });
      fmt.push({ repeatCell: { range: R(r, r + 1, 1, 2), cell: { userEnteredFormat: { textFormat: tf(l), padding: { left: 4 + 16 * (l.indent || 0), right: 8, top: 2, bottom: 2 } } }, fields: "userEnteredFormat.textFormat,userEnteredFormat.padding" } });
      if (rows[r][2] !== "") fmt.push({ repeatCell: { range: R(r, r + 1, 2, 3), cell: { userEnteredFormat: { numberFormat: KC, horizontalAlignment: "RIGHT", textFormat: tf({ ...l, fg: l.num || l.fg || INK }) } }, fields: "userEnteredFormat.numberFormat,userEnteredFormat.horizontalAlignment,userEnteredFormat.textFormat" } });
      if (l.pct && rows[r][3] !== "") fmt.push({ repeatCell: { range: R(r, r + 1, 3, 4), cell: { userEnteredFormat: { numberFormat: { type: "PERCENT", pattern: "0 %" }, horizontalAlignment: "RIGHT", textFormat: tf({ fg: MUTED, size: 9 }) } }, fields: "userEnteredFormat.numberFormat,userEnteredFormat.horizontalAlignment,userEnteredFormat.textFormat" } });
      if (l.line) fmt.push({ updateBorders: { range: R(r, r + 1, 1, 4), bottom: { style: "SOLID", color: l.line } } });
      if (l.top) fmt.push({ updateBorders: { range: R(r, r + 1, 1, 4), top: { style: "SOLID", color: l.top } } });
    });
    fmt.push({ repeatCell: { range: R(0, 1, 0, 1), cell: { userEnteredFormat: { wrapStrategy: "CLIP", textFormat: { foregroundColor: WHITE, fontSize: 6 } } }, fields: "userEnteredFormat.wrapStrategy,userEnteredFormat.textFormat" } });
    // příklady u kategorie a splatnost šedě (jen část textu v buňce)
    for (const { r, from } of runs) {
      fmt.push({ updateCells: { range: R(r, r + 1, 1, 2), fields: "textFormatRuns", rows: [{ values: [{ textFormatRuns: [
        { startIndex: 0, format: {} }, { startIndex: from, format: { foregroundColor: MUTED, bold: false, italic: style[r] === "expItem" } },
      ] }] }] } });
    }
    // výšky řádků: běžné 26 px, mezery mezi bloky menší
    const heights = [];
    style.forEach((k, r) => {
      const px = k === "title" ? 44 : k === "space" ? 14 : k === "gap" ? 8 : k === "head" || k === "yhead" ? 32 : 26;
      heights.push({ updateDimensionProperties: { range: { sheetId, dimension: "ROWS", startIndex: r, endIndex: r + 1 }, properties: { pixelSize: px }, fields: "pixelSize" } });
    });
    // nejdřív list vyčistit (je celý appky), pak zapsat a naformátovat
    await G.batchUpdate(this.sid, [
      { updateCells: { range: R(0, 1000, 0, 26), fields: "userEnteredValue,userEnteredFormat" } },
      { updateBorders: { range: R(0, 1000, 0, 26), top: { style: "NONE" }, bottom: { style: "NONE" }, left: { style: "NONE" }, right: { style: "NONE" }, innerHorizontal: { style: "NONE" }, innerVertical: { style: "NONE" } } },
    ]);
    await G.updateValues(this.sid, G.rng(PR, "A1"), rows);
    await G.batchUpdate(this.sid, [
      ...fmt, ...heights,
      { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: 1 }, properties: { pixelSize: 24 }, fields: "pixelSize" } },
      { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: 1, endIndex: 2 }, properties: { pixelSize: 440 }, fields: "pixelSize" } },
      { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: 2, endIndex: 3 }, properties: { pixelSize: 130 }, fields: "pixelSize" } },
      { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: 3, endIndex: 4 }, properties: { pixelSize: 56 }, fields: "pixelSize" } },
      { updateSheetProperties: { properties: { sheetId, gridProperties: { hideGridlines: true, frozenRowCount: 0 } }, fields: "gridProperties.hideGridlines,gridProperties.frozenRowCount" } },
    ]);
  }
}

/** A1 adresa buňky (řádek, sloupec od 0). */
const A1c = (r, c) => `${c >= 26 ? String.fromCharCode(64 + Math.floor(c / 26)) : ""}${String.fromCharCode(65 + (c % 26))}${r + 1}`;
const PREHLED_MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];

/**
 * Stavba Michalova Přehledu: řádky (nadpis roku / měsíce, řádek s popisem, prázdný) a bloky
 * (rok „2026“, měsíc „Prosinec 2026“ až po další nadpis). U řádku: sloupec popisu, první číslo vpravo, podíl.
 */
function parsePrehled(vals) {
  const rows = [], blocks = [];
  let block = "", sub = "", last = -1;
  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  vals.forEach((row, r) => {
    row = row || [];
    if (row.some((v) => v !== "" && v != null)) last = r;
    const li = row.findIndex((v) => typeof v === "string" && v.trim() && !(r === 0 && v === "přehled nákladů a příjmů"));
    const yi = row.findIndex((v) => /^\d{4}$/.test(String(v).trim()));
    const open = (key) => { if (blocks.length && blocks[blocks.length - 1].end == null) blocks[blocks.length - 1].end = r; blocks.push({ key, start: r, end: null }); };
    if (yi >= 0 && (li < 0 || li > yi) && !row.slice(yi + 1).some(isNum)) {
      block = `y${String(row[yi]).trim()}`; sub = ""; open(block); rows.push({ r, kind: "yhead", block, yi }); return;
    }
    if (li < 0) { rows.push({ r, kind: "blank", block, sub }); return; }
    const label = normLabel(row[li]);
    const mh = /^(\S+)\s+(\d{4})$/.exec(label);
    if (mh && PREHLED_MONTHS.includes(mh[1])) {
      block = `m${mh[2]}-${String(PREHLED_MONTHS.indexOf(mh[1]) + 1).padStart(2, "0")}`; sub = "n"; open(block);
      rows.push({ r, kind: "mhead", block, li, label }); return;
    }
    if (block.startsWith("m")) { if (label === "příjmy") sub = "p"; else if (label === "očekávané příjmy") sub = "e"; }
    const num = row.findIndex((v, j) => j > li && isNum(v));
    const pct = num >= 0 && isNum(row[num + 1]) && Math.abs(row[num + 1]) <= 1 ? num + 1 : -1;
    rows.push({ r, kind: "row", block, sub, li, label, num, pct });
  });
  if (blocks.length && blocks[blocks.length - 1].end == null) blocks[blocks.length - 1].end = last + 1;
  return { rows, blocks };
}

function stripThumbs(d) {
  return { ...d, files: (d.files || []).map(({ thumb, ...f }) => f) };
}

export { cellDate };
