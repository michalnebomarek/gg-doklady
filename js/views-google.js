// Nastavení napojení na Google a start appky v režimu Google.
import * as G from "./google.js";
import { GoogleStore } from "./store-google.js";
import { monthOf } from "./logic.js";
import { folderName, monthLabel, today } from "./format.js";
import { $view, ICON, esc, h, setStore, showSheet, store, toast } from "./ui.js";

/** Sekce "google" v nastavení. Vrací HTML; obsluhu řeší handleGoogleClick. */
export function googleSection() {
  const cfg = G.loadConfig();
  if (G.isConnected(cfg) && store.mode === "google") {
    return h`${store.db?.sladeno ? "" : `<section class="card"><h2>sladit tabulku s appkou</h2>
      <p class="small">jednorázově: upraví vzhled měsíčních listů, schová pomocné listy, načte zápůjčky a připraví přehled. hodnoty v měsících ani Master sheet nemění.</p>
      <a class="btn small mt" href="#/sladit">sladit tabulku</a></section>`}
    <section class="card" id="g">
      <h2>google disk a tabulka</h2>
      <p><span class="dot pokladna"></span>připojeno</p>
      <div class="facts flat">
        <div><span>tabulka</span><b>${esc(cfg.sheetName || "")}</b></div>
        <div><span>složka</span><b>${esc(cfg.rootFolderName || "")}</b></div>
      </div>
      <div class="hrow wrap mt">
        <button class="btn sec small" data-g="sheet">jiná tabulka</button>
        <button class="btn sec small" data-g="folder">jiná složka</button>
        ${store.db?.sladeno ? "" : `<button class="btn sec small" data-g="attach">připojit složky měsíce</button>
        <button class="btn sec small" data-g="diag">co appka v tabulce vidí</button>
        <button class="btn sec small" data-g="restyle">nový vzhled měsíčních listů</button>`}
        <button class="btn sec small" data-g="export">přenést do jiného zařízení</button>
        <button class="btn ghost small" data-g="disconnect">odpojit</button>
      </div>
      <div id="g-export" hidden class="mt">
        <p class="small">kód se zkopíroval. v appce na ploše (nebo na jiném zařízení) ho vlož do „mám kód z jiného zařízení“ a přihlas se. kód nikomu neposílej.</p>
        <textarea id="g-code" rows="3" readonly></textarea>
      </div>
      <div id="g-msg"></div>
      <p class="muted mt small">„připojit složky měsíce“ použij, když už složka měsíce s Karta a Pokladna na disku je (založil jsi ji ručně). jinak si ji appka založí sama.</p>
    </section>`;
  }
  return h`<section class="card" id="g">
    <h2>google disk a tabulka</h2>
    <p>appka ještě není propojená s tvým Google Diskem a tabulkou, takže zatím nic neukazuje.</p>
    <p class="small"><b>mám kód z jiného zařízení</b><br><span class="muted">v prohlížeči, kde appka už funguje: nastavení → „přenést do jiného zařízení“. kód sem vlož.</span></p>
    <textarea id="g-import" rows="3" placeholder="gg1:…" autocomplete="off" spellcheck="false"></textarea>
    <button class="btn small mt" data-g="import">použít kód</button>
    <p class="muted mt">nebo vyplň tři údaje z Google Cloud (podle návodu). zůstanou jen v tomhle prohlížeči.</p>
    <div class="field"><label for="g-client">Client ID</label><input id="g-client" value="${esc(cfg.clientId || "")}" placeholder="…apps.googleusercontent.com" autocomplete="off" spellcheck="false"></div>
    <div class="field"><label for="g-key">API klíč</label><input id="g-key" value="${esc(cfg.apiKey || "")}" placeholder="AIza…" autocomplete="off" spellcheck="false"></div>
    <div class="field"><label for="g-app">číslo projektu</label><input id="g-app" value="${esc(cfg.appId || "")}" inputmode="numeric" autocomplete="off"></div>
    ${cfg.sheetId ? `<p class="small"><span class="dot pokladna"></span>tabulka: ${esc(cfg.sheetName)}</p>` : ""}
    ${cfg.rootFolderId ? `<p class="small"><span class="dot pokladna"></span>složka: ${esc(cfg.rootFolderName)}</p>` : ""}
    <div id="g-msg"></div>
    <div class="hrow wrap">
    <button class="btn sec small" data-g="checkkey">otestovat klíč</button>
    <button class="btn small" data-g="connect">${cfg.sheetId && cfg.rootFolderId ? "přepnout na google" : "přihlásit se googlem a vybrat tabulku"}</button>
    </div>
  </section>`;
}

