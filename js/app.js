// gg doklady – hlavní soubor appky (obrazovky a navigace).
import * as f from "./format.js";
import {
  duplicateNumbers, extensionOf, fileName, findDuplicates, incomeFileName, monthOf,
  monthTotals, mostCommonAkce, numberGaps, parseAmount, settlement, settlementTotals, suggest,
} from "./logic.js";
import { FALLBACK_CATEGORY } from "./defaults.js";
import { DemoStore } from "./store.js";

const store = new DemoStore();
const $view = document.getElementById("view");
const esc = f.esc;

const state = {
  pending: [], // soubory vybrané k novému dokladu
  pendingFor: "doklad", // "doklad" | "prijem" | "soubor:<id>"
  filter: "vse",
  lastSaved: null,
};

// ---------- pomocníci ----------

function h(strings, ...vals) {
  return strings.reduce((out, s, i) => out + s + (i < vals.length ? vals[i] : ""), "");
}

function stripe(v = "v1") {
  return `<img class="stripe" src="assets/pruhy/pruh-${v}.png" alt="">`;
}

function monthSwitch(month, base) {
  return h`<div class="month">
    <a class="arrow" href="#/${base}/${f.shiftMonth(month, -1)}" aria-label="předchozí měsíc">‹</a>
    <h1>${f.monthLabel(month)}</h1>
    <a class="arrow" href="#/${base}/${f.shiftMonth(month, 1)}" aria-label="další měsíc">›</a>
  </div>`;
}

function uhradaTag(d) {
  return d.uhrada === "pokladna"
    ? `<span class="tag inc">pokladna${d.platil ? " · " + esc(d.platil) : ""}</span>`
    : `<span class="tag exp">karta</span>`;
}

function thumb(d) {
  const file = (d.files || [])[0];
  if (file?.thumb) return `<img class="thumb" src="${file.thumb}" alt="">`;
  if (file) return `<div class="thumb ph">${esc(extensionOf(file.name, file.mime))}</div>`;
  return `<div class="thumb ph none">?</div>`;
}

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2600);
}

