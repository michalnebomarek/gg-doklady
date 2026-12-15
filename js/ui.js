// Sdílené pomocníky pro obrazovky.
import * as f from "./format.js";
import { DemoStore } from "./store.js";
import { pdfPreview } from "./qr.js";

// zkušební režim s vymyšlenými daty jen pro vývoj (adresa s ?demo), Michal ho nikdy neuvidí
export const DEMO = new URLSearchParams(location.search).has("demo");
if (DEMO) document.body.classList.add("demo");
export let store = new DemoStore();
export function setStore(s) {
  store = s;
}
export const $view = document.getElementById("view");
export const esc = f.esc;

export const state = {
  pending: [], // soubory vybrané k novému dokladu
  pendingFor: "doklad", // "doklad" | "soubor:<id>"
  filter: "vse",
  lastSaved: null,
  prefill: null, // předvyplnění nového dokladu (z výpisu, z QR)
};

// ---------- pomocníci ----------

export function h(strings, ...vals) {
  return strings.reduce((out, s, i) => out + s + (i < vals.length ? vals[i] : ""), "");
}

export const ICON = {
  left: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`,
  right: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>`,
  camera: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>`,
  upload: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
};

export function monthSwitch(month, base) {
  return h`<div class="month">
    <h1>${f.monthLabel(month)}</h1>
    <a class="chev" href="#/${base}/${f.shiftMonth(month, -1)}" aria-label="předchozí měsíc">${ICON.left}</a>
    <a class="chev" href="#/${base}/${f.shiftMonth(month, 1)}" aria-label="další měsíc">${ICON.right}</a>
  </div>`;
}

export function uhradaText(d) {
  return d.uhrada === "pokladna"
    ? `<span class="dot pokladna"></span>pokladna${d.platil ? " · " + esc(d.platil) : ""}`
    : `<span class="dot karta"></span>karta`;
}

export function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2600);
}

export async function makeThumb(file) {
  if (file.type === "application/pdf") return pdfPreview(file, 120);
  if (!file.type.startsWith("image/")) return null;
  try {
    const bmp = await createImageBitmap(file);
    const scale = 120 / Math.max(bmp.width, bmp.height);
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.7);
  } catch {
    return null; // např. HEIC v prohlížeči, který ho neumí
  }
}

export const NEW = "__nova__";

export function newItemRow(kind, placeholder) {
  return `<div class="hrow add-new"><input id="new-${kind}" placeholder="${esc(placeholder)}" autocomplete="off" enterkeyhint="done">
    <button type="button" class="btn small" data-act="new-${kind}">přidat</button>
    <button type="button" class="btn ghost small" data-act="cancel-${kind}" aria-label="zrušit">×</button></div>`;
}

export function focusNew(kind) {
  document.getElementById(`new-${kind}`)?.focus();
}

export function suggestionLabel(reason) {
  return reason ? ` <span class="sugg">navrženo</span>` : "";
}

/** Spodní nabídka s možnostmi. items: [{ label, act }] */
export function showSheet(items) {
  document.getElementById("sheet")?.remove();
  const el = document.createElement("div");
  el.id = "sheet";
  el.innerHTML = `<div class="sheet-scrim"></div><div class="sheet" role="dialog" aria-label="další možnosti">
    ${items.map((it, i) => `<button type="button" data-i="${i}">${esc(it.label)}</button>`).join("")}
    <button type="button" class="cancel">zavřít</button></div>`;
  el.onclick = (e) => {
    const b = e.target.closest("button[data-i]");
    el.remove();
    if (b) items[Number(b.dataset.i)].act();
  };
  document.body.appendChild(el);
}

/** Výběr souboru mimo hlavní tok (smlouva, faktura k příjmu...). Vrací Promise<File|null>. */
export function pickFile(accept = "image/*,application/pdf") {
  return new Promise((resolve) => {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = accept;
    i.onchange = () => resolve(i.files[0] || null);
    i.click();
  });
}

/** Upozornění z úložiště (např. nestandardní součet v tabulce). */
export function showWarnings() {
  const w = store.warnings;
  if (!w?.length) return;
  const el = document.getElementById("toast");
  el.textContent = w.join(" · ");
  el.hidden = false;
  setTimeout(() => (el.hidden = true), 8000);
  store.warnings = [];
}