function msg(text, kind = "err") {
  const el = document.getElementById("g-msg");
  if (el) el.innerHTML = `<div class="msg ${kind}">${esc(text)}</div>`;
  else toast(text);
}

export async function handleGoogleClick(e, rerender) {
  const b = e.target.closest("[data-g]");
  if (!b) return false;
  const act = b.dataset.g;
  try {
    if (act === "connect") {
      const clientId = document.getElementById("g-client").value.trim();
      const apiKey = G.cleanKey(document.getElementById("g-key").value);
      const appId = document.getElementById("g-app").value.trim();
      if (!/\.apps\.googleusercontent\.com$/.test(clientId)) return msg("Client ID má končit na .apps.googleusercontent.com"), true;
      if (!apiKey || !/^\d+$/.test(appId)) return msg("vyplň API klíč a číslo projektu (jen číslice)"), true;
      G.saveConfig({ clientId, apiKey, appId });
      b.textContent = "kontroluju klíč…";
      const k = await G.checkApiKey(apiKey, appId);
      if (!k.ok) { b.textContent = "zkusit znovu"; return msg(k.text), true; }
      b.textContent = "přihlašuju…";
      msg("otevřelo se okno Googlu. přihlas se a povol přístup. když okno nevidíš, povol pro tuhle stránku vyskakovací okna.", "warn");
      await G.getToken(true);
      msg("přihlášeno. teď vyber tabulku…", "ok");
      let cfg = G.loadConfig();
      if (!cfg.sheetId) {
        const [s] = await G.pick("sheet", "vyber účetní tabulku (poprvé tu TEST kopii)");
        if (!s) return rerender(), true;
        cfg = G.saveConfig({ sheetId: s.id, sheetName: s.name });
      }
      msg("tabulka vybraná. teď vyber složku…", "ok");
      if (!cfg.rootFolderId) {
        const [f] = await G.pick("folder", "vyber složku Účetnictví (poprvé tu TEST složku)");
        if (!f) return rerender(), true;
        cfg = G.saveConfig({ rootFolderId: f.id, rootFolderName: f.name });
      }
      msg("načítám tabulku…", "ok");
      await startGoogle();
      toast("připojeno ke googlu");
      location.hash = "#/prehled";
      return true;
    }
    if (act === "restyle") {
      if (b.dataset.sure !== "1") {
        b.dataset.sure = "1";
        b.textContent = `opravdu v „${store.title}“? klepni znovu`;
        msg(`změní se jen barvy, písmo a formát čísel (Kč, datum) ve všech měsíčních listech tabulky „${store.title}“. hodnoty ani vzorce se nemění.`, "warn");
        return true;
      }
      msg("upravuju vzhled…", "warn");
      const n = await store.restyleAll();
      msg(`hotovo, upravené měsíční listy: ${n}. hodnoty se nezměnily, jen barvy a písmo.`, "ok");
      return true;
    }
    if (act === "neresit") {
      await store.setNeresit(b.dataset.month, b.dataset.on === "1");
      document.querySelector("[data-g=diag]")?.click();
      return true;
    }
    if (b.dataset.fix) {
      await store.fixSum(b.dataset.fix);
      msg("součet opravený. pouštím kontrolu znovu…", "ok");
      document.querySelector("[data-g=diag]")?.click();
      return true;
    }
    if (act === "diag") {
      msg("čtu tabulku…", "warn");
      const d = await store.diagnose();
      const el = document.getElementById("g-msg");
      const kc = (n) => n.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Kč";
      const lines = d.months.map((m) => {
        if (!m.ok) return `<div><span>${esc(m.title)}</span><b>${esc(m.err || "nenašla hlavičku (fa / Co / Kolik)")}</b></div>`;
        const d0 = m.celkem !== null ? m.celkem - m.sum : 0;
        const diff = m.celkem !== null && Math.abs(d0) > 0.5;
        const problem = diff || m.outside.length > 0 || m.headerIn;
        const extra = [
          m.celkem !== null ? `v tabulce Celkem ${kc(m.celkem)}` : "bez řádku Celkem",
          m.mimoSum ? `osobní / mimo firmu ${kc(m.mimoSum)}` : "",
          m.outside.length ? `z toho ${kc(m.betweenSum)} jsou řádky nad Celkem, které součet nebere (${esc(m.betweenText.join("; "))})` : "",
          m.headerIn ? "součet v tabulce začíná hlavičkou" : "",
          diff && m.formula ? `vzorec Celkem: ${esc(m.formula)}` : "",
        ].filter(Boolean).join(" · ");
        const acts = !problem ? ""
          : m.neresit ? `<br><small class="muted">neřešíš</small> <button class="btn ghost small" data-g="neresit" data-month="${m.month}" data-on="0">vrátit</button>`
            : `<br><span class="hrow wrap mt">${m.fixable ? `<button class="btn sec small" data-g="fix" data-fix="${m.month}">opravit</button>` : ""}<button class="btn ghost small" data-g="neresit" data-month="${m.month}" data-on="1">neřešit</button></span>`;
        const dot = problem && !m.neresit ? ` <span class="dot pend"></span>` : "";
        return `<div><span>${esc(m.title)}</span><b>firemní ${kc(m.sum)}${dot}<br><small class="muted">${extra}</small>${acts}</b></div>`;
      }).join("");
      el.innerHTML = h`<div class="facts flat mt">${lines || `<div><span>měsíční listy</span><b>žádné nenalezeny</b></div>`}</div>
        ${d.other.length ? `<p class="muted small mt">ostatní listy (appka je nečte jako měsíce): ${esc(d.other.join(", "))}</p>` : ""}`;
      return true;
    }
    if (act === "checkkey") {
      const apiKey = G.cleanKey(document.getElementById("g-key").value);
      const appId = document.getElementById("g-app").value.trim();
      msg("ptám se Googlu…", "warn");
      const k = await G.checkApiKey(apiKey, appId);
      msg(k.text, k.ok ? "ok" : "err");
      return true;
    }
    if (act === "sheet") {
      const [s] = await G.pick("sheet", "vyber účetní tabulku");
      if (s) { G.saveConfig({ sheetId: s.id, sheetName: s.name }); await startGoogle(); rerender(); }
    }
    if (act === "folder") {
      const [f] = await G.pick("folder", "vyber složku Účetnictví");
      if (f) { G.saveConfig({ rootFolderId: f.id, rootFolderName: f.name }); await startGoogle(); rerender(); }
    }
    if (act === "attach") {
      const month = monthOf(today());
      const picked = await G.pick("folders", `vyber složky Karta a Pokladna pro ${monthLabel(month)}`);
      if (picked.length) { await store.attachMonthFolders(month, picked); toast(`složky pro ${monthLabel(month)} připojené`); }
    }
    if (act === "export") {
      const c = G.loadConfig();
      const keep = ["clientId", "apiKey", "appId", "sheetId", "sheetName", "rootFolderId", "rootFolderName"];
      const code = "gg1:" + btoa(unescape(encodeURIComponent(JSON.stringify(Object.fromEntries(keep.map((k) => [k, c[k] || null]))))));
      document.getElementById("g-export").hidden = false;
      const ta = document.getElementById("g-code");
      ta.value = code;
      try { await navigator.clipboard.writeText(code); toast("kód zkopírovaný"); } catch { ta.select(); toast("zkopíruj kód z políčka"); }
      return true;
    }
    if (act === "import") {
      const raw = document.getElementById("g-import").value.trim().replace(/\s+/g, "");
      let c;
      try { c = JSON.parse(decodeURIComponent(escape(atob(raw.replace(/^gg1:/, ""))))); } catch { return msg("tohle není kód z appky. zkopíruj ho znovu."), true; }
      if (!c?.clientId || !c.sheetId || !c.rootFolderId) return msg("v kódu chybí údaje. zkopíruj ho znovu z appky, která už funguje."), true;
      G.saveConfig(c);
      location.hash = "#/prehled";
      location.reload();
      return true;
    }
    if (act === "disconnect") {
      G.signOut();
      G.saveConfig({ sheetId: null, sheetName: null, rootFolderId: null, rootFolderName: null });
      location.reload();
    }
  } catch (err) {
    msg(err.message);
    const btn = document.querySelector("[data-g=connect]");
    if (btn) btn.textContent = "zkusit znovu";
  }
  return true;
}