async function makeThumb(file) {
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

function suggestionLabel(reason) {
  return reason ? ` <em class="sugg">navrženo</em>` : "";
}

// ---------- obrazovky ----------

async function viewDoklady(month) {
  const list = await store.doklady(month);
  const t = monthTotals(list);
  const gaps = numberGaps(list);
  const dupNums = duplicateNumbers(list);
  const noFile = list.filter((d) => !(d.files || []).length);
  const shown = list.filter((d) =>
    state.filter === "karta" ? d.uhrada !== "pokladna"
      : state.filter === "pokladna" ? d.uhrada === "pokladna"
        : state.filter === "bez" ? !(d.files || []).length : true);

  const byCat = new Map();
  for (const d of list) byCat.set(d.kategorie || FALLBACK_CATEGORY, (byCat.get(d.kategorie || FALLBACK_CATEGORY) || 0) + Number(d.kolik));

  $view.innerHTML = h`
    ${stripe("v1")}
    <main>
      ${monthSwitch(month, "doklady")}
      <p class="sub">${f.plural(list.length, "doklad", "doklady", "dokladů")} · celkem <b class="gg-amount">${f.kc(t.celkem)}</b></p>
      <div class="stats">
        <div class="stat exp"><small>firemní karta</small><b>${f.kc(t.karta)}</b></div>
        <div class="stat inc"><small>pokladna</small><b>${f.kc(t.pokladna)}</b></div>
      </div>
      ${gaps.length ? `<div class="note pend">v číslování chybí: ${gaps.join(", ")}</div>` : ""}
      ${dupNums.length ? `<div class="note exp">stejné číslo má víc dokladů: ${dupNums.join(", ")}</div>` : ""}
      <div class="chips" role="tablist">
        ${[["vse", "vše"], ["karta", "karta"], ["pokladna", "pokladna"], ["bez", `bez souboru · ${noFile.length}`]]
          .map(([k, l]) => `<button class="chip ${state.filter === k ? "on" : ""}" data-filter="${k}">${l}</button>`).join("")}
      </div>
      ${shown.length ? shown.map((d) => h`
        <a class="doc" href="#/doklad/${esc(d.id)}">
          ${thumb(d)}
          <div class="t"><b>${d.num} · ${esc(d.co)}</b>
            <small>${f.dateShort(d.kdy)} · ${esc(d.kategorie || "")}${d.akce ? " · " + esc(d.akce) : ""}</small><br>
            ${uhradaTag(d)} ${(d.files || []).length ? "" : `<span class="tag pend">chybí soubor</span>`}
          </div>
          <div class="r"><b>${f.kc(d.kolik)}</b>${d.eur ? `<br><small>${f.eur(d.eur)}</small>` : ""}</div>
        </a>`).join("")
        : `<div class="empty">zatím tu nic není. vyfoť první účtenku a ať to máme z krku.</div>`}
      ${list.length ? h`<details class="box"><summary>podle kategorií</summary>
        <table class="sum">${[...byCat].sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="gg-amount">${f.kc(v)}</td></tr>`).join("")}</table>
      </details>` : ""}
    </main>
    <div class="cta">
      <button class="btn" data-act="camera">vyfotit doklad</button>
      <button class="btn sec" data-act="pick">nahrát soubor</button>
    </div>`;

  $view.onclick = (e) => {
    const b = e.target.closest("[data-filter]");
    if (b) { state.filter = b.dataset.filter; viewDoklady(month); }
  };
}

async function viewNovy() {
  if (!state.pending.length && state.pendingFor !== "manual") {
    location.hash = "#/";
    return;
  }
  const files = state.pending;
  const [cats, akce, people, all] = await Promise.all([store.categories(), store.akce(), store.people(), store.allDoklady()]);
  const histCat = all.map((d) => ({ co: d.co, value: d.kategorie }));
  const histAkce = all.map((d) => ({ co: d.co, value: d.akce }));

  const form = {
    co: "", kolik: "", eur: "", kdy: f.today(), uhrada: "karta", platil: people[0] || "", pozn: "",
    kategorie: FALLBACK_CATEGORY, katReason: null, katTouched: false,
    akce: "", akceReason: null, akceTouched: false,
    num: await store.nextNumber(monthOf(f.today())), numTouched: false,
    suffixes: files.map((_, i) => (i === 0 ? "" : `str ${i + 1}`)),
    confirmDup: false,
  };

  const firstImg = files.find((x) => x.type.startsWith("image/"));
  const previewUrl = firstImg ? URL.createObjectURL(firstImg) : null;

  async function recompute() {
    const month = monthOf(form.kdy);
    if (!form.numTouched) form.num = await store.nextNumber(month);
    if (!form.katTouched) {
      const s = suggest(form.co + " " + (files[0]?.name || ""), cats, histCat, FALLBACK_CATEGORY);
      form.kategorie = s.value; form.katReason = s.reason;
    }
    if (!form.akceTouched) {
      let s = suggest(form.co, akce, histAkce, null);
      if (!s.value) {
        const common = mostCommonAkce(await store.doklady(month));
        s = { value: common, reason: common ? "podle měsíce" : null };
      }
      form.akce = s.value || ""; form.akceReason = s.reason;
    }
  }

  function render() {
    const month = monthOf(form.kdy);
    const folder = form.uhrada === "pokladna" ? "Pokladna" : "Karta";
    const names = files.map((x, i) => fileName(month, form.num, extensionOf(x.name, x.type), form.suffixes[i]));
    $view.innerHTML = h`
      <div class="photo">${previewUrl ? `<img src="${previewUrl}" alt="náhled dokladu">` : files.length ? `<div class="pdf">${esc(extensionOf(files[0].name, files[0].type))}<small>${esc(files[0].name)}</small></div>` : `<div class="pdf">bez souboru</div>`}</div>
      <main>
        <div class="ok">doklad č. <b>${form.num}</b> · uloží se do ${f.monthLabel(month)} / ${folder.toLowerCase()}<br><small>${names.map(esc).join("<br>")}</small></div>
        <form id="f" novalidate>
          <div class="field"><label for="co">co</label><input id="co" name="co" value="${esc(form.co)}" placeholder="např. Shoptet předplatné" autocomplete="off" required></div>
          <div class="row2">
            <div class="field"><label for="kolik">kolik (Kč)</label><input id="kolik" name="kolik" inputmode="decimal" value="${esc(form.kolik)}" placeholder="0,00" required></div>
            <div class="field"><label for="eur">EUR</label><input id="eur" name="eur" inputmode="decimal" value="${esc(form.eur)}" placeholder="-"></div>
          </div>
          <div class="row2">
            <div class="field"><label for="kdy">kdy</label><input id="kdy" name="kdy" type="date" value="${esc(form.kdy)}" required></div>
            <div class="field"><label for="num">č. dokladu</label><input id="num" name="num" type="number" min="1" inputmode="numeric" value="${form.num}"></div>
          </div>
          <div class="field"><span class="lbl">úhrada</span>
            <div class="seg">
              <button type="button" class="${form.uhrada === "karta" ? "on exp" : ""}" data-uhrada="karta">firemní karta</button>
              <button type="button" class="${form.uhrada === "pokladna" ? "on inc" : ""}" data-uhrada="pokladna">pokladna</button>
            </div>
          </div>
          ${form.uhrada === "pokladna" ? h`<div class="field"><span class="lbl">kdo platil ze svého</span>
            <div class="seg wrap">${people.map((p) => `<button type="button" class="${form.platil === p ? "on inc" : ""}" data-platil="${esc(p)}">${esc(p)}</button>`).join("")}</div>
          </div>` : ""}
          <div class="row2">
            <div class="field"><label for="kategorie">kategorie${form.katTouched ? "" : suggestionLabel(form.katReason)}</label>
              <select id="kategorie" name="kategorie">${cats.map((c) => `<option ${c.name === form.kategorie ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>
            <div class="field"><label for="akce">akce${form.akceTouched ? "" : suggestionLabel(form.akceReason)}</label>
              <select id="akce" name="akce"><option value="">bez akce</option>${akce.map((a) => `<option ${a.name === form.akce ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></div>
          </div>
          <div class="field"><label for="pozn">poznámka</label><input id="pozn" name="pozn" value="${esc(form.pozn)}" autocomplete="off"></div>
          ${files.length > 1 ? h`<div class="field"><span class="lbl">další soubory ke stejnému dokladu (dovětek v názvu)</span>
            ${files.slice(1).map((x, i) => `<input class="suffix" data-i="${i + 1}" value="${esc(form.suffixes[i + 1])}" aria-label="dovětek pro ${esc(x.name)}">`).join("")}
          </div>` : ""}
          <div id="warn"></div>
        </form>
      </main>
      <div class="cta">
        <button class="btn" data-act="save">${store.mode === "demo" ? "uložit (zkušebně)" : "uložit na disk"}</button>
        <button class="btn sec" data-act="cancel">zrušit</button>
      </div>`;
  }

  // Aktualizuje návrhy bez překreslení formuláře (ať při psaní nezmizí klávesnice).
  function refresh() {
    const el = (id) => document.getElementById(id);
    el("kategorie").value = form.kategorie;
    el("akce").value = form.akce || "";
    el("num").value = form.num;
    el("kategorie").previousElementSibling.innerHTML = "kategorie" + (form.katTouched ? "" : suggestionLabel(form.katReason));
    el("akce").previousElementSibling.innerHTML = "akce" + (form.akceTouched ? "" : suggestionLabel(form.akceReason));
  }

  function readForm() {
    const el = (id) => document.getElementById(id);
    form.co = el("co").value;
    form.kolik = el("kolik").value;
    form.eur = el("eur").value;
    form.kdy = el("kdy").value || f.today();
    form.pozn = el("pozn").value;
    document.querySelectorAll(".suffix").forEach((i) => (form.suffixes[Number(i.dataset.i)] = i.value));
  }

  async function save() {
    readForm();
    const warn = document.getElementById("warn");
    const kolik = parseAmount(form.kolik);
    const eurVal = parseAmount(form.eur);
    const problems = [];
    if (!form.co.trim()) problems.push("vyplň, co to je");
    if (kolik == null || kolik <= 0) problems.push("vyplň částku v Kč");
    if (!Number.isInteger(Number(form.num)) || Number(form.num) < 1) problems.push("číslo dokladu musí být celé číslo od 1");
    if (form.uhrada === "pokladna" && !form.platil) problems.push("vyber, kdo platil");
    if (problems.length) {
      warn.innerHTML = `<div class="note exp">${problems.join("<br>")}</div>`;
      warn.scrollIntoView({ block: "center" });
      return;
    }
    const month = monthOf(form.kdy);
    const inMonth = await store.doklady(month);
    if (!form.confirmDup) {
      const dups = findDuplicates(await store.allDoklady(), { kolik, kdy: form.kdy });
      const numTaken = inMonth.some((d) => Number(d.num) === Number(form.num));
      if (dups.length || numTaken) {
        warn.innerHTML = `<div class="note exp">${dups.length ? `pozor, stejná částka a den už je u dokladu ${dups.map((d) => `č. ${d.num} (${esc(d.co)})`).join(", ")}.<br>` : ""}${numTaken ? `číslo ${form.num} už v ${f.monthLabel(month)} je.<br>` : ""}když je to v pořádku, klepni na uložit ještě jednou.</div>`;
        warn.scrollIntoView({ block: "center" });
        form.confirmDup = true;
        return;
      }
    }
    const folder = form.uhrada === "pokladna" ? "Pokladna" : "Karta";
    const fileRecs = await Promise.all(files.map(async (x, i) => ({
      name: fileName(month, form.num, extensionOf(x.name, x.type), form.suffixes[i]),
      mime: x.type,
      size: x.size,
      thumb: await makeThumb(x),
    })));
    const rec = await store.addDoklad({
      num: Number(form.num), co: form.co.trim(), kolik, eur: eurVal, kdy: form.kdy,
      uhrada: form.uhrada, platil: form.uhrada === "pokladna" ? form.platil : null,
      pozn: form.pozn.trim(), kategorie: form.kategorie, akce: form.akce || null, files: fileRecs,
    });
    if (form.katTouched) await store.learnCategory(rec.co, rec.kategorie);
    if (form.akceTouched && rec.akce) await store.learnAkce(rec.co, rec.akce);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    state.pending = [];
    state.lastSaved = { rec, folder };
    location.hash = "#/hotovo";
  }

  await recompute();
  render();

  let timer;
  $view.oninput = (e) => {
    if (e.target.id === "co") {
      clearTimeout(timer);
      timer = setTimeout(async () => { readForm(); await recompute(); refresh(); }, 400);
    }
    if (e.target.id === "num") { form.num = e.target.value; form.numTouched = true; }
  };
  $view.onchange = async (e) => {
    const id = e.target.id;
    if (id === "kategorie") { form.kategorie = e.target.value; form.katTouched = true; readForm(); render(); }
    if (id === "akce") { form.akce = e.target.value; form.akceTouched = true; readForm(); render(); }
    if (id === "kdy") { readForm(); form.confirmDup = false; await recompute(); render(); }
    if (id === "kolik") form.confirmDup = false;
  };
  $view.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.uhrada) { readForm(); form.uhrada = b.dataset.uhrada; render(); }
    if (b.dataset.platil) { readForm(); form.platil = b.dataset.platil; render(); }
    if (b.dataset.act === "save") save();
    if (b.dataset.act === "cancel") { state.pending = []; history.back(); }
  };
}

function viewHotovo() {
  const s = state.lastSaved;
  if (!s) { location.hash = "#/"; return; }
  const { rec, folder } = s;
  $view.innerHTML = h`
    <main class="done">
      <div class="big">uloženo</div>
      <p>doklad č. <b>${rec.num}</b> · ${esc(rec.co)} · <b class="gg-amount">${f.kc(rec.kolik)}</b></p>
      <p class="sub">${f.monthLabel(rec.month)} / ${folder.toLowerCase()}<br>${(rec.files || []).map((x) => esc(x.name)).join("<br>") || "bez souboru"}</p>
      ${store.mode === "demo" ? `<div class="note pend">zkušební režim: nic se neposlalo na disk ani do tabulky, zůstalo to jen v tomhle telefonu.</div>` : ""}
    </main>
    ${stripe("v2")}
    <div class="cta stack">
      <button class="btn" data-act="camera">vyfotit další</button>
      <a class="btn sec" href="#/doklady/${rec.month}">zpět na přehled</a>
    </div>`;
  $view.onclick = null;
}

async function viewDoklad(id) {
  const d = await store.doklad(id);
  if (!d) { $view.innerHTML = `<main><div class="empty">tenhle doklad tu není.</div></main>`; return; }
  const folder = d.uhrada === "pokladna" ? "Pokladna" : "Karta";
  $view.innerHTML = h`
    <main>
      <p class="back"><a href="#/doklady/${d.month}">‹ ${f.monthLabel(d.month)}</a></p>
      <h1 class="title">${d.num} · ${esc(d.co)}</h1>
      <div class="kv">
        <div><span>kolik</span><b class="gg-amount">${f.kc(d.kolik)}</b></div>
        ${d.eur ? `<div><span>EUR</span><b class="gg-amount">${f.eur(d.eur)}</b></div>` : ""}
        <div><span>kdy</span><b>${f.date(d.kdy)}</b></div>
        <div><span>úhrada</span><b>${uhradaTag(d)}</b></div>
        <div><span>kategorie</span><b>${esc(d.kategorie || "")}</b></div>
        <div><span>akce</span><b>${esc(d.akce || "bez akce")}</b></div>
        ${d.pozn ? `<div><span>poznámka</span><b>${esc(d.pozn)}</b></div>` : ""}
      </div>
      <h2>soubory · ${f.monthLabel(d.month)} / ${folder.toLowerCase()}</h2>
      ${(d.files || []).length ? `<ul class="files">${d.files.map((x) => `<li>${x.thumb ? `<img src="${x.thumb}" alt="">` : ""}<span>${esc(x.name)}</span></li>`).join("")}</ul>`
        : `<div class="note pend">k tomuhle dokladu zatím není soubor.</div>`}
      <div class="field"><label for="sfx">dovětek pro další soubor (např. finální faktura)</label><input id="sfx" value="${(d.files || []).length ? "finální faktura" : ""}"></div>
    </main>
    <div class="cta"><button class="btn sec" data-act="addfile">přidat soubor k dokladu</button></div>`;
  $view.onclick = (e) => {
    if (e.target.closest("[data-act=addfile]")) {
      state.pendingFor = `soubor:${d.id}`;
      state.addSuffix = document.getElementById("sfx").value;
      document.getElementById("pick").click();
    }
  };
}

async function addFileTo(id, file) {
  const d = await store.doklad(id);
  let suffix = state.addSuffix || "";
  const ext = extensionOf(file.name, file.type);
  const taken = new Set((d.files || []).map((x) => x.name));
  let name = fileName(d.month, d.num, ext, suffix);
  // nikdy nepřepisujeme: když název existuje, přidáme číslo
  for (let i = 2; taken.has(name); i++) name = fileName(d.month, d.num, ext, `${suffix || "soubor"} ${i}`);
  await store.addFile(id, { name, mime: file.type, size: file.size, thumb: await makeThumb(file) });
  toast(`přidáno: ${name}`);
  viewDoklad(id);
}

async function viewPrijmy(month) {
  const list = await store.prijmy(month);
  const total = list.reduce((s, p) => s + Number(p.kolik), 0);
  $view.innerHTML = h`
    ${stripe("v3")}
    <main>
      ${monthSwitch(month, "prijmy")}
      <div class="stats one"><div class="stat inc"><small>příjmy za měsíc</small><b>${f.kc(total)}</b></div></div>
      ${list.length ? list.map((p) => h`
        <div class="doc">
          <div class="t"><b>${esc(p.co)}</b><small>${f.dateShort(p.kdy)}${p.akce ? " · " + esc(p.akce) : ""}${p.pozn ? " · " + esc(p.pozn) : ""}</small><br>
            <span class="tag inc">příjem</span> ${(p.files || []).map((x) => `<span class="tag">${esc(x.name)}</span>`).join(" ")}</div>
          <div class="r"><b>${f.kc(p.kolik)}</b></div>
        </div>`).join("") : `<div class="empty">tenhle měsíc zatím nic nepřišlo. nevadí, přijde.</div>`}
    </main>
    <div class="cta"><a class="btn" href="#/prijem/${month}">přidat příjem</a></div>`;
  $view.onclick = null;
}

async function viewPrijem(month) {
  const akce = await store.akce();
  const kdy = month === monthOf(f.today()) ? f.today() : `${month}-01`;
  let file = null;
  $view.innerHTML = h`
    <main>
      <p class="back"><a href="#/prijmy/${month}">‹ příjmy</a></p>
      <h1 class="title">nový příjem</h1>
      <form id="pf" novalidate>
        <div class="field"><label for="co">za co</label><input id="co" placeholder="např. partnerství, tržby e-shop" autocomplete="off"></div>
        <div class="row2">
          <div class="field"><label for="kolik">kolik (Kč)</label><input id="kolik" inputmode="decimal" placeholder="0,00"></div>
          <div class="field"><label for="kdy">kdy přišlo</label><input id="kdy" type="date" value="${kdy}"></div>
        </div>
        <div class="field"><label for="akce">akce</label><select id="akce"><option value="">bez akce</option>${akce.map((a) => `<option>${esc(a.name)}</option>`).join("")}</select></div>
        <div class="field"><label for="pozn">poznámka</label><input id="pozn" autocomplete="off"></div>
        <div class="field"><span class="lbl">vydaná faktura nebo potvrzení (nepovinné)</span>
          <button type="button" class="btn sec" data-act="pf-file">vybrat soubor</button><small id="pf-name" class="sub"></small></div>
        <div id="warn"></div>
      </form>
    </main>
    <div class="cta"><button class="btn" data-act="pf-save">${store.mode === "demo" ? "uložit (zkušebně)" : "uložit"}</button></div>`;

  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "image/*,application/pdf";
  picker.onchange = () => { file = picker.files[0] || null; document.getElementById("pf-name").textContent = file ? file.name : ""; };

  $view.onclick = async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "pf-file") picker.click();
    if (act !== "pf-save") return;
    const co = document.getElementById("co").value.trim();
    const kolik = parseAmount(document.getElementById("kolik").value);
    const date = document.getElementById("kdy").value || f.today();
    if (!co || kolik == null || kolik <= 0) {
      document.getElementById("warn").innerHTML = `<div class="note exp">vyplň, za co to je a kolik přišlo</div>`;
      return;
    }
    const m = monthOf(date);
    const num = (await store.prijmy(m)).length + 1;
    const files = file ? [{ name: incomeFileName(m, num, extensionOf(file.name, file.type)), mime: file.type, size: file.size }] : [];
    await store.addPrijem({ co, kolik, kdy: date, akce: document.getElementById("akce").value || null, pozn: document.getElementById("pozn").value.trim(), files });
    toast("příjem uložen");
    location.hash = `#/prijmy/${m}`;
  };
}

async function viewVyrovnani() {
  const all = await store.allDoklady();
  const months = settlement(all);
  const totals = settlementTotals(all);
  $view.innerHTML = h`
    ${stripe("v2")}
    <main>
      <h1 class="title">vyrovnání</h1>
      <p class="sub">kdo kolik zaplatil ze svého (pokladna). tolik mu firma dluží, dokud se nevyrovnáte.</p>
      ${totals.length ? h`<div class="stats">${totals.map((p) => `<div class="stat inc"><small>${esc(p.who)} celkem</small><b>${f.kc(p.total)}</b></div>`).join("")}</div>` : ""}
      ${months.length ? months.map((m) => h`
        <section class="box">
          <h2><a href="#/doklady/${m.month}">${f.monthLabel(m.month)}</a> <span class="gg-amount">${f.kc(m.total)}</span></h2>
          ${m.people.map((p) => h`<details>
            <summary><span>${esc(p.who)} · ${f.plural(p.items.length, "doklad", "doklady", "dokladů")}</span><b class="gg-amount">${f.kc(p.total)}</b></summary>
            <ul class="mini">${p.items.sort((a, b) => a.num - b.num).map((d) => `<li><a href="#/doklad/${esc(d.id)}">${d.num} · ${esc(d.co)}</a><span class="gg-amount">${f.kc(d.kolik)}</span></li>`).join("")}</ul>
          </details>`).join("")}
        </section>`).join("") : `<div class="empty">nikdo zatím nic neplatil ze svého. krása.</div>`}
    </main>`;
  $view.onclick = null;
}

async function viewNastaveni() {
  const [people, cats, akce] = await Promise.all([store.people(), store.categories(), store.akce()]);
  $view.innerHTML = h`
    <main>
      <h1 class="title">nastavení</h1>
      <section class="box">
        <h2>google disk a tabulka</h2>
        <p>appka teď běží ve <b>zkušebním režimu</b> s vymyšlenými daty. nic se nikam neposílá, všechno zůstává jen v tomhle telefonu.</p>
        <p class="sub">napojení na tvůj Google Disk a tabulku přidáme v dalším kroku. provedu tě tím krok po kroku.</p>
      </section>
      <section class="box">
        <h2>kdo může platit z pokladny</h2>
        <p class="sub">jedno jméno na řádek</p>
        <textarea id="people" rows="4">${esc(people.join("\n"))}</textarea>
        <button class="btn sec" data-act="people">uložit jména</button>
      </section>
      <section class="box">
        <h2>akce</h2>
        <p>${akce.map((a) => `<span class="tag">${esc(a.name)}</span>`).join(" ")}</p>
        <div class="row2"><input id="newakce" placeholder="nová akce, např. Vuelta" aria-label="nová akce"><button class="btn sec" data-act="akce">přidat</button></div>
      </section>
      <section class="box">
        <h2>kategorie a klíčová slova</h2>
        <p class="sub">podle těchhle slov appka navrhuje kategorii. když kategorii při ukládání změníš, appka si to zapamatuje.</p>
        <table class="sum">${cats.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td class="kw">${esc((c.keywords || []).join(", "))}${(c.learned || []).length ? `<br><em>naučeno: ${esc(c.learned.join(", "))}</em>` : ""}</td></tr>`).join("")}</table>
      </section>
      <section class="box">
        <h2>zkušební data</h2>
        <button class="btn sec" data-act="reset">vrátit zkušební data na začátek</button>
      </section>
      <p class="sub center">gg doklady · verze <span id="ver"></span></p>
    </main>`;
  document.getElementById("ver").textContent = window.GG_VERSION || "";
  $view.onclick = async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "people") { await store.setPeople(document.getElementById("people").value.split("\n")); toast("jména uložena"); }
    if (act === "akce") { await store.addAkce(document.getElementById("newakce").value); viewNastaveni(); }
    if (act === "reset") { store.reset(); toast("zkušební data obnovena"); viewNastaveni(); }
  };
}

// ---------- navigace ----------

async function route() {
  const [, page = "", arg = ""] = location.hash.split("/");
  const cur = monthOf(f.today());
  const valid = (m) => (/^\d{4}-\d{2}$/.test(m) ? m : cur);
  closeMenu();
  window.scrollTo(0, 0);
  document.querySelectorAll("#menu a").forEach((a) => a.classList.toggle("on", a.dataset.page === (page || "doklady")));
  switch (page) {
    case "novy": return viewNovy();
    case "hotovo": return viewHotovo();
    case "doklad": return viewDoklad(decodeURIComponent(arg));
    case "prijmy": return viewPrijmy(valid(arg));
    case "prijem": return viewPrijem(valid(arg));
    case "vyrovnani": return viewVyrovnani();
    case "nastaveni": return viewNastaveni();
    default: return viewDoklady(valid(arg));
  }
}

function openMenu() { document.body.classList.add("menu-open"); }
function closeMenu() { document.body.classList.remove("menu-open"); }

document.getElementById("menu-btn").onclick = () =>
  document.body.classList.contains("menu-open") ? closeMenu() : openMenu();
document.getElementById("scrim").onclick = closeMenu;

// výběr souborů a fotoaparát
const cam = document.getElementById("camera");
const pick = document.getElementById("pick");
function onFiles(e) {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  if (state.pendingFor.startsWith("soubor:")) {
    const id = state.pendingFor.slice(7);
    state.pendingFor = "doklad";
    files.forEach((x) => addFileTo(id, x));
    return;
  }
  state.pending = files;
  state.pendingFor = "doklad";
  if (location.hash === "#/novy") route(); else location.hash = "#/novy";
}
cam.onchange = onFiles;
pick.onchange = onFiles;
document.addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "camera") { state.pendingFor = "doklad"; cam.click(); }
  if (act === "pick") { state.pendingFor = "doklad"; pick.click(); }
});

window.addEventListener("hashchange", route);
route();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js");
}
