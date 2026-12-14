// Úložiště dat. Teď jen zkušební režim (vše v prohlížeči, vymyšlená data).
// V kroku 4 přibude GoogleStore se stejným rozhraním: doklady půjdou
// rovnou na Google Disk a do tabulky, nikam jinam.

import { DEFAULT_AKCE, DEFAULT_CATEGORIES } from "./defaults.js";
import { demoData } from "./demo-data.js";
import { learn, monthOf, nextNumber } from "./logic.js";

const KEY = "gg-doklady-demo-v2";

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

  /** Uloží nový doklad. files: [{ name, mime, size, thumb }] (jen popis, obsah souboru zkušební režim neukládá). */
  async addDoklad(d) {
    const month = monthOf(d.kdy);
    const rec = { ...d, id: `local-${Date.now()}`, month };
    this.db.doklady.push(rec);
    this.save();
    return rec;
  }

  /** Další soubor k existujícímu dokladu (např. finální faktura). */
  async addFile(id, file) {
    const d = this.db.doklady.find((x) => x.id === id);
    if (!d) throw new Error("doklad nenalezen");
    d.files = [...(d.files || []), file];
    this.save();
    return d;
  }

  async addPrijem(p) {
    const month = monthOf(p.kdy);
    const num = nextNumber(this.db.prijmy.filter((x) => x.month === month));
    const rec = { ...p, id: `local-p-${Date.now()}`, month, num };
    this.db.prijmy.push(rec);
    this.save();
    return rec;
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

  async people() {
    return this.db.people;
  }

  async setPeople(list) {
    this.db.people = list.map((s) => s.trim()).filter(Boolean);
    this.save();
  }
}
