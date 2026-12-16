// Úložiště dat. Teď jen zkušební režim (vše v prohlížeči, vymyšlená data).
// V kroku 4 přibude GoogleStore se stejným rozhraním: doklady půjdou
// rovnou na Google Disk a do tabulky, nikam jinam.

import { DEFAULT_AKCE, DEFAULT_CATEGORIES } from "./defaults.js";
import { demoData } from "./demo-data.js";
import { accountBalance, docBase, learn, monthOf, nextNumber, numberByDate, rebaseFileName } from "./logic.js";

const KEY = "gg-doklady-demo-v3";

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* poškozená data -> začneme znovu */
  }
  const fresh = { ...demoData(), categories: DEFAULT_CATEGORIES, akce: DEFAULT_AKCE };
  localStorage.setItem(KEY, JSON.stringify(fresh));
  return fresh;
}

export class DemoStore {
  constructor() {
    this.mode = "demo";
    this.db = load();
  }

  save() {
    localStorage.setItem(KEY, JSON.stringify(this.db));
  }

  reset() {
    localStorage.removeItem(KEY);
    this.db = load();
  }

  async allDoklady() {
    return [...this.db.doklady];
  }

  async masterMonths() {
    return null;
  }

  async masterIncome() {
    return { sheet: null, items: [] };
  }

  async allMonthDoklady() {
    return [...this.db.doklady];
  }

  async doklady(month) {
    return this.db.doklady.filter((d) => d.month === month).sort((a, b) => b.num - a.num);
  }

  async doklad(id) {
    return this.db.doklady.find((d) => d.id === id) || null;
  }

  async prijmy(month) {
    return this.db.prijmy.filter((p) => p.month === month).sort((a, b) => (a.kdy < b.kdy ? 1 : -1));
  }

  async allPrijmy() {
    return [...this.db.prijmy];
  }

  async nextNumber(month) {
    return nextNumber(this.db.doklady.filter((d) => d.month === month));
  }

  async numberForDate(month, kdy) {
    return numberByDate(this.db.doklady.filter((d) => d.month === month).map((d) => ({ num: d.num, kdy: d.kdy, own: true })), kdy).num;
  }

  /** Čísla dokladů v měsíci podle data zaplacení (stejná sada čísel, soubory se přejmenují). */
  resequence(month) {
    const own = this.db.doklady.filter((d) => d.month === month && d.num != null);
    const nums = own.map((d) => Number(d.num)).sort((a, b) => a - b);
    const sorted = [...own].sort((a, b) => (a.kdy < b.kdy ? -1 : a.kdy > b.kdy ? 1 : a.num - b.num));
    sorted.forEach((d, i) => {
      d.num = nums[i];
      // název souboru podle čísla (a od prosince 2026 podle data: RR-MM-DD_NN)
      d.files = (d.files || []).map((f) => ({ ...f, name: rebaseFileName(String(f.name), docBase(month, d.num, d.kdy)) }));
    });
  }

  /** Uloží nový doklad. files: [{ name, mime, size, thumb }] (jen popis, obsah souboru zkušební režim neukládá). */
  async addDoklad(d) {
    const { blobs, ...data } = d; // obsah souborů zkušební režim neukládá
    const month = monthOf(data.kdy);
    const rec = { ...data, id: `local-${Date.now()}`, month };
    this.db.doklady.push(rec);
    this.resequence(month);
    this.save();
    return rec;
  }