let started = null;

/** Přepne appku na Google (načte deník a seznamy z tabulky). */
export async function startGoogle() {
  const s = new GoogleStore();
  await s.init();
  setStore(s);
  document.body.classList.add("google");
  started = true;
  return s;
}

/** Obrazovka při startu, když je appka napojená, ale ještě nepřihlášená v tomhle sezení. */
export function viewConnect(next) {
  const cfg = G.loadConfig();
  if (G.hasValidToken()) {
    // přihlášení z poslední hodiny ještě platí: rovnou dovnitř
    $view.innerHTML = `<main class="done"><p class="muted">načítám tabulku…</p></main>`;
    startGoogle().then(next).catch(() => { started = null; viewConnectScreen(next, cfg); });
    return;
  }
  viewConnectScreen(next, cfg);
}

function viewConnectScreen(next, cfg) {
  $view.innerHTML = h`
    <main class="done">
      <h1>ahoj</h1>
      <p>appka je napojená na tabulku <b>${esc(cfg.sheetName || "")}</b>.<br>pro pokračování se přihlas${cfg.email ? ` (${esc(cfg.email)})` : ""}.</p>
      <p class="muted small">Google pouští appky bez vlastního serveru jen na hodinu. do hodiny se appka otevře sama, potom stačí jedno klepnutí.</p>
      <div id="g-msg"></div>
    </main>
    <div class="cta col">
      <button class="btn" data-act="g-login">přihlásit se googlem</button>
    </div>`;
  $view.onclick = async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "g-login") {
      e.target.textContent = "načítám tabulku…";
      try {
        await G.getToken(true);
        await startGoogle();
        next();
      } catch (err) {
        msg(err.message);
        e.target.textContent = "zkusit znovu";
      }
    }
  };
}