  /** Další soubor k existujícímu dokladu (např. finální faktura). */
  async addFile(id, file) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("doklad nenalezen");
    const { blob, ...meta } = file;
    d.files = [...(d.files || []), meta];
    this.save();
    return d;
  }

  async deleteDoklad(id) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("doklad nenalezen");
    this.db.doklady = this.db.doklady.filter((x) => x.id !== id);
    for (const x of this.db.doklady.filter((x) => x.month === d.month && Number(x.num) > Number(d.num))) {
      const from = `${d.month}_${String(x.num).padStart(2, "0")}`;
      x.num = Number(x.num) - 1;
      const to = `${d.month}_${String(x.num).padStart(2, "0")}`;
      x.files = (x.files || []).map((f) => ({ ...f, name: String(f.name).replace(from, to) }));
    }
    this.resequence(d.month);
    this.save();
  }

  async updateDoklad(id, patch) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("doklad nenalezen");
    if (patch.kdy && monthOf(patch.kdy) !== d.month) throw new Error("datum musí zůstat ve stejném měsíci");
    Object.assign(d, patch);
    this.resequence(d.month);
    this.save();
    return d;
  }

  async removeFile(id, fileId) {
    const d = this.db.doklady.find((x) => x.id === id);
    d.files = (d.files || []).filter((f, i) => (f.id ?? String(i)) !== fileId);
    this.save();
    return d;
  }

  // ---- faktury k zaplacení

  async faktury() {
    return (this.db.faktury || []).filter((x) => !x.zaplaceno).sort((a, b) => (a.splatnost < b.splatnost ? -1 : 1));
  }

  async faktura(id) {
    return (this.db.faktury || []).find((x) => x.id === id) || null;
  }

  async addFaktura(x) {
    const { blobs, ...rec } = x;
    const full = { ...rec, id: `local-f-${Date.now()}` };
    (this.db.faktury ||= []).push(full);
    this.save();
    return full;
  }

  async payFaktura(id, pay) {
    const fa = (this.db.faktury || []).find((x) => x.id === id);
    if (!fa || fa.zaplaceno) throw new Error("faktura nenalezena");
    const month = monthOf(pay.kdy);
    const inMonth = this.db.doklady.filter((d) => d.month === month);
    const plan = numberByDate(inMonth.map((d) => ({ num: d.num, kdy: d.kdy, own: true })), pay.kdy);
    const moved = [];
    for (const n of plan.shift) {
      const d = inMonth.find((x) => Number(x.num) === n);
      const from = `${month}_${String(n).padStart(2, "0")}`, to = `${month}_${String(n + 1).padStart(2, "0")}`;
      d.num = n + 1;
      d.files = (d.files || []).map((f) => ({ ...f, name: String(f.name).replace(from, to) }));
      moved.push([n, n + 1]);
    }
    const files = (fa.files || []).map((f, i) => ({ ...f, name: `${month}_${String(plan.num).padStart(2, "0")}${i ? `_soubor ${i + 1}` : ""}.${/\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1] || "pdf"}` }));
    const { id: _x, splatnost, ...base } = fa;
    const rec = { ...base, num: plan.num, kdy: pay.kdy, kolik: pay.kolik ?? fa.kolik, uhrada: pay.uhrada, platil: pay.uhrada === "pokladna" ? pay.platil : null, files, month, id: `local-${Date.now()}`, faktura: { id, splatnost } };
    this.db.doklady.push(rec);
    this.resequence(month);
    Object.assign(fa, { zaplaceno: pay.kdy, doklad: rec.id, num: rec.num, month });
    this.save();
    return { doklad: rec, moved };
  }

  async deleteFaktura(id) {
    this.db.faktury = (this.db.faktury || []).filter((x) => x.id !== id);
    this.save();
  }

  // ---- očekávané příjmy (vydané faktury)

  async ocekavane() {
    return (this.db.ocekavane || []).filter((x) => !x.prislo).sort((a, b) => (a.splatnost < b.splatnost ? -1 : 1));
  }

  async ocekavany(id) {
    return (this.db.ocekavane || []).find((x) => x.id === id) || null;
  }

  async addOcekavany(x) {
    const { blobs, ...rec } = x;
    const full = { ...rec, id: `local-o-${Date.now()}` };
    (this.db.ocekavane ||= []).push(full);
    this.save();
    return full;
  }

  async confirmOcekavany(id, pay) {
    const x = (this.db.ocekavane || []).find((o) => o.id === id);
    if (!x || x.prislo) throw new Error("očekávaný příjem nenalezen");
    const rec = await this.addPrijem({ co: x.co, kolik: pay.kolik ?? x.kolik, kdy: pay.kdy, akce: x.akce || null, pozn: x.pozn || "", vs: x.vs || null, files: x.files || [], ocekavany: id });
    Object.assign(x, { prislo: pay.kdy, prijem: rec.id });
    this.save();
    return rec;
  }

  async deleteOcekavany(id) {
    this.db.ocekavane = (this.db.ocekavane || []).filter((x) => x.id !== id);
    this.save();
  }

  async addPrijem(p0) {
    const { blobs, ...p } = p0;
    const month = monthOf(p.kdy);
    const num = nextNumber(this.db.prijmy.filter((x) => x.month === month));
    const rec = { ...p, id: `local-p-${Date.now()}`, month, num };
    this.db.prijmy.push(rec);
    this.save();
    return rec;
  }

  async balance() {
    return accountBalance(this.db.zustatek, this.db.doklady, this.db.prijmy, this.db.vyrovnani || []);
  }

  async setBalance(kolik) {
    this.db.zustatek = { kolik: Number(kolik), at: Date.now() };
    this.save();
  }

  async categories() {
    return this.db.categories;
  }

  async akce() {
    return this.db.akce;
  }

  async learnCategory(text, value) {
    this.db.categories = learn(this.db.categories, text, value);
    this.save();
  }

  async learnAkce(text, value) {
    this.db.akce = learn(this.db.akce, text, value);
    this.save();
  }

  /** Přidá akci, když ještě není. Vrací přesný název (existující nebo nový). */
  async addAkce(name) {
    return this._addTo(this.db.akce, name, true);
  }

  /** Přidá kategorii, když ještě není. Vrací přesný název. */
  async addCategory(name) {
    return this._addTo(this.db.categories, name, false);
  }

  _addTo(list, name, nameAsKeyword) {
    const n = String(name || "").replace(/\s+/g, " ").trim();
    if (!n) return null;
    const found = list.find((a) => a.name.toLowerCase() === n.toLowerCase());
    if (found) return found.name;
    list.push({ name: n, keywords: nameAsKeyword ? [n.toLowerCase()] : [], learned: [] });
    this.save();
    return n;
  }

  // ---- opravy (jen vlastní záznamy appky, vždy po potvrzení uživatelem)

  /** Oprava data platby podle výpisu. Číslo dokladu ani soubor se nemění. */
  async fixDate(id, kdy) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("doklad nenalezen");
    d.kdyPuvodne = d.kdyPuvodne || d.kdy;
    d.kdy = kdy;
    this.resequence(d.month);
    this.save();
    return d;
  }

  // ---- výpis z banky

  async statement(month) {
    return (this.db.vypisy || {})[month] || null;
  }

  async saveStatement(month, st) {
    this.db.vypisy = { ...(this.db.vypisy || {}), [month]: { ...st, importedAt: new Date().toISOString() } };
    this.save();
  }

  async resolutions() {
    return this.db.vyreseno || {};
  }

  async resolve(txId, value) {
    this.db.vyreseno = { ...(this.db.vyreseno || {}) };
    if (value) this.db.vyreseno[txId] = value;
    else delete this.db.vyreseno[txId];
    this.save();
  }

  // ---- zápůjčky od společníků

  async vyrovnani() {
    return [...(this.db.vyrovnani || [])].sort((a, b) => (a.kdy < b.kdy ? 1 : -1));
  }

  async saveVyrovnani(v) {
    const list = (this.db.vyrovnani ||= []);
    const item = { ...v, id: v.id || `v-${Date.now()}` };
    const i = list.findIndex((x) => x.id === item.id);
    if (i >= 0) list[i] = item; else list.push(item);
    this.save();
    return item;
  }

  async deleteVyrovnani(id) {
    this.db.vyrovnani = (this.db.vyrovnani || []).filter((x) => x.id !== id);
    this.save();
  }

  async zapujcky() {
    return [...(this.db.zapujcky || [])].sort((a, b) => (a.kdy < b.kdy ? 1 : -1));
  }

  async addZapujcka(z) {
    const month = monthOf(z.kdy);
    const list = (this.db.zapujcky ||= []);
    const num = list.filter((x) => monthOf(x.kdy) === month).length + 1;
    const rec = { ...z, id: `local-z-${Date.now()}`, month, num, splatky: [] };
    list.push(rec);
    this.save();
    return rec;
  }

  async addSplatka(id, s) {
    const z = (this.db.zapujcky || []).find((x) => x.id === id);
    if (!z) throw new Error("zápůjčka nenalezena");
    z.splatky.push({ ...s, id: `s-${Date.now()}` });
    this.save();
    return z;
  }

  async addZapujckaFile(id, file) {
    const z = (this.db.zapujcky || []).find((x) => x.id === id);
    const { blob, ...meta } = file;
    z.files = [...(z.files || []), meta];
    this.save();
    return z;
  }

  // ---- vyrovnání a uzávěrka

  async proplaceno() {
    return this.db.proplaceno || [];
  }

  async markProplaceno(month, who, kolik) {
    (this.db.proplaceno ||= []).push({ month, who, kolik, kdy: new Date().toISOString().slice(0, 10) });
    this.save();
  }

  async unmarkProplaceno(month, who) {
    this.db.proplaceno = (this.db.proplaceno || []).filter((p) => !(p.month === month && p.who === who));
    this.save();
  }

  async uzaverka(month) {
    return (this.db.uzaverky || {})[month] || null;
  }

  async setUzaverka(month, value) {
    this.db.uzaverky = { ...(this.db.uzaverky || {}) };
    if (value) this.db.uzaverky[month] = value;
    else delete this.db.uzaverky[month];
    this.save();
  }

  async people() {
    return this.db.people;
  }

  async setPeople(list) {
    this.db.people = list.map((s) => s.trim()).filter(Boolean);
    this.save();
  }
}