export const googleStarted = () => started;

/**
 * Appka zatím nezná složku měsíce: založit novou, nebo připojit existující (Karta + Pokladna)?
 * Vrací true, když je hotovo.
 */
export function chooseMonthFolders(month) {
  return new Promise((resolve) => {
    showSheet([
      { label: `založit novou složku „${folderName(month)}“ s Karta a Pokladna`, act: async () => {
        try { await store.ensureMonthFolders(month); resolve(true); } catch (err) { toast(err.message); resolve(false); }
      } },
      { label: "složka už na disku je: vybrat Karta a Pokladna", act: async () => {
        try {
          const picked = await G.pick("folders", `${monthLabel(month)}: vyber složky Karta a Pokladna (obě)`);
          if (!picked.length) return resolve(false);
          await store.attachMonthFolders(month, picked);
          resolve(true);
        } catch (err) { toast(err.message); resolve(false); }
      } },
      { label: "zatím neukládat", act: () => resolve(false) },
    ]);
  });
}

/** Jedno tlačítko pro sladění tabulky s appkou: nejdřív souhrn, pak průběh. */
export async function viewSladit() {
  $view.innerHTML = `<main><a class="back" href="#/nastaveni">${ICON.left}nastavení</a><h1 class="title">sladit tabulku</h1><p class="muted">čtu tabulku a porovnávám s Master sheetem…</p></main>`;
  if (store.mode !== "google") { $view.innerHTML = `<main><div class="empty">nejdřív se připoj ke googlu.</div></main>`; return; }
  const pv = await store.syncPreview();
  const people = await store.people();
  const loans = pv.loans.map((x) => ({ ...x, on: true }));
  const render = () => {
    const owe = new Map();
    for (const it of loans.filter((x) => x.on)) owe.set(it.who || "?", (owe.get(it.who || "?") || 0) + (it.typ === "zápůjčka" ? it.kolik : -it.kolik));
    const total = [...owe.values()].reduce((a, b) => a + b, 0);
    const kc = (n) => n.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Kč";
    $view.innerHTML = h`<main>
      <a class="back" href="#/nastaveni">${ICON.left}nastavení</a>
      <h1 class="title">sladit tabulku</h1>
      <p class="lead">tabulka „${esc(store.title)}“. tohle se stane jedním klepnutím:</p>
      <ol class="steps">
        <li>pomocné listy appky na konec tabulky a skryté (viditelné zůstanou Přehled a Zápůjčky)</li>
        <li>${pv.months} měsíčních listů: žlutá hlavička a řádek Celkem, Kč, data, modré odkazy, popisky Kategorie / Poznámka / Akce do prázdných buněk hlavičky</li>
        <li>zápůjčky z měsíčních listů do listu Zápůjčky (zkontroluj níž)</li>
        <li>list Přehled pro společníky</li>
      </ol>
      <p class="small">${pv.masterOk ? (pv.bad.length ? `<span class="dot pend"></span>s Master sheetem nesedí: ${pv.bad.map((m) => esc(m)).join(", ")}. doporučuju nejdřív to vyřešit (přehled ukáže kde).` : `<span class="dot pokladna"></span>všechny měsíce sedí s Master sheetem.`) : `<span class="dot pend"></span>Master sheet jsem nepřečetl: ${esc(pv.masterInfo)}`}</p>
      <p class="muted small">hodnoty v měsíčních listech ani Master sheet se nemění.</p>
      <h2 class="section-h">zápůjčky · firma by dlužila ${kc(total)}</h2>
      ${loans.length ? h`<div class="split mb">${[...owe].map(([w, v]) => `<span>${esc(w)} <b class="num">${kc(v)}</b></span>`).join(" ")}</div>
        <div class="list">${loans.map((it, i) => h`<div class="row">
          <div class="t"><div class="name">${esc(it.co)}</div>
            <div class="meta">${esc(it.title)} · řádek ${it.row}</div>
            <div class="acts">
              <button class="chip ${it.on ? "on" : ""}" data-i="${i}" data-k="on">${it.on ? "načíst" : "vynechat"}</button>
              <button class="chip" data-i="${i}" data-k="typ">${it.typ}</button>
              <select data-i="${i}" data-k="who"><option value="">kdo?</option>${people.map((p) => `<option ${p === it.who ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>
            </div></div>
          <div class="r">${kc(it.kolik)}</div></div>`).join("")}</div>` : `<p class="muted">v měsíčních listech nejsou žádné další zápůjčky.</p>`}
      <div id="sync-log" class="mt"></div>
    </main>
    <div class="cta"><button class="btn" data-act="sync">sladit tabulku</button></div>`;
  };
  render();
  $view.onclick = async (e) => {
    const b = e.target.closest("[data-k]");
    if (b && b.tagName === "BUTTON") {
      const it = loans[Number(b.dataset.i)];
      if (b.dataset.k === "on") it.on = !it.on;
      if (b.dataset.k === "typ") it.typ = it.typ === "zápůjčka" ? "vrácení" : "zápůjčka";
      return render();
    }
    const go = e.target.closest("[data-act=sync]");
    if (go) {
      const sel = loans.filter((x) => x.on);
      if (sel.some((x) => !x.who)) return toast("u každé zápůjčky vyber, kdo půjčil (nebo ji vynech)");
      go.disabled = true;
      go.textContent = "slaďuju…";
      const log = document.getElementById("sync-log");
      try {
        await store.syncAll(sel, (t) => { log.innerHTML += `<p class="small"><span class="dot pokladna"></span>${esc(t)}</p>`; log.scrollIntoView({ block: "end" }); });
        toast("tabulka je sladěná");
        go.textContent = "hotovo";
        setTimeout(() => { if (location.hash === "#/sladit") location.hash = "#/prehled"; }, 1500);
      } catch (err) {
        log.innerHTML += `<div class="msg err">${esc(err.message)}. nic se neztratilo, můžeš to pustit znovu.</div>`;
        go.disabled = false;
        go.textContent = "zkusit znovu";
      }
    }
  };
  $view.onchange = (e) => {
    const sEl = e.target.closest("select[data-k=who]");
    if (sEl) { loans[Number(sEl.dataset.i)].who = sEl.value; render(); }
  };
}
