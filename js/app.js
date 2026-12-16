// gg doklady – hlavní soubor appky (obrazovky a navigace).
import * as f from "./format.js";
import {
  duplicateNumbers, extensionOf, fileName, findDuplicates, searchDoklady, incomeFileName, monthOf,
  daysUntil, debts, dueText, monthTotals, mostCommonAkce, numberGaps, unpaidFileName, parseAmount, settlement, settlementTotals, suggest,
} from "./logic.js";
import { FALLBACK_CATEGORY } from "./defaults.js";
import { findPaymentQR, pdfPreview } from "./qr.js";
import { editPhoto, imagesToPdf } from "./photo.js";
import { kontrolaLine, otherPaymentActions, pendingPayments, showSheet, viewKontrola, viewVyber, viewZapujcka, viewZapujckaNova, viewZapujcky, viewZapujckyImport } from "./views-extra.js";
import { personMatch } from "./sheet-logic.js";
import { chooseMonthFolders, googleSection, googleStarted, handleGoogleClick, viewConnect, viewSladit } from "./views-google.js";
import { isConnected } from "./google.js";
import { $view, DEMO, ICON, NEW, esc, setStore, showWarnings, focusNew, h, makeThumb, monthSwitch, newItemRow, state, store, suggestionLabel, toast, uhradaText } from "./ui.js";

// ---------- obrazovky ----------

function plusDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

async function viewDoklady(month) {
  const [all, faktury] = await Promise.all([store.doklady(month), store.faktury()]);
  const list = all.filter((d) => !d.mimo);
  const mimo = all.filter((d) => d.mimo);
  const waiting = await pendingPayments(month);
  const t = monthTotals(list);
  const gaps = numberGaps(all);
  const dupNums = duplicateNumbers(all);
  const needsFile = (d) => d.typ !== "vyber" && d.typ !== "bez" && !d.fromSheet && !(d.files || []).length;
  const noFile = list.filter(needsFile);
  const shown = list.filter((d) =>
    state.filter === "karta" ? d.uhrada !== "pokladna"
      : state.filter === "pokladna" ? d.uhrada === "pokladna"
        : state.filter === "bez" ? needsFile(d) : true);

  const byCat = new Map();
  for (const d of list) byCat.set(d.kategorie || FALLBACK_CATEGORY, (byCat.get(d.kategorie || FALLBACK_CATEGORY) || 0) + Number(d.kolik));

  $view.innerHTML = h`
    <main>
      ${monthSwitch(month, "doklady")}
      <input id="q" type="search" class="search" placeholder="hledat ve všech dokladech (název, částka, aktivita…)" aria-label="hledat v dokladech" autocomplete="off" value="${esc(state.q || "")}">
      <div id="q-res" hidden></div>
      <div id="month-body">
      <div class="summary">
        <div class="total num">${f.kc(t.celkem)} <small>· ${f.plural(list.length, "doklad", "doklady", "dokladů")}</small></div>
        <div class="split">
          <span><span class="dot karta"></span>karta <b class="num">${f.kc(t.karta)}</b></span>
          <span><span class="dot pokladna"></span>pokladna <b class="num">${f.kc(t.pokladna)}</b></span>
        </div>
      </div>
      ${fakturyHtml(faktury)}
      ${await kontrolaLine(month)}
      ${gaps.length ? `<p class="alert"><span class="dot pend"></span>v číslování chybí ${gaps.join(", ")}</p>` : ""}
      ${dupNums.length ? `<p class="alert err"><span class="dot karta"></span>stejné číslo má víc dokladů: ${dupNums.join(", ")}</p>` : ""}
      ${waiting.length ? h`<h2 class="section-h"><span class="dot pend"></span>čeká na doklad · ${waiting.length}</h2>
        <div class="list mb">${waiting.map((tx) => h`<div class="row">
          <div class="t"><div class="name">${esc(tx.name || "platba kartou")}</div>
            <div class="meta">${f.dateShort(tx.date)} · z výpisu z banky</div>
            <div class="acts">
              <button class="chip on" data-pay="${esc(tx.id)}" data-how="camera">${ICON.camera}vyfotit doklad</button>
              <button class="chip" data-pay="${esc(tx.id)}" data-how="pick">soubor</button>
              <button class="chip" data-pay="${esc(tx.id)}" data-how="later">zapsat, doklad dodám</button>
              <button class="chip" data-pay="${esc(tx.id)}" data-how="other">jiné…</button>
            </div></div>
          <div class="r">${f.kc(Math.abs(tx.amount))}</div></div>`).join("")}</div>` : ""}
      <div class="seg-filter" role="tablist">
        ${[["vse", "vše"], ["karta", "karta"], ["pokladna", "pokladna"], ["bez", `bez souboru${noFile.length ? " · " + noFile.length : ""}`]]
          .map(([k, l]) => `<button role="tab" aria-selected="${state.filter === k}" class="${state.filter === k ? "on" : ""}" data-filter="${k}">${l}</button>`).join("")}
      </div>
      ${shown.length ? `<div class="list">${shown.map((d) => h`
        <a class="row" href="#/doklad/${esc(d.id)}">
          <span class="no">${d.num ?? "–"}</span>
          <div class="t">
            <div class="name">${esc(d.co)}</div>
            <div class="meta">${f.dateShort(d.kdy)} · ${uhradaText(d)}${d.typ === "vyber" ? ` <span class="pill">výběr hotovosti</span>` : d.typ === "bez" ? ` <span class="pill">bez dokladu</span>` : needsFile(d) ? ` <span class="pill warn">chybí soubor</span>` : ""}</div>
          </div>
          <div class="r">${f.kc(d.kolik)}${d.eur ? `<small>${f.eur(d.eur)}</small>` : ""}</div>
        </a>`).join("")}</div>`
        : `<div class="empty">zatím tu nic není.<br>vyfoť první účtenku a ať to máme z krku.</div>`}
      ${mimo.length ? h`<h2 class="section-h mt">mimo součet v tabulce · ${f.kc(mimo.reduce((a, d) => a + Number(d.kolik), 0))}</h2>
        <p class="muted small">tyhle řádky v listu jsou, ale „Celkem“ je nesčítá (třeba osobní náklady). do součtu měsíce je nepočítám.</p>
        <div class="list">${mimo.map((d) => h`<a class="row" href="#/doklad/${esc(d.id)}">
          <span class="no">${d.num ?? "–"}</span>
          <div class="t"><div class="name">${esc(d.co)}</div><div class="meta">${f.dateShort(d.kdy)} · ${uhradaText(d)}</div></div>
          <div class="r">${f.kc(d.kolik)}</div></a>`).join("")}</div>` : ""}
      ${list.length ? h`<details class="card mt"><summary>podle kategorií</summary>
        <table class="kvlist">${[...byCat].sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${f.kc(v)}</td></tr>`).join("")}</table>
      </details>` : ""}
      </div>
    </main>
    <div class="cta">
      <button class="btn" data-act="camera">${ICON.camera}vyfotit doklad</button>
      <button class="btn sec fit" data-act="more" aria-label="další možnosti">${ICON.plus}</button>
    </div>`;

  $view.onclick = (e) => {
    const pay = e.target.closest("[data-pay]");
    if (pay) {
      const tx = waiting.find((x) => x.id === pay.dataset.pay);
      if (!tx) return;
      if (pay.dataset.how === "other") return otherPaymentActions(tx, () => viewDoklady(month));
      state.prefill = { co: tx.name, kolik: Math.abs(tx.amount), kdy: tx.date, vs: tx.vs, back: `#/doklady/${month}` };
      state.pendingFor = "doklad";
      if (pay.dataset.how === "later") { state.pending = []; location.hash = "#/novy"; return; }
      document.getElementById(pay.dataset.how === "camera" ? "camera" : "pick").click();
      return;
    }
    if (e.target.closest("[data-act=more]")) {
      showSheet([
        { label: "nahrát soubor (pdf, fotka)", act: () => { state.pendingFor = "doklad"; document.getElementById("pick").click(); } },
        { label: "doklad bez souboru", act: () => { state.prefill = { kdy: f.today() }; location.hash = "#/novy"; } },
        { label: "výběr hotovosti z karty", act: () => (location.hash = `#/vyber/${month}`) },
        { label: "příjem", act: () => (location.hash = `#/prijem/${month}`) },
        { label: "zápůjčka od společníka", act: () => (location.hash = "#/zapujcka/nova") },
        { label: "kontrola s výpisem z banky", act: () => (location.hash = `#/kontrola/${month}`) },
      ]);
      return;
    }
    const b = e.target.closest("[data-filter]");
    if (b) { state.filter = b.dataset.filter; viewDoklady(month); }
  };
  let timer = null;
  $view.oninput = (e) => {
    if (e.target.id !== "q") return;
    clearTimeout(timer);
    timer = setTimeout(() => showSearch(e.target.value), 200);
  };
  if (state.q) showSearch(state.q);
}

/** Hledání ve všech dokladech (appka i řádky z tabulky): název, částka, kategorie, aktivita, poznámka. */
let searchCache = null;
async function showSearch(q) {
  state.q = q;
  const res = document.getElementById("q-res"), body = document.getElementById("month-body");
  if (!res) return;
  const query = q.trim();
  if (query.length < 2) { res.hidden = true; body.hidden = false; return; }
  if (!searchCache || Date.now() - searchCache.at > 60_000) {
    res.hidden = false; body.hidden = true;
    res.innerHTML = `<p class="muted">hledám…</p>`;
    searchCache = { at: Date.now(), list: await store.allMonthDoklady() };
  }
  if (state.q !== q) return;
  const hits = searchDoklady(searchCache.list, query).slice(0, 60);
  res.hidden = false; body.hidden = true;
  res.innerHTML = hits.length ? h`<p class="muted small">${f.plural(hits.length, "výsledek", "výsledky", "výsledků")}${hits.length === 60 ? " (prvních 60)" : ""}</p>
    <div class="list">${hits.map((d) => h`<a class="row" href="#/doklad/${esc(d.id)}">
      <span class="no">${d.num ?? "–"}</span>
      <div class="t"><div class="name">${esc(d.co)}</div>
        <div class="meta">${f.monthLabel(d.month)} · ${f.dateShort(d.kdy)}${d.akce ? " · " + esc(d.akce) : ""}${d.kategorie ? " · " + esc(d.kategorie) : ""}</div></div>
      <div class="r">${f.kc(d.kolik)}</div></a>`).join("")}</div>`
    : `<div class="empty">nic jsem nenašel.</div>`;
}

async function viewNovy() {
  const pre = state.prefill;
  if (!state.pending.length && !pre) {
    location.hash = "#/doklady";
    return;
  }
  const files = [...state.pending];
  let [cats, akce, people, all] = await Promise.all([store.categories(), store.akce(), store.people(), store.allDoklady()]);
  const histCat = all.map((d) => ({ co: d.co, value: d.kategorie }));
  const histAkce = all.map((d) => ({ co: d.co, value: d.akce }));

  const form = {
    co: pre?.co || "", kolik: pre?.kolik ? f.amountInput(pre.kolik) : "", eur: "", kdy: pre?.kdy || f.today(), vs: pre?.vs || "", uhrada: "karta", platil: people[0] || "", pozn: "",
    kategorie: FALLBACK_CATEGORY, katReason: null, katTouched: false,
    akce: "", akceReason: null, akceTouched: false,
    addingKat: false, addingAkce: false,
    num: await (store.numberForDate ? store.numberForDate(monthOf(pre?.kdy || f.today()), pre?.kdy || f.today()) : store.nextNumber(monthOf(pre?.kdy || f.today()))), numTouched: false,
    suffixes: files.map((_, i) => (i === 0 ? "" : `str ${i + 1}`)),
    confirmDup: false,
    qr: null, qrState: null, // null | "hledám" | "nic"
    merge: true, // víc fotek spojit do jednoho PDF
    zaplaceno: true, payTouched: false, // false = faktura k zaplacení (splatnost později)
    splatnost: pre?.splatnost || plusDays(f.today(), 14),
  };

  let previewUrl = null;
  function updatePreview() {
    if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    const firstImg = files.find((x) => x.type.startsWith("image/"));
    previewUrl = firstImg ? URL.createObjectURL(firstImg) : null;
    const pdf = !firstImg && files.find((x) => x.type === "application/pdf");
    if (pdf) {
      pdfPreview(pdf).then((url) => {
        if (!url || previewUrl) return;
        previewUrl = url;
        const box = document.querySelector(".preview");
        if (box) box.innerHTML = `<img src="${url}" alt="náhled dokladu">`;
      });
    }
  }
  updatePreview();

  // soubor jde přidat i dodatečně (např. doklad založený z výpisu)
  const localPick = document.createElement("input");
  localPick.type = "file";
  localPick.multiple = true;
  localPick.onchange = async () => {
    readForm();
    const fromCamera = localPick.dataset.mode === "camera";
    for (let x of localPick.files) {
      if (fromCamera && x.type.startsWith("image/")) x = await editPhoto(x);
      files.push(x);
      form.suffixes.push(files.length === 1 ? "" : `str ${files.length}`);
    }
    localPick.value = "";
    updatePreview();
    render();
    scanQR();
  };

  // QR Platba: doplní částku a VS, pokud je uživatel ještě nevyplnil
  async function scanQR() {
    if (!files.length || form.qr) return;
    form.qrState = "hledám";
    readFormSafe();
    render();
    const qr = await findPaymentQR(files[0]);
    if (!document.getElementById("f")) return; // uživatel mezitím odešel
    readForm();
    form.qrState = qr ? null : "nic";
    if (qr) {
      form.qr = qr;
      if (qr.vs) form.vs = qr.vs;
      if (qr.dueDate) {
        form.splatnost = qr.dueDate;
        // faktura z Gmailu se splatností v budoucnu: nejspíš ještě není zaplacená
        if (pre?.fromGmail && !form.payTouched && qr.dueDate >= f.today()) form.zaplaceno = false;
      }
      if (qr.amount != null) {
        if (qr.currency === "CZK" && !parseAmount(form.kolik)) form.kolik = f.amountInput(qr.amount);
        if (qr.currency === "EUR" && !parseAmount(form.eur)) form.eur = f.amountInput(qr.amount);
      }
    }
    const active = document.activeElement?.id;
    render();
    if (active) document.getElementById(active)?.focus();
  }
  function readFormSafe() { if (document.getElementById("f")) readForm(); }

  async function recompute() {
    const month = monthOf(form.kdy);
    if (!form.numTouched) form.num = await (store.numberForDate ? store.numberForDate(month, form.kdy) : store.nextNumber(month));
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

  function mergeable() {
    return files.length > 1 && files.every((x) => x.type.startsWith("image/"));
  }

  function unpaidNames() {
    if (!files.length) return [];
    if (mergeable() && form.merge) return [unpaidFileName(form.splatnost, form.co || "faktura", "pdf")];
    return files.map((x, i) => unpaidFileName(form.splatnost, form.co || "faktura", extensionOf(x.name, x.type), form.suffixes[i]));
  }

  async function saveUnpaid() {
    const warn = document.getElementById("warn");
    const kolik = parseAmount(form.kolik);
    const problems = [];
    if (!form.co.trim()) problems.push("vyplň, co to je");
    if (kolik == null || kolik <= 0) problems.push("vyplň částku v Kč");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.splatnost || "")) problems.push("vyplň splatnost");
    if (problems.length) {
      warn.innerHTML = `<div class="msg err">${problems.join("<br>")}</div>`;
      warn.scrollIntoView({ block: "center" });
      return;
    }
    if (!form.confirmDup) {
      const cand = { kolik, kdy: form.splatnost, co: form.co, sizes: files.map((x) => x.size) };
      const dups = [...findDuplicates(await store.faktury(), cand), ...findDuplicates(await store.allDoklady(), { ...cand, kdy: null })];
      if (dups.length) {
        warn.innerHTML = `<div class="msg warn">${dupText(dups)}<br>když je to v pořádku, klepni na uložit ještě jednou.</div>`;
        warn.scrollIntoView({ block: "center" });
        form.confirmDup = true;
        return;
      }
    }
    let saveFiles = files;
    if (mergeable() && form.merge) {
      document.querySelector("[data-act=save]").textContent = "spojuju fotky…";
      saveFiles = [await imagesToPdf(files, unpaidFileName(form.splatnost, form.co, "pdf"))];
    }
    document.querySelector("[data-act=save]").textContent = store.mode === "demo" ? "ukládám…" : "nahrávám na disk…";
    const merged = saveFiles !== files;
    const fileRecs = await Promise.all(saveFiles.map(async (x, i) => ({
      name: unpaidFileName(form.splatnost, form.co.trim(), extensionOf(x.name, x.type), merged ? "" : form.suffixes[i]),
      suffix: merged ? "" : form.suffixes[i] || "",
      mime: x.type, size: x.size, thumb: await makeThumb(x),
    })));
    const rec = await store.addFaktura({
      co: form.co.trim(), kolik, eur: parseAmount(form.eur), splatnost: form.splatnost, prijato: f.today(),
      pozn: form.pozn.trim(), kategorie: form.kategorie, akce: form.akce || null, vs: form.vs || null,
      qr: form.qr ? { ...form.qr } : null, files: fileRecs, blobs: saveFiles,
      ...(form.osobni ? { osobni: true } : {}),
    }).catch((err) => {
      warn.innerHTML = `<div class="msg err">uložení se nepovedlo: ${esc(err.message)}</div>`;
      document.querySelector("[data-act=save]").textContent = "zkusit znovu";
      return null;
    });
    if (!rec) return;
    showWarnings();
    if (form.katTouched) await store.learnCategory(rec.co, rec.kategorie);
    if (form.akceTouched && rec.akce) await store.learnAkce(rec.co, rec.akce);
    if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    state.pending = [];
    state.lastSaved = { faktura: rec, back: pre?.back || null };
    state.prefill = null;
    location.hash = "#/hotovo";
  }

  function render() {
    const month = monthOf(form.kdy);
    const folder = form.uhrada === "pokladna" ? "Pokladna" : "Karta";
    const merging = mergeable() && form.merge;
    const names = merging ? [fileName(month, form.num, "pdf", "", form.kdy)] : files.map((x, i) => fileName(month, form.num, extensionOf(x.name, x.type), form.suffixes[i], form.kdy));
    $view.innerHTML = h`
      <main class="nopad-b">
        <button type="button" class="back plain" data-act="cancel">${ICON.left}zpět</button>
        <h1 class="title">nový doklad</h1>
      </main>
      <div class="preview">${previewUrl ? `<img src="${previewUrl}" alt="náhled dokladu">` : files.length ? `<div class="file"><b>${esc(extensionOf(files[0].name, files[0].type))}</b>${esc(files[0].name)}</div>` : `<div class="file">${pre?.bez ? "bez dokladu (dokladem je výpis z banky)" : "zatím bez souboru, doklad můžeš přidat i později"}<div class="hrow center mt"><button type="button" class="btn small" data-act="nf-camera">${ICON.camera}vyfotit</button><button type="button" class="btn sec small" data-act="nf-pick">${ICON.upload}soubor</button></div></div>`}</div>
      ${files.length ? h`<div class="hrow wrap pv-tools">
        ${files[0].type.startsWith("image/") ? `<button type="button" class="chip" data-act="nf-edit">oříznout a srovnat</button>` : ""}
        <button type="button" class="chip" data-act="nf-camera">${files.every((x) => x.type.startsWith("image/")) ? "+ vyfotit další stránku" : "+ vyfotit další"}</button>
        <button type="button" class="chip" data-act="nf-pick">+ soubor</button>
        ${files.length > 1 ? `<span class="muted small">${f.plural(files.length, "soubor", "soubory", "souborů")}</span>` : ""}
      </div>` : ""}
      <main>
        ${form.qr ? `<p class="msg qr"><span class="dot pokladna"></span>z QR platby: ${form.qr.amount != null ? `<b>${form.qr.currency === "CZK" ? f.kc(form.qr.amount) : f.eur(form.qr.amount)}</b>` : ""}${form.qr.vs ? ` · VS ${esc(form.qr.vs)}` : ""}${form.qr.dueDate ? ` · splatnost ${f.dateShort(form.qr.dueDate)}` : ""}</p>`
          : form.qrState === "hledám" ? `<p class="msg qr muted">hledám QR platbu…</p>` : ""}
        ${form.zaplaceno ? `<p class="target">doklad č. <b>${form.num}</b> · ${f.monthLabel(month)} / ${folder.toLowerCase()}<br>${names.map((n) => `<code>${esc(n)}</code>`).join(" ")}</p>`
          : `<p class="target">k zaplacení · číslo dostane až po zaplacení (podle data zaplacení)<br>${unpaidNames().map((n) => `<code>${esc(n)}</code>`).join(" ")}</p>`}
        <form id="f" novalidate>
          <div class="field"><span class="lbl">je zaplaceno?</span>
            <div class="choice">
              <button type="button" class="${form.zaplaceno ? "on" : ""}" data-zaplaceno="1">zaplaceno</button>
              <button type="button" class="${form.zaplaceno ? "" : "on"}" data-zaplaceno="0"><span class="dot pend"></span>k zaplacení</button>
            </div>
          </div>
          <div class="field"><label for="co">co</label><input id="co" name="co" value="${esc(form.co)}" placeholder="např. Shoptet předplatné" autocomplete="off" required></div>
          <div class="row2">
            <div class="field"><label for="kolik">kolik (Kč)</label><input id="kolik" name="kolik" inputmode="decimal" value="${esc(form.kolik)}" placeholder="0,00" required></div>
            <div class="field"><label for="eur">EUR</label><input id="eur" name="eur" inputmode="decimal" value="${esc(form.eur)}" placeholder="nepovinné"></div>
          </div>
          ${form.zaplaceno ? "" : h`<div class="field"><label for="splatnost">splatnost</label><input id="splatnost" name="splatnost" type="date" value="${esc(form.splatnost)}" required>
            <p class="muted small">až ji zaplatíš, klepni u ní na „zaplaceno“. pak dostane číslo a zapíše se do měsíce.</p></div>`}
          <div class="row2" ${form.zaplaceno ? "" : "hidden"}>
            <div class="field"><label for="kdy">kdy</label><input id="kdy" name="kdy" type="date" value="${esc(form.kdy)}" required></div>
            <div class="field"><label for="num">č. dokladu (podle data)</label><input id="num" name="num" type="number" readonly tabindex="-1" value="${form.num}"></div>
          </div>
          <div class="field" ${form.zaplaceno ? "" : "hidden"}><span class="lbl">úhrada</span>
            <div class="choice">
              <button type="button" class="${form.uhrada === "karta" ? "on" : ""}" data-uhrada="karta"><span class="dot karta"></span>firemní karta</button>
              <button type="button" class="${form.uhrada === "pokladna" ? "on" : ""}" data-uhrada="pokladna"><span class="dot pokladna"></span>pokladna</button>
            </div>
          </div>
          <div class="field"><span class="lbl">patří firmě?</span>
            <div class="choice">
              <button type="button" class="${form.osobni ? "" : "on"}" data-osobni="0">firemní</button>
              <button type="button" class="${form.osobni ? "on" : ""}" data-osobni="1">osobní / mimo firmu</button>
            </div>
            ${form.osobni ? `<p class="muted small">${form.zaplaceno ? "zapíšu ho" : "po zaplacení ho zapíšu"} do listu pod firemní řádky, mimo součet Celkem.</p>` : ""}
          </div>
          ${form.uhrada === "pokladna" && form.zaplaceno ? h`<div class="field"><span class="lbl">kdo platil ze svého</span>
            <div class="choice">${people.map((p) => `<button type="button" class="${form.platil === p ? "on" : ""}" data-platil="${esc(p)}">${esc(p)}</button>`).join("")}</div>
          </div>` : ""}
          <div class="field"><label for="kategorie">kategorie${form.katTouched ? "" : suggestionLabel(form.katReason)}</label>
            <select id="kategorie" name="kategorie">${cats.map((c) => `<option ${c.name === form.kategorie ? "selected" : ""}>${esc(c.name)}</option>`).join("")}<option value="${NEW}">+ nová kategorie…</option></select>
            ${form.addingKat ? newItemRow("kat", "název nové kategorie") : ""}</div>
          <div class="field"><label for="akce">aktivita${form.akceTouched ? "" : suggestionLabel(form.akceReason)}</label>
            <select id="akce" name="akce"><option value="">bez aktivity</option>${akce.map((a) => `<option ${a.name === form.akce ? "selected" : ""}>${esc(a.name)}</option>`).join("")}<option value="${NEW}">+ nová aktivita…</option></select>
            ${form.addingAkce ? newItemRow("akce", "např. Giro d’Italia 2027") : ""}</div>
          <div class="field"><label for="pozn">poznámka</label><input id="pozn" name="pozn" value="${esc(form.pozn)}" placeholder="nepovinné" autocomplete="off"></div>
          ${mergeable() ? h`<div class="field"><span class="lbl">víc fotek</span><div class="choice">
            <button type="button" class="${form.merge ? "on" : ""}" data-merge="1">spojit do jednoho pdf</button>
            <button type="button" class="${form.merge ? "" : "on"}" data-merge="0">nechat zvlášť</button></div></div>` : ""}
          ${files.length > 1 && !merging ? h`<div class="field"><span class="lbl">další soubory ke stejnému dokladu (dovětek v názvu)</span>
            ${files.slice(1).map((x, i) => `<input class="suffix" data-i="${i + 1}" value="${esc(form.suffixes[i + 1])}" aria-label="dovětek pro ${esc(x.name)}">`).join("")}
          </div>` : ""}
          <div id="warn"></div>
        </form>
      </main>
      <div class="cta">
        <button class="btn ghost" data-act="cancel">zrušit</button>
        <button class="btn" data-act="save">${store.mode === "demo" ? "uložit (zkušebně)" : "uložit"}</button>
      </div>`;
  }

  // Aktualizuje návrhy bez překreslení formuláře (ať při psaní nezmizí klávesnice).
  function refresh() {
    const el = (id) => document.getElementById(id);
    el("kategorie").value = form.kategorie;
    el("akce").value = form.akce || "";
    el("num").value = form.num;
    el("kategorie").previousElementSibling.innerHTML = "kategorie" + (form.katTouched ? "" : suggestionLabel(form.katReason));
    el("akce").previousElementSibling.innerHTML = "aktivita" + (form.akceTouched ? "" : suggestionLabel(form.akceReason));
  }

  function readForm() {
    const el = (id) => document.getElementById(id);
    form.co = el("co").value;
    form.kolik = el("kolik").value;
    form.eur = el("eur").value;
    form.kdy = el("kdy").value || f.today();
    if (el("splatnost")) form.splatnost = el("splatnost").value || form.splatnost;
    form.pozn = el("pozn").value;
    document.querySelectorAll(".suffix").forEach((i) => (form.suffixes[Number(i.dataset.i)] = i.value));
  }

  async function save() {
    readForm();
    if (!form.zaplaceno) return saveUnpaid();
    const warn = document.getElementById("warn");
    const kolik = parseAmount(form.kolik);
    const eurVal = parseAmount(form.eur);
    const problems = [];
    if (!form.co.trim()) problems.push("vyplň, co to je");
    if (kolik == null || kolik <= 0) problems.push("vyplň částku v Kč");
    if (!Number.isInteger(Number(form.num)) || Number(form.num) < 1) problems.push("číslo dokladu musí být celé číslo od 1");
    if (form.uhrada === "pokladna" && !form.platil) problems.push("vyber, kdo platil");
    if (problems.length) {
      warn.innerHTML = `<div class="msg err">${problems.join("<br>")}</div>`;
      warn.scrollIntoView({ block: "center" });
      return;
    }
    const month = monthOf(form.kdy);
    const inMonth = await store.doklady(month);
    if (!form.confirmDup) {
      const cand = { kolik, kdy: form.kdy, co: form.co, sizes: files.map((x) => x.size) };
      const dups = [...findDuplicates(await store.allDoklady(), cand), ...findDuplicates((await store.faktury()).filter((x) => x.id !== pre?.faktura), cand)];
      if (dups.length) {
        warn.innerHTML = `<div class="msg warn">${dupText(dups)}<br>když je to v pořádku, klepni na uložit ještě jednou.</div>`;
        warn.scrollIntoView({ block: "center" });
        form.confirmDup = true;
        return;
      }
    }
    const folder = form.uhrada === "pokladna" ? "Pokladna" : "Karta";
    if (store.hasMonthFolders && !store.hasMonthFolders(month) && !(await chooseMonthFolders(month))) return;
    // uloží se s dalším volným číslem, appka hned potom doklady měsíce seřadí podle data (a přečísluje)
    const saveNum = await store.nextNumber(month);
    let saveFiles = files;
    if (mergeable() && form.merge) {
      document.querySelector("[data-act=save]").textContent = "spojuju fotky…";
      saveFiles = [await imagesToPdf(files, fileName(month, saveNum, "pdf", "", form.kdy))];
    }
    document.querySelector("[data-act=save]").textContent = store.mode === "demo" ? "ukládám…" : "nahrávám na disk…";
    const fileRecs = await Promise.all(saveFiles.map(async (x, i) => ({
      name: fileName(month, saveNum, extensionOf(x.name, x.type), form.suffixes[i], form.kdy),
      mime: x.type,
      size: x.size,
      thumb: await makeThumb(x),
    })));
    const rec = await store.addDoklad({
      num: saveNum, co: form.co.trim(), kolik, eur: eurVal, kdy: form.kdy,
      uhrada: form.uhrada, platil: form.uhrada === "pokladna" ? form.platil : null,
      pozn: form.pozn.trim(), kategorie: form.kategorie, akce: form.akce || null, files: fileRecs, vs: form.vs || null,
      ...(form.osobni ? { osobni: true, mimo: true } : {}),
      ...(pre?.bez && !saveFiles.length ? { typ: "bez" } : {}),
      blobs: saveFiles,
    }).catch((err) => {
      warn.innerHTML = `<div class="msg err">uložení se nepovedlo: ${esc(err.message)}</div>`;
      document.querySelector("[data-act=save]").textContent = "zkusit znovu";
      return null;
    });
    if (!rec) return;
    if (pre?.unresolve) await store.resolve(pre.unresolve, null).catch(() => {});
    showWarnings();
    if (form.katTouched) await store.learnCategory(rec.co, rec.kategorie);
    if (form.akceTouched && rec.akce) await store.learnAkce(rec.co, rec.akce);
    if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    state.pending = [];
    state.lastSaved = { rec, folder, back: pre?.back || null };
    state.prefill = null;
    location.hash = "#/hotovo";
  }

  async function addNew(kind) {
    readForm();
    const input = document.getElementById(`new-${kind}`);
    if (kind === "kat") {
      const name = await store.addCategory(input.value);
      if (!name) return input.focus();
      cats = await store.categories(); // nový seznam, jinak by se nová kategorie v nabídce neukázala
      form.kategorie = name; form.katTouched = true; form.addingKat = false;
      toast(`kategorie „${name}“ přidaná`);
    } else {
      const name = await store.addAkce(input.value);
      if (!name) return input.focus();
      akce = await store.akce();
      form.akce = name; form.akceTouched = true; form.addingAkce = false;
      toast(`aktivita „${name}“ přidaná`);
    }
    render();
  }

  $view.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.id?.startsWith("new-")) { e.preventDefault(); addNew(e.target.id.slice(4)); }
  };

  await recompute();
  render();
  scanQR();

  let timer;
  $view.oninput = (e) => {
    if (e.target.id === "co") {
      clearTimeout(timer);
      timer = setTimeout(async () => { if (!document.getElementById("f")) return; readForm(); await recompute(); if (document.getElementById("f")) refresh(); }, 400);
    }
    if (e.target.id === "num") { form.num = e.target.value; form.numTouched = true; }
  };
  $view.onchange = async (e) => {
    const id = e.target.id;
    if (id === "kategorie") {
      readForm();
      if (e.target.value === NEW) { form.addingKat = true; render(); focusNew("kat"); return; }
      form.kategorie = e.target.value; form.katTouched = true; form.addingKat = false; render();
    }
    if (id === "akce") {
      readForm();
      if (e.target.value === NEW) { form.addingAkce = true; render(); focusNew("akce"); return; }
      form.akce = e.target.value; form.akceTouched = true; form.addingAkce = false; render();
    }
    if (id === "kdy") { readForm(); form.confirmDup = false; await recompute(); render(); }
    if (id === "kolik") form.confirmDup = false;
  };
  $view.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.uhrada) { readForm(); form.uhrada = b.dataset.uhrada; render(); }
    if (b.dataset.osobni) { readForm(); form.osobni = b.dataset.osobni === "1"; render(); }
    if (b.dataset.zaplaceno) { readForm(); form.zaplaceno = b.dataset.zaplaceno === "1"; form.payTouched = true; render(); }
    if (b.dataset.platil) { readForm(); form.platil = b.dataset.platil; render(); }
    if (b.dataset.act === "save") save();
    if (b.dataset.merge) { readForm(); form.merge = b.dataset.merge === "1"; render(); }
    if (b.dataset.act === "nf-edit") {
      readForm();
      editPhoto(files[0]).then((x) => { files[0] = x; updatePreview(); render(); });
    }
    if (b.dataset.act === "nf-camera") { localPick.accept = "image/*"; localPick.setAttribute("capture", "environment"); localPick.dataset.mode = "camera"; localPick.click(); }
    if (b.dataset.act === "nf-pick") { localPick.accept = "image/*,application/pdf"; localPick.removeAttribute("capture"); localPick.dataset.mode = "pick"; localPick.click(); }
    if (b.dataset.act === "new-kat") addNew("kat");
    if (b.dataset.act === "new-akce") addNew("akce");
    if (b.dataset.act === "cancel-kat") { readForm(); form.addingKat = false; render(); }
    if (b.dataset.act === "cancel-akce") { readForm(); form.addingAkce = false; render(); }
    if (b.dataset.act === "cancel") { state.pending = []; state.prefill = null; history.length > 1 ? history.back() : (location.hash = "#/doklady"); }
  };
}

function viewHotovo() {
  const s = state.lastSaved;
  if (!s) { location.hash = "#/doklady"; return; }
  if (s.faktura) {
    const x = s.faktura;
    $view.innerHTML = h`
      <main class="done">
        <div class="check">${ICON.check}</div>
        <h1>uloženo k zaplacení</h1>
        <p><b>${esc(x.co)}</b> · <b class="num">${f.kc(x.kolik)}</b></p>
        <p>${dueText(daysUntil(x.splatnost, f.today()))} (splatnost ${f.date(x.splatnost)})<br>${(x.files || []).map((y) => esc(y.name)).join("<br>") || "bez souboru"}</p>
        <p class="muted small">uvidíš ji nahoře na přehledu. až ji zaplatíš, klepni na ni a dej „zaplaceno“.</p>
      </main>
      <div class="cta">
        <a class="btn sec" href="${s.back || "#/prehled"}">hotovo</a>
        <button class="btn" data-act="camera">${ICON.camera}další</button>
      </div>`;
    $view.onclick = null;
    return;
  }
  const { rec, folder } = s;
  $view.innerHTML = h`
    <main class="done">
      <div class="check">${ICON.check}</div>
      <h1>uloženo</h1>
      <p><b>${rec.num} · ${esc(rec.co)}</b> · <b class="num">${f.kc(rec.kolik)}</b></p>
      <p>${f.monthLabel(rec.month)} / ${folder.toLowerCase()}<br>${(rec.files || []).map((x) => esc(x.name)).join("<br>") || "bez souboru"}</p>
      ${store.mode === "demo" ? `<div class="msg warn">zkušební režim: nic se neposlalo na disk ani do tabulky, zůstalo to jen v tomhle telefonu.</div>` : ""}
    </main>
    <div class="cta">
      <a class="btn sec" href="${s.back || `#/doklady/${rec.month}`}">hotovo</a>
      <button class="btn" data-act="camera">${ICON.camera}další</button>
    </div>`;
  $view.onclick = null;
}

async function viewDoklad(id) {
  const d = await store.doklad(id);
  if (!d) { $view.innerHTML = `<main><div class="empty">tenhle doklad tu není.</div></main>`; return; }
  const folder = d.uhrada === "pokladna" ? "Pokladna" : "Karta";
  $view.innerHTML = h`
    <main>
      <a class="back" href="#/doklady/${d.month}">${ICON.left}${f.monthLabel(d.month)}</a>
      <h1 class="title"><span class="muted">${d.num ?? "–"}</span> ${esc(d.co)}</h1>
      <p class="big-amount num">${f.kc(d.kolik)}${d.eur ? `<small>${f.eur(d.eur)}</small>` : ""}</p>
      <div class="facts">
        <div><span>kdy</span><b>${f.date(d.kdy)}</b></div>
        <div><span>úhrada</span><b>${uhradaText(d)}</b></div>
        <div><span>kategorie</span><b>${esc(d.kategorie || "")}</b></div>
        <div><span>aktivita</span><b>${esc(d.akce || "bez aktivity")}</b></div>
        ${d.pozn ? `<div><span>poznámka</span><b>${esc(d.pozn)}</b></div>` : ""}
      </div>
      <h2 class="section-h">soubory · ${f.monthLabel(d.month)} / ${folder.toLowerCase()}</h2>
      ${(d.files || []).length ? `<ul class="files">${d.files.map((x, i) => `<li>${x.thumb ? `<img src="${x.thumb}" alt="">` : `<span class="ext">${esc(extensionOf(x.name, x.mime))}</span>`}<span>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>` : esc(x.name)}</span>${d.fromSheet || !store.removeFile ? "" : `<button class="chip" data-delfile="${i}">smazat</button>`}</li>`).join("")}</ul>`
        : `<p class="alert"><span class="dot pend"></span>k tomuhle dokladu zatím není soubor.</p>`}
      <div class="field mt"><label for="sfx">dovětek pro další soubor</label><input id="sfx" value="${(d.files || []).length ? "finální faktura" : ""}" placeholder="např. finální faktura"></div>
      ${d.fromSheet ? `<p class="muted small mt">tenhle řádek je jen v tabulce (zapsaný ručně). upravit nebo smazat ho jde tam.</p>`
        : store.deleteDoklad ? `<p class="mt hrow wrap"><a class="btn sec small" href="#/upravit/${esc(d.id)}">upravit</a><button class="btn ghost small" data-act="deldoklad">smazat doklad</button></p>` : ""}
    </main>
    <div class="cta"><button class="btn sec" data-act="addfile">${ICON.upload}přidat soubor k dokladu</button></div>`;
  $view.onclick = async (e) => {
    const del = e.target.closest("[data-act=deldoklad]");
    if (del) {
      if (del.dataset.sure !== "1") {
        del.dataset.sure = "1";
        del.textContent = "opravdu smazat? klepni znovu";
        toast("soubory půjdou do koše na Disku, řádek z tabulky zmizí a další doklady se přečíslují");
        return;
      }
      del.textContent = "mažu…";
      try { await store.deleteDoklad(d.id); } catch (err) { toast(err.message); return; }
      toast(`doklad ${d.num} smazaný`);
      showWarnings();
      location.hash = `#/doklady/${d.month}`;
      return;
    }
    const df = e.target.closest("[data-delfile]");
    if (df) {
      if (df.dataset.sure !== "1") { df.dataset.sure = "1"; df.textContent = "opravdu?"; return; }
      df.textContent = "mažu…";
      try { await store.removeFile(d.id, d.files[Number(df.dataset.delfile)].id ?? df.dataset.delfile); } catch (err) { toast(err.message); return; }
      toast("soubor je v koši na Disku");
      return viewDoklad(d.id);
    }
    if (e.target.closest("[data-act=addfile]")) {
      state.pendingFor = `soubor:${d.id}`;
      state.addSuffix = document.getElementById("sfx").value;
      document.getElementById("pick").click();
    }
  };
}

/** Faktura k zaplacení: detail, „zaplaceno“ (číslo podle data zaplacení) a smazání. */
async function viewFaktura(id) {
  const x = await store.faktura(id);
  if (!x) { $view.innerHTML = `<main><a class="back" href="#/prehled">${ICON.left}přehled</a><div class="empty">tahle faktura tu není.</div></main>`; return; }
  if (x.zaplaceno) { location.hash = x.doklad ? `#/doklad/${encodeURIComponent(x.doklad)}` : "#/prehled"; return; }
  const people = await store.people();
  const pay = { kdy: f.today(), uhrada: "karta", platil: people[0] || "" };
  const days = daysUntil(x.splatnost, f.today());
  function render() {
    $view.innerHTML = h`
    <main>
      <a class="back" href="#/prehled">${ICON.left}přehled</a>
      <h1 class="title">${esc(x.co)}</h1>
      <p class="big-amount num">${f.kc(x.kolik)}${x.eur ? `<small>${f.eur(x.eur)}</small>` : ""}</p>
      <p class="alert"><span class="dot pend"></span>${days <= 3 ? `<b>${dueText(days)}</b>` : dueText(days)}</p>
      <div class="facts">
        <div><span>splatnost</span><b>${f.date(x.splatnost)}</b></div>
        ${x.vs ? `<div><span>variabilní symbol</span><b>${esc(x.vs)}</b></div>` : ""}
        <div><span>kategorie</span><b>${esc(x.kategorie || "")}</b></div>
        <div><span>aktivita</span><b>${esc(x.akce || "bez aktivity")}</b></div>
        ${x.osobni ? `<div><span>patří</span><b>osobní / mimo firmu</b></div>` : ""}
        ${x.pozn ? `<div><span>poznámka</span><b>${esc(x.pozn)}</b></div>` : ""}
        ${x.prijato ? `<div><span>uloženo</span><b>${f.date(x.prijato)}</b></div>` : ""}
      </div>
      ${(x.files || []).length ? `<ul class="files">${x.files.map((y) => `<li>${y.thumb ? `<img src="${y.thumb}" alt="">` : `<span class="ext">${esc(extensionOf(y.name, y.mime))}</span>`}<span>${y.url ? `<a href="${esc(y.url)}" target="_blank" rel="noopener">${esc(y.name)}</a>` : esc(y.name)}</span></li>`).join("")}</ul>` : ""}
      <h2 class="block-h mt">zaplaceno?</h2>
      <form id="pay" novalidate>
        <div class="row2">
          <div class="field"><label for="pkdy">kdy jsi zaplatil</label><input id="pkdy" type="date" value="${pay.kdy}"></div>
          <div class="field"><label for="pkolik">kolik (Kč)</label><input id="pkolik" inputmode="decimal" value="${f.amountInput(x.kolik)}"></div>
        </div>
        <div class="field"><span class="lbl">úhrada</span>
          <div class="choice">
            <button type="button" class="${pay.uhrada === "karta" ? "on" : ""}" data-uhrada="karta"><span class="dot karta"></span>firemní karta</button>
            <button type="button" class="${pay.uhrada === "pokladna" ? "on" : ""}" data-uhrada="pokladna"><span class="dot pokladna"></span>pokladna</button>
          </div></div>
        ${pay.uhrada === "pokladna" ? `<div class="field"><span class="lbl">kdo platil ze svého</span><div class="choice">${people.map((p) => `<button type="button" class="${pay.platil === p ? "on" : ""}" data-platil="${esc(p)}">${esc(p)}</button>`).join("")}</div></div>` : ""}
        <p class="muted small">dostane číslo podle data zaplacení. když jsou v měsíci doklady appky s pozdějším datem, posunou se o jedno (soubory i čísla v tabulce).</p>
        <div id="warn"></div>
      </form>
      <p class="mt"><button class="btn ghost small" data-act="delfa">smazat (nahráno omylem)</button></p>
    </main>
    <div class="cta"><button class="btn" data-act="pay">zaplaceno, zapsat do tabulky</button></div>`;
  }
  const readPay = () => {
    pay.kdy = document.getElementById("pkdy").value || f.today();
    pay.kolik = parseAmount(document.getElementById("pkolik").value);
  };
  render();
  $view.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.uhrada) { readPay(); pay.uhrada = b.dataset.uhrada; render(); return; }
    if (b.dataset.platil) { readPay(); pay.platil = b.dataset.platil; render(); return; }
    if (b.dataset.act === "delfa") {
      if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "opravdu smazat? klepni znovu"; toast("soubor půjde do koše na Disku, v listu K zaplacení bude „smazáno“"); return; }
      b.textContent = "mažu…";
      try { await store.deleteFaktura(x.id); } catch (err) { toast(err.message); return; }
      showWarnings();
      toast("faktura smazaná");
      location.hash = "#/prehled";
      return;
    }
    if (b.dataset.act !== "pay") return;
    readPay();
    if (pay.kolik == null || pay.kolik <= 0) { document.getElementById("warn").innerHTML = `<div class="msg err">vyplň částku v Kč</div>`; return; }
    if (pay.uhrada === "pokladna" && !pay.platil) { document.getElementById("warn").innerHTML = `<div class="msg err">vyber, kdo platil</div>`; return; }
    const month = monthOf(pay.kdy);
    if (store.hasMonthFolders && !store.hasMonthFolders(month) && !(await chooseMonthFolders(month))) return;
    b.textContent = "zapisuju…";
    b.disabled = true;
    let res;
    try { res = await store.payFaktura(x.id, { ...pay }); }
    catch (err) {
      document.getElementById("warn").innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
      b.textContent = "zkusit znovu"; b.disabled = false;
      return;
    }
    showWarnings();
    const d = res.doklad;
    toast(`zaplaceno: doklad č. ${d.num}${res.moved.length ? ` · přečíslováno ${res.moved.map(([a, c]) => `${a}→${c}`).join(", ")}` : ""}`);
    location.hash = `#/doklad/${encodeURIComponent(d.id)}`;
  };
}

/** Úprava dokladu nahraného appkou: popis, částka, datum (ve stejném měsíci), úhrada, kategorie, akce, poznámka. */
async function viewUpravit(id) {
  const d = await store.doklad(id);
  if (!d || d.fromSheet) { location.hash = d ? `#/doklad/${encodeURIComponent(id)}` : "#/doklady"; return; }
  const [cats, akce, people] = await Promise.all([store.categories(), store.akce(), store.people()]);
  const form = { uhrada: d.uhrada === "pokladna" ? "pokladna" : "karta", platil: d.platil || people[0] || "" };
  const [y, m] = d.month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const catList = cats.some((c) => c.name === d.kategorie) || !d.kategorie ? cats : [{ name: d.kategorie }, ...cats];
  const akceList = !d.akce || akce.some((a) => a.name === d.akce) ? akce : [{ name: d.akce }, ...akce];
  const back = `#/doklad/${encodeURIComponent(d.id)}`;
  function render() {
    const keep = (id) => document.getElementById(id)?.value;
    const v = { co: keep("co") ?? d.co, kolik: keep("kolik") ?? f.amountInput(d.kolik), eur: keep("eur") ?? (d.eur ? f.amountInput(d.eur) : ""), kdy: keep("kdy") ?? d.kdy,
      kategorie: keep("kategorie") ?? d.kategorie, akce: keep("akce") ?? (d.akce || ""), pozn: keep("pozn") ?? (d.pozn || "") };
    $view.innerHTML = h`
    <main>
      <a class="back" href="${back}">${ICON.left}zpět</a>
      <h1 class="title">upravit doklad ${d.num}</h1>
      <form id="ef" novalidate>
        <div class="field"><label for="co">co</label><input id="co" value="${esc(v.co)}" autocomplete="off"></div>
        <div class="row2">
          <div class="field"><label for="kolik">kolik (Kč)</label><input id="kolik" inputmode="decimal" value="${esc(v.kolik)}"></div>
          <div class="field"><label for="eur">EUR</label><input id="eur" inputmode="decimal" value="${esc(v.eur)}" placeholder="nepovinné"></div>
        </div>
        <div class="field"><label for="kdy">kdy</label><input id="kdy" type="date" min="${d.month}-01" max="${d.month}-${String(last).padStart(2, "0")}" value="${esc(v.kdy)}">
          <p class="muted small">datum jde změnit jen v rámci ${f.monthLabel(d.month)}.</p></div>
        <div class="field"><span class="lbl">úhrada</span>
          <div class="choice">
            <button type="button" class="${form.uhrada === "karta" ? "on" : ""}" data-uhrada="karta"><span class="dot karta"></span>firemní karta</button>
            <button type="button" class="${form.uhrada === "pokladna" ? "on" : ""}" data-uhrada="pokladna"><span class="dot pokladna"></span>pokladna</button>
          </div></div>
        ${form.uhrada === "pokladna" ? `<div class="field"><span class="lbl">kdo platil ze svého</span><div class="choice">${people.map((p) => `<button type="button" class="${form.platil === p ? "on" : ""}" data-platil="${esc(p)}">${esc(p)}</button>`).join("")}</div></div>` : ""}
        <div class="field"><label for="kategorie">kategorie</label><select id="kategorie">${catList.map((c) => `<option ${c.name === v.kategorie ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>
        <div class="field"><label for="akce">aktivita</label><select id="akce"><option value="">bez aktivity</option>${akceList.map((a) => `<option ${a.name === v.akce ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></div>
        <div class="field"><label for="pozn">poznámka</label><input id="pozn" value="${esc(v.pozn)}" autocomplete="off"></div>
        <p class="muted small">změna se zapíše i do řádku v tabulce. číslo dokladu a soubory zůstávají${d.uhrada !== form.uhrada ? ", soubory se přesunou do složky " + (form.uhrada === "pokladna" ? "Pokladna" : "Karta") : ""}.</p>
        <div id="warn"></div>
      </form>
    </main>
    <div class="cta"><a class="btn ghost" href="${back}">zrušit</a><button class="btn" data-act="esave">uložit změny</button></div>`;
  }
  render();
  $view.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.uhrada) { form.uhrada = b.dataset.uhrada; render(); return; }
    if (b.dataset.platil) { form.platil = b.dataset.platil; render(); return; }
    if (b.dataset.act !== "esave") return;
    const el = (x) => document.getElementById(x);
    const kolik = parseAmount(el("kolik").value);
    const kdy = el("kdy").value;
    const problems = [];
    if (!el("co").value.trim()) problems.push("vyplň, co to je");
    if (kolik == null || kolik <= 0) problems.push("vyplň částku v Kč");
    if (!kdy || monthOf(kdy) !== d.month) problems.push(`datum musí být v ${f.monthLabel(d.month)}`);
    if (problems.length) { el("warn").innerHTML = `<div class="msg err">${problems.join("<br>")}</div>`; return; }
    const patch = {
      co: el("co").value.trim(), kolik, eur: parseAmount(el("eur").value), kdy,
      uhrada: form.uhrada, platil: form.uhrada === "pokladna" ? form.platil : null,
      kategorie: el("kategorie").value, akce: el("akce").value || null, pozn: el("pozn").value.trim(),
    };
    b.textContent = "ukládám…"; b.disabled = true;
    try { await store.updateDoklad(d.id, patch); }
    catch (err) { el("warn").innerHTML = `<div class="msg err">${esc(err.message)}</div>`; b.textContent = "uložit změny"; b.disabled = false; return; }
    if (patch.kategorie !== d.kategorie) await store.learnCategory(patch.co, patch.kategorie);
    if (patch.akce && patch.akce !== d.akce) await store.learnAkce(patch.co, patch.akce);
    showWarnings();
    toast("změny uložené");
    location.hash = back;
  };
}

async function addFileTo(id, file) {
  const d = await store.doklad(id);
  let suffix = state.addSuffix || "";
  const ext = extensionOf(file.name, file.type);
  const taken = new Set((d.files || []).map((x) => x.name));
  let name = fileName(d.month, d.num, ext, suffix, d.kdy);
  // nikdy nepřepisujeme: když název existuje, přidáme číslo
  for (let i = 2; taken.has(name); i++) name = fileName(d.month, d.num, ext, `${suffix || "soubor"} ${i}`, d.kdy);
  try {
    await store.addFile(id, { name, mime: file.type, size: file.size, thumb: await makeThumb(file), blob: file });
  } catch (err) {
    toast(err.message);
    return;
  }
  toast(`přidáno: ${name}`);
  viewDoklad(id);
}

/** Příjmy z Master sheetu (do listopadu 2026) po kategoriích: jen rozbalovací řádky. */
function masterIncomeList(mi, open = false) {
  if (!mi?.items?.length) return "";
  const cats = new Map();
  for (const it of mi.items) cats.set(it.kategorie, [...(cats.get(it.kategorie) || []), it]);
  const order = ["Tour de France", "Winter season", "Ostatní"].filter((c) => cats.has(c));
  return order.map((c) => {
      const list = cats.get(c);
      return h`<details ${open ? "open" : ""}><summary><span>${esc(c.toLowerCase())}</span><b class="num">${f.kc(list.reduce((a, x) => a + x.kolik, 0))}</b></summary>
        <ul>${list.map((x) => `<li><span>${esc(x.co)}</span><span class="num">${f.kc(x.kolik)}</span></li>`).join("")}</ul></details>`;
  }).join("");
}

const masterIncomeTotal = (mi) => (mi?.items || []).reduce((a, x) => a + x.kolik, 0);

/** Příjmy z Master sheetu jako karta (obrazovka Příjmy). */
function masterIncomeHtml(mi, open = false) {
  if (!mi?.items?.length) return "";
  return h`<section class="card settle mt">
    <h2>příjmy do listopadu 2026 <span class="num">${f.kc(masterIncomeTotal(mi))}</span></h2>
    ${masterIncomeList(mi, open)}
  </section>`;
}

async function viewPrijmy(month) {
  const [list, mi, ocekavane] = await Promise.all([store.prijmy(month), store.masterIncome().catch(() => null), store.ocekavane()]);
  const total = list.reduce((s, p) => s + Number(p.kolik), 0);
  $view.innerHTML = h`
    <main>
      ${monthSwitch(month, "prijmy")}
      <div class="summary"><div class="total num">${f.kc(total)} <small>· příjmy</small></div></div>
      ${ocekavaneHtml(ocekavane)}
      ${list.length ? `<div class="list">${list.map((p) => h`
        <div class="row">
          <div class="t"><div class="name">${esc(p.co)}</div>
            <div class="meta">${f.dateShort(p.kdy)}${p.akce ? " · " + esc(p.akce) : ""}${p.pozn ? " · " + esc(p.pozn) : ""}${(p.files || []).length ? " · " + p.files.map((x) => esc(x.name)).join(", ") : ""}</div></div>
          <div class="r">${f.kc(p.kolik)}</div>
        </div>`).join("")}</div>` : `<div class="empty">tenhle měsíc zatím nic nepřišlo.<br>nevadí, přijde.</div>`}
      ${masterIncomeHtml(mi)}
    </main>
    <div class="cta"><a class="btn" href="#/prijem/${month}">přidat příjem</a></div>`;
  $view.onclick = null;
}

async function viewPrijem(month) {
  const akce = await store.akce();
  const pre = state.prefill;
  state.prefill = null;
  const kdy = pre?.kdy || (month === monthOf(f.today()) ? f.today() : `${month}-01`);
  let file = null;
  $view.innerHTML = h`
    <main>
      <a class="back" href="#/prijmy/${month}">${ICON.left}příjmy</a>
      <h1 class="title">nový příjem</h1>
      <form id="pf" novalidate>
        <div class="field"><span class="lbl">už přišlo?</span>
          <div class="choice">
            <button type="button" class="on" data-exp="0">přišlo</button>
            <button type="button" data-exp="1"><span class="dot pokladna"></span>očekávám platbu</button>
          </div>
          <p class="muted small" id="exp-help" hidden>vydaná faktura: uložím ji hned. potvrdí se sama, až nahraješ výpis z banky a platba se najde, nebo ručně.</p></div>
        <div class="field"><label for="co">za co</label><input id="co" placeholder="např. partnerství, tržby e-shop" autocomplete="off" value="${esc(pre?.co || "")}"></div>
        <div class="row2">
          <div class="field"><label for="kolik">kolik (Kč)</label><input id="kolik" inputmode="decimal" placeholder="0,00" value="${pre?.kolik ? f.amountInput(pre.kolik) : ""}"></div>
          <div class="field" id="f-kdy"><label for="kdy">kdy přišlo</label><input id="kdy" type="date" value="${kdy}"></div>
          <div class="field" id="f-spl" hidden><label for="splatnost">splatnost</label><input id="splatnost" type="date" value="${plusDays(f.today(), 14)}"></div>
        </div>
        <div class="field" id="f-vs" hidden><label for="vs">variabilní symbol (pomůže spárovat platbu)</label><input id="vs" inputmode="numeric" autocomplete="off"></div>
        <div class="field"><label for="akce">aktivita</label><select id="akce"><option value="">bez aktivity</option>${akce.map((a) => `<option>${esc(a.name)}</option>`).join("")}<option value="${NEW}">+ nová aktivita…</option></select>
          <div id="pf-new" hidden>${newItemRow("akce", "např. Giro d’Italia 2027")}</div></div>
        <div class="field"><label for="pozn">poznámka</label><input id="pozn" autocomplete="off"></div>
        <div class="field"><span class="lbl">vydaná faktura nebo potvrzení (nepovinné)</span>
          <div class="hrow"><button type="button" class="btn sec small" data-act="pf-file">${ICON.upload}vybrat soubor</button><small id="pf-name" class="muted"></small></div></div>
        <div id="warn"></div>
      </form>
    </main>
    <div class="cta"><button class="btn" data-act="pf-save">${store.mode === "demo" ? "uložit (zkušebně)" : "uložit"}</button></div>`;

  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "image/*,application/pdf";
  let expected = false;
  picker.onchange = () => useFile(picker.files[0] || null);
  async function useFile(x) {
    file = x;
    document.getElementById("pf-name").textContent = file ? file.name : "";
    if (!file) return;
    // vydaná faktura s QR platbou: doplní částku, VS a splatnost
    const qr = await findPaymentQR(file).catch(() => null);
    if (!qr || !document.getElementById("pf")) return;
    const el = (id) => document.getElementById(id);
    if (qr.amount != null && qr.currency === "CZK" && !parseAmount(el("kolik").value)) el("kolik").value = f.amountInput(qr.amount);
    if (qr.vs && !el("vs").value) el("vs").value = qr.vs;
    if (qr.dueDate) el("splatnost").value = qr.dueDate;
    document.getElementById("pf-name").textContent = `${file.name} · z QR: ${[qr.amount != null ? f.kc(qr.amount) : "", qr.vs ? "VS " + qr.vs : "", qr.dueDate ? "splatnost " + f.dateShort(qr.dueDate) : ""].filter(Boolean).join(", ")}`;
  }
  if (pre?.file) useFile(pre.file);

  async function pfAddAkce() {
    const name = await store.addAkce(document.getElementById("new-akce").value);
    if (!name) return;
    const sel = document.getElementById("akce");
    if (![...sel.options].some((o) => o.value === name)) sel.add(new Option(name, name), sel.options[sel.options.length - 1]);
    sel.value = name;
    document.getElementById("pf-new").hidden = true;
    toast(`aktivita „${name}“ přidaná`);
  }
  $view.onchange = (e) => {
    if (e.target.id === "akce" && e.target.value === NEW) { document.getElementById("pf-new").hidden = false; focusNew("akce"); }
  };
  $view.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.id === "new-akce") { e.preventDefault(); pfAddAkce(); }
  };
  $view.onclick = async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "pf-file") picker.click();
    const ex = e.target.closest("[data-exp]");
    if (ex) {
      expected = ex.dataset.exp === "1";
      document.querySelectorAll("[data-exp]").forEach((b) => b.classList.toggle("on", b === ex));
      for (const id of ["f-spl", "f-vs", "exp-help"]) document.getElementById(id).hidden = !expected;
      document.getElementById("f-kdy").hidden = expected;
      return;
    }
    if (act === "new-akce") await pfAddAkce();
    if (act === "cancel-akce") { document.getElementById("pf-new").hidden = true; document.getElementById("akce").value = ""; }
    if (act !== "pf-save") return;
    const co = document.getElementById("co").value.trim();
    const kolik = parseAmount(document.getElementById("kolik").value);
    const date = document.getElementById("kdy").value || f.today();
    if (!co || kolik == null || kolik <= 0) {
      document.getElementById("warn").innerHTML = `<div class="msg err">vyplň, za co to je a kolik přišlo</div>`;
      return;
    }
    if (expected) {
      const splatnost = document.getElementById("splatnost").value;
      if (!splatnost) { document.getElementById("warn").innerHTML = `<div class="msg err">vyplň splatnost</div>`; return; }
      const ext = file ? extensionOf(file.name, file.type) : "";
      e.target.closest("[data-act]").textContent = "ukládám…";
      const rec = await store.addOcekavany({
        blobs: file ? [file] : [], co, kolik, splatnost, vystaveno: f.today(), vs: document.getElementById("vs").value.replace(/\D/g, "").replace(/^0+/, "") || null,
        akce: [NEW, ""].includes(document.getElementById("akce").value) ? null : document.getElementById("akce").value, pozn: document.getElementById("pozn").value.trim(),
        files: file ? [{ name: unpaidFileName(splatnost, co, ext).replace(/^k zaplacení/, "očekávaný příjem"), mime: file.type, size: file.size }] : [],
      }).catch((err) => { document.getElementById("warn").innerHTML = `<div class="msg err">uložení se nepovedlo: ${esc(err.message)}</div>`; return null; });
      if (!rec) { e.target.closest("[data-act]").textContent = "zkusit znovu"; return; }
      showWarnings();
      toast("očekávaný příjem uložen");
      location.hash = "#/prehled";
      return;
    }
    const m = monthOf(date);
    const num = (await store.prijmy(m)).length + 1;
    const files = file ? [{ name: incomeFileName(m, num, extensionOf(file.name, file.type), date), mime: file.type, size: file.size }] : [];
    e.target.closest("[data-act]").textContent = "ukládám…";
    await store.addPrijem({ blobs: file ? [file] : [], co, kolik, kdy: date, akce: [NEW, ""].includes(document.getElementById("akce").value) ? null : document.getElementById("akce").value, pozn: document.getElementById("pozn").value.trim(), files });
    toast("příjem uložen");
    location.hash = pre?.back || `#/prijmy/${m}`;
  };
}

/** Celkový přehled: faktury k zaplacení, náklady po měsících (firemní a osobní), příjmy. */
async function viewPrehled() {
  $view.innerHTML = `<main><h1 class="title">přehled</h1><p class="muted">načítám měsíce z tabulky…</p></main>`;
  const [all, mi, prijmyAll, faktury, ocekavane, bal] = await Promise.all([store.allMonthDoklady(), store.masterIncome().catch(() => null), store.allPrijmy(), store.faktury(), store.ocekavane(), store.balance ? store.balance() : null]);
  const reminder = await monthEndReminder();
  const outlook = bal ? { po: bal.kolik - faktury.reduce((a, x) => a + Number(x.kolik || 0), 0) + ocekavane.reduce((a, x) => a + Number(x.kolik || 0), 0), fa: faktury.length, oc: ocekavane.length } : null;
  const by = new Map();
  for (const d of all) {
    const m = d.month || monthOf(d.kdy);
    const x = by.get(m) || { firm: 0, os: 0 };
    if (d.mimo) x.os += Number(d.kolik) || 0; else x.firm += Number(d.kolik) || 0;
    by.set(m, x);
  }
  const months = [...by].sort(([a], [b]) => (a < b ? 1 : -1));
  const years = new Map();
  for (const [m, x] of months) {
    const y = m.slice(0, 4);
    const t = years.get(y) || { firm: 0, os: 0 };
    t.firm += x.firm; t.os += x.os; years.set(y, t);
  }
  const prijmyBy = [...prijmyAll.reduce((m, p) => m.set(p.month, (m.get(p.month) || 0) + Number(p.kolik)), new Map())].sort(([a], [b]) => (a < b ? 1 : -1));
  const prijmyTotal = masterIncomeTotal(mi) + prijmyAll.reduce((a, p) => a + Number(p.kolik), 0);
  $view.innerHTML = h`<main>
    <h1 class="title">přehled</h1>
    ${reminder}
    ${fakturyHtml(faktury, bal)}
    ${ocekavaneHtml(ocekavane)}
    ${balanceHtml(bal, outlook)}
    <h2 class="block-h hrow-h">náklady${months.length ? `<button type="button" class="linkish" data-act="rozpad" data-target="rozpad-n">rozpad</button>` : ""}</h2>
    ${[...years].map(([y, t], i) => `<div class="summary"><div class="total num">${f.kc(t.firm)} <small>· firemní ${y}</small></div>
      <div class="split"><span>osobní <b class="num">${f.kc(t.os)}</b></span><span>dohromady <b class="num">${f.kc(t.firm + t.os)}</b></span></div></div>`).join("")}
    ${months.length ? h`<table class="kvlist overview" id="rozpad-n" hidden>
      <tr><th></th><th>firemní</th><th>osobní</th></tr>
      ${months.map(([m, x]) => `<tr><td><a href="#/doklady/${m}">${f.monthLabel(m)}</a></td><td class="num">${f.kc(x.firm)}</td><td class="num muted">${x.os ? f.kc(x.os) : "–"}</td></tr>`).join("")}
    </table>` : `<div class="empty">zatím žádné náklady.</div>`}
    ${prijmyTotal ? h`<h2 class="block-h mt hrow-h">příjmy<button type="button" class="linkish" data-act="rozpad" data-target="rozpad-p">rozpad</button></h2>
      <div class="summary"><div class="total num">${f.kc(prijmyTotal)} <small>· celkem</small></div></div>
      <div class="settle" id="rozpad-p" hidden>
        ${prijmyBy.map(([m, v]) => `<details><summary><a href="#/prijmy/${m}">${f.monthLabel(m)}</a><b class="num">${f.kc(v)}</b></summary></details>`).join("")}
        ${masterIncomeList(mi)}
      </div>` : ""}
  </main>`;
  $view.onclick = async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "rozpad") {
      const el = document.getElementById(e.target.closest("[data-act]").dataset.target);
      el.hidden = !el.hidden;
    }
    if (act === "bal-edit") {
      document.getElementById("bal-form").hidden = false;
      document.getElementById("bal-input").focus();
    }
    if (act === "bal-save") {
      const v = parseAmount(document.getElementById("bal-input").value);
      if (v == null || Number.isNaN(v)) return toast("napiš částku, třeba 18 650,80");
      e.target.disabled = true;
      try { await store.setBalance(v); } catch (err) { e.target.disabled = false; return toast(err.message); }
      toast("stav účtu uložený");
      viewPrehled();
    }
  };
  $view.onkeydown = (e) => {
    if (e.key === "Enter" && e.target.id === "bal-input") { e.preventDefault(); document.querySelector("[data-act=bal-save]")?.click(); }
  };
}

/**
 * Připomínka od 1. dne měsíce: nahrát výpis za minulý měsíc a připravit ho pro účetní.
 * Svítí, dokud minulý měsíc nemá uložený výpis a uzávěrku (první připomínka 1. 1. 2027).
 */
async function monthEndReminder() {
  const [y, m] = f.today().split("-").map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  if (prev < "2026-12") return "";
  const [st, uz] = await Promise.all([store.statement(prev).catch(() => null), store.uzaverka(prev).catch(() => null)]);
  if (st && uz) return "";
  const todo = [!st ? "nahraj výpis z banky" : "", !uz ? "označ měsíc jako připravený pro účetní" : ""].filter(Boolean).join(" a ");
  return h`<a class="alert remind" href="#/kontrola/${prev}"><span class="dot pend"></span><span>${f.monthLabel(prev)} skončil: ${todo}.</span></a>`;
}

/** Upozornění na možný duplikát: doklady (č. N) i faktury k zaplacení. */
function dupText(list) {
  const items = list.slice(0, 3).map((d) => (d.num != null && d.month ? `č. ${d.num} z ${f.monthLabel(d.month)}` : "faktura k zaplacení") + ` (${esc(d.co)}, ${f.kc(d.kolik)})`);
  return `pozor, tohle už možná v appce je: ${items.join(", ")}.`;
}

/** Stav účtu nad náklady: ručně zadaný stav + nové firemní doklady a příjmy. */
function balanceHtml(bal, outlook = null) {
  if (!store.balance) return "";
  const form = h`<div class="hrow mt bal-form" id="bal-form" ${bal ? "hidden" : ""}>
      <input id="bal-input" inputmode="decimal" autocomplete="off" placeholder="stav podle banky, Kč" aria-label="stav účtu podle banky">
      <button type="button" class="btn small" data-act="bal-save">uložit</button>
    </div>`;
  if (!bal) return h`<h2 class="block-h">stav účtu</h2>
    <div class="summary"><p class="muted">zadej jednou aktuální stav podle banky, dál ho appka upravuje sama podle nových firemních dokladů a příjmů.</p>${form}</div>`;
  // jednoduše: jen stav a výhled; opravit podle banky jde klepnutím na částku
  return h`<h2 class="block-h">stav účtu</h2>
    <div class="summary"><button type="button" class="total num bal-num" data-act="bal-edit" aria-label="stav účtu, klepnutím opravíš podle banky">${f.kc(bal.kolik)}</button>
      ${outlook && (outlook.fa || outlook.oc) ? `<div class="split"><span>výhled po ${[outlook.fa ? "zaplacení faktur" : "", outlook.oc ? "příchodu očekávaných příjmů" : ""].filter(Boolean).join(" a ")} <b class="num">${f.kc(Math.round(outlook.po * 100) / 100)}</b></span></div>` : ""}
      ${form}
    </div>`;
}

function incomeDueText(days) {
  if (days === 0) return "splatnost dnes";
  const n = Math.abs(days);
  const dny = n === 1 ? "den" : n <= 4 ? "dny" : "dní";
  return days > 0 ? `splatnost za ${n} ${dny}` : `${n} ${dny} po splatnosti`;
}

/** Očekávané příjmy (vydané faktury, čekáme na platbu). */
function ocekavaneHtml(list) {
  if (!list?.length) return "";
  const today = f.today();
  const total = list.reduce((a, x) => a + Number(x.kolik || 0), 0);
  return h`<h2 class="section-h"><span class="dot pokladna"></span>očekávané příjmy · ${list.length} · ${f.kc(total)}</h2>
    <div class="list mb">${list.map((x) => {
      const days = daysUntil(x.splatnost, today);
      return h`<a class="row" href="#/ocekavany/${esc(x.id)}">
        <div class="t"><div class="name">${esc(x.co)}</div>
          <div class="meta">${days < 0 ? `<span class="dot pend"></span><b>${incomeDueText(days)}</b>` : incomeDueText(days)} · ${f.dateShort(x.splatnost)}${x.vs ? ` · VS ${esc(x.vs)}` : ""}</div></div>
        <div class="r">${f.kc(x.kolik)}</div></a>`;
    }).join("")}</div>`;
}

/** Očekávaný příjem: detail, „přišlo“ s datem a smazání. */
async function viewOcekavany(id) {
  const x = await store.ocekavany(id);
  if (!x) { $view.innerHTML = `<main><a class="back" href="#/prehled">${ICON.left}přehled</a><div class="empty">tenhle příjem tu není.</div></main>`; return; }
  if (x.prislo) { location.hash = `#/prijmy/${monthOf(x.prislo)}`; return; }
  const days = daysUntil(x.splatnost, f.today());
  $view.innerHTML = h`
    <main>
      <a class="back" href="#/prehled">${ICON.left}přehled</a>
      <h1 class="title">${esc(x.co)}</h1>
      <p class="big-amount num">${f.kc(x.kolik)}</p>
      <p class="alert"><span class="dot ${days < 0 ? "pend" : "pokladna"}"></span>${incomeDueText(days)}</p>
      <div class="facts">
        <div><span>splatnost</span><b>${f.date(x.splatnost)}</b></div>
        ${x.vs ? `<div><span>variabilní symbol</span><b>${esc(x.vs)}</b></div>` : ""}
        <div><span>aktivita</span><b>${esc(x.akce || "bez aktivity")}</b></div>
        ${x.pozn ? `<div><span>poznámka</span><b>${esc(x.pozn)}</b></div>` : ""}
        ${x.vystaveno ? `<div><span>uloženo</span><b>${f.date(x.vystaveno)}</b></div>` : ""}
      </div>
      ${(x.files || []).length ? `<ul class="files">${x.files.map((y) => `<li><span class="ext">${esc(extensionOf(y.name, y.mime))}</span><span>${y.url ? `<a href="${esc(y.url)}" target="_blank" rel="noopener">${esc(y.name)}</a>` : esc(y.name)}</span></li>`).join("")}</ul>` : ""}
      <h2 class="block-h mt">přišlo?</h2>
      <p class="muted small">potvrdí se samo, až nahraješ výpis z banky a platba se v něm najde. nebo to potvrď tady.</p>
      <div class="row2">
        <div class="field"><label for="okdy">kdy přišlo</label><input id="okdy" type="date" value="${f.today()}"></div>
        <div class="field"><label for="okolik">kolik (Kč)</label><input id="okolik" inputmode="decimal" value="${f.amountInput(x.kolik)}"></div>
      </div>
      <div id="warn"></div>
      <p class="mt"><button class="btn ghost small" data-act="delo">smazat (nahráno omylem)</button></p>
    </main>
    <div class="cta"><button class="btn" data-act="prislo">přišlo, zapsat příjem</button></div>`;
  $view.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.act === "delo") {
      if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "opravdu smazat? klepni znovu"; return; }
      b.textContent = "mažu…";
      try { await store.deleteOcekavany(x.id); } catch (err) { toast(err.message); return; }
      showWarnings(); toast("smazáno"); location.hash = "#/prehled";
      return;
    }
    if (b.dataset.act !== "prislo") return;
    const kdy = document.getElementById("okdy").value || f.today();
    const kolik = parseAmount(document.getElementById("okolik").value);
    if (kolik == null || kolik <= 0) { document.getElementById("warn").innerHTML = `<div class="msg err">vyplň částku</div>`; return; }
    if (store.hasMonthFolders && (x.files || []).length && !store.hasMonthFolders(monthOf(kdy)) && !(await chooseMonthFolders(monthOf(kdy)))) return;
    b.textContent = "zapisuju…"; b.disabled = true;
    try { await store.confirmOcekavany(x.id, { kdy, kolik }); }
    catch (err) { document.getElementById("warn").innerHTML = `<div class="msg err">${esc(err.message)}</div>`; b.textContent = "zkusit znovu"; b.disabled = false; return; }
    showWarnings();
    toast(`příjem ${f.kc(kolik)} zapsán`);
    location.hash = `#/prijmy/${monthOf(kdy)}`;
  };
}

/** Faktury, které čekají na zaplacení (nahoře na přehledu a v dokladech). */
function fakturyHtml(list, bal = null) {
  if (!list?.length) return "";
  const today = f.today();
  const total = list.reduce((a, x) => a + Number(x.kolik || 0), 0);
  return h`<h2 class="section-h"><span class="dot pend"></span>k zaplacení · ${list.length}</h2>
    <div class="list mb">${list.map((x) => {
      const days = daysUntil(x.splatnost, today);
      return h`<a class="row" href="#/faktura/${esc(x.id)}">
        <div class="t"><div class="name">${esc(x.co)}</div>
          <div class="meta">${days <= 3 ? `<span class="dot pend"></span><b>${dueText(days)}</b>` : dueText(days)} · splatnost ${f.dateShort(x.splatnost)}</div></div>
        <div class="r">${f.kc(x.kolik)}${x.eur ? `<small>${f.eur(x.eur)}</small>` : ""}</div></a>`;
    }).join("")}</div>
    <div class="due-sum"><div class="hrow"><span>celkem k zaplacení</span><b class="num">${f.kc(total)}</b></div>
      ${bal ? `<div class="hrow small muted"><span>na účtu po zaplacení</span><span class="num">${f.kc(Math.round((bal.kolik - total) * 100) / 100)}</span></div>` : ""}</div>`;
}

/** Kolik firma dluží každému z nás (list Vyrovnání + pokladna od prosince − vyrovnání v appce). */
async function vyrovnaniStav() {
  const [allM, paid, sheet, vyr, people] = await Promise.all([store.allMonthDoklady(), store.proplaceno(), store.readSheet ? store.readSheet("Vyrovnání") : null, store.vyrovnani ? store.vyrovnani() : [], store.people()]);
  // starší měsíce vyrovnává Michalův list Vyrovnání; appka počítá od prosince 2026
  const all = allM.filter((d) => (d.month || monthOf(d.kdy)) >= "2026-12");
  // Michalův list „Vyrovnání“: u každého člověka částka ze sloupce J (zápůjčky se nemíchají)
  const J = 9;
  const fromSheet = [];
  if (sheet) {
    const head = (sheet.txt.find((r) => String(r?.[J] ?? "").trim() && typeof sheet.raw[sheet.txt.indexOf(r)]?.[J] !== "number") || [])[J] || "";
    sheet.raw.forEach((row) => {
      const cells = (row || []).map((v) => String(v ?? "").trim().toLowerCase());
      if (cells.some((v) => /půjč|pujc|vrác|vrac/.test(v))) return;
      const name = people.find((p) => cells.some((v) => personMatch(v, p)));
      if (!name || typeof row?.[J] !== "number") return;
      const prev = fromSheet.find((x) => x.who === name);
      if (prev) prev.kolik = row[J]; else fromSheet.push({ who: name, kolik: row[J], what: head });
    });
  }
  const months = settlement(all);
  const isPaid = (month, who) => paid.find((p) => p.month === month && p.who === who);
  // dluh z pokladny = vše, co ještě není proplacené
  const owed = new Map();
  for (const m of months) for (const p of m.people) if (!isPaid(m.month, p.who)) owed.set(p.who, (owed.get(p.who) || 0) + p.total);
  return { stav: debts(people, fromSheet, owed, vyr), months, isPaid, vyr, people };
}

/** Po změně vyrovnání: zapsat blok do listu Vyrovnání v tabulce. */
async function syncVyrovnani() {
  if (!store.writeVyrovnani) return;
  try { await store.writeVyrovnani((await vyrovnaniStav()).stav); }
  catch (e) { toast(`do listu Vyrovnání se to nepodařilo zapsat: ${e.message}`); }
  showWarnings();
}

async function viewVyrovnani(edit = null) {
  $view.innerHTML = `<main><h1 class="title">vyrovnání</h1><p class="muted">načítám…</p></main>`;
  const { stav, months, isPaid, vyr, people } = await vyrovnaniStav();
  const shown = stav.filter((s) => s.list || s.pokladna || s.vyrovnano || people.includes(s.who));
  const ed = edit ? vyr.find((v) => v.id === edit) : null;
  const canVyr = !!store.saveVyrovnani;
  $view.innerHTML = h`
    <main>
      <h1 class="title">vyrovnání</h1>
      <p class="lead">kolik kdo zaplatil ze svého (pokladna) a firma mu to ještě neproplatila.</p>
      <div class="people">${shown.map((s) => `<div class="person"><small>${esc(s.who)}</small><b>${f.kc(s.zbyva)}</b>${s.pokladna || s.vyrovnano ? `<small>z listu ${f.kc(s.list)}${s.pokladna ? ` + pokladna ${f.kc(s.pokladna)}` : ""}${s.vyrovnano ? ` − vyrovnáno ${f.kc(s.vyrovnano)}` : ""}</small>` : ""}</div>`).join("")}</div>
      ${canVyr ? h`
      <section class="card mt vyr-form" id="vyr-form" ${ed ? "" : "hidden"}>
        <h2>${ed ? "upravit vyrovnání" : "vyrovnat se"}</h2>
        <div class="field"><label for="vyr-who">s kým</label><select id="vyr-who">${shown.map((s) => `<option ${(ed ? ed.who : "") === s.who ? "selected" : ""}>${esc(s.who)}</option>`).join("")}</select></div>
        <div class="row2">
          <div class="field"><label for="vyr-kolik">kolik (Kč)</label><input id="vyr-kolik" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${ed ? esc(f.amountInput(ed.kolik)) : ""}"></div>
          <div class="field"><label for="vyr-kdy">kdy</label><input id="vyr-kdy" type="date" value="${esc(ed ? ed.kdy : f.today())}"></div>
        </div>
        <div class="field"><label for="vyr-pozn">jak jsme se vyrovnali</label><input id="vyr-pozn" autocomplete="off" placeholder="např. převodem z účtu, hotově, zápočtem" value="${ed ? esc(ed.pozn || "") : ""}"></div>
        <label class="tick"><input type="checkbox" id="vyr-ucet" ${!ed || ed.ucet ? "checked" : ""}> zaplaceno z firemního účtu (sníží stav účtu)</label>
        <p class="muted" id="vyr-po"></p>
        <div class="hrow mt">
          <button class="btn small" data-act="vyr-save">potvrdit</button>
          <button class="btn ghost small" data-act="vyr-cancel">zrušit</button>
          ${ed ? `<button class="btn ghost small" data-act="vyr-del">smazat</button>` : ""}
        </div>
      </section>
      ${vyr.length ? h`<h2 class="section-h">vyrovnání firmy</h2>
        <section class="card"><ul class="vyr-list">${vyr.map((v) => `<li><button type="button" class="linkish" data-vyr="${esc(v.id)}"><span>${esc(f.dateShort(v.kdy))} · ${esc(v.who)}${v.pozn ? ` <span class="muted">· ${esc(v.pozn)}</span>` : ""}</span><span class="num">${f.kc(v.kolik)}</span></button></li>`).join("")}</ul>
        <p class="muted small">klepnutím na řádek ho upravíš.</p></section>` : ""}` : ""}
      <h2 class="section-h">pokladna od prosince 2026</h2>
      ${months.length ? months.map((m) => h`
        <section class="card settle">
          <h2><a href="#/doklady/${m.month}">${f.monthLabel(m.month)}</a> <span class="num">${f.kc(m.total)}</span></h2>
          ${m.people.map((p) => {
            const pd = isPaid(m.month, p.who);
            return h`<details>
            <summary><span><span class="dot ${pd ? "" : "pokladna"}"></span>${esc(p.who)} <span class="muted">· ${f.plural(p.items.length, "doklad", "doklady", "dokladů")}</span>${pd ? ` <span class="pill">proplaceno ${f.dateShort(pd.kdy)}</span>` : ""}</span><b class="${pd ? "muted" : ""}">${f.kc(p.total)}</b></summary>
            <ul>${p.items.sort((a, b) => a.num - b.num).map((d) => `<li><a href="#/doklad/${esc(d.id)}">${d.num} · ${esc(d.co)}</a><span class="num">${f.kc(d.kolik)}</span></li>`).join("")}</ul>
            ${pd ? `<button class="btn ghost small" data-unpaid="${esc(m.month)}|${esc(p.who)}">vrátit zpět na neproplaceno</button>`
              : `<button class="btn sec small mb" data-paid="${esc(m.month)}|${esc(p.who)}|${p.total}">označit jako proplacené</button>`}
          </details>`;
          }).join("")}
        </section>`).join("") : `<div class="empty">nikdo zatím nic neplatil ze svého. krása.</div>`}
    </main>
    ${canVyr ? `<div class="cta" id="vyr-cta" ${ed ? "hidden" : ""}><button class="btn" data-act="vyr-new">vyrovnat se</button></div>` : ""}`;
  // náhled: kolik mu po vyrovnání zbude
  const preview = () => {
    const el = document.getElementById("vyr-po");
    if (!el) return;
    const who = document.getElementById("vyr-who").value;
    const kolik = parseAmount(document.getElementById("vyr-kolik").value);
    const s = stav.find((x) => x.who === who);
    if (!s || kolik == null) { el.textContent = s ? `teď mu dlužíme ${f.kc(s.zbyva)}` : ""; return; }
    const before = s.zbyva + (ed && ed.who === who ? Number(ed.kolik) : 0);
    el.textContent = `teď mu dlužíme ${f.kc(before)}, po vyrovnání zbude ${f.kc(Math.round((before - kolik) * 100) / 100)}`;
  };
  if (canVyr) {
    ["vyr-who", "vyr-kolik"].forEach((id) => document.getElementById(id).addEventListener("input", preview));
    preview();
    if (ed) document.getElementById("vyr-form").scrollIntoView({ block: "center" });
  }
  $view.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const act = b.dataset.act;
    if (act === "vyr-new") {
      document.getElementById("vyr-cta").hidden = true;
      const form = document.getElementById("vyr-form");
      form.hidden = false; form.scrollIntoView({ block: "start", behavior: "smooth" });
      document.getElementById("vyr-kolik").focus({ preventScroll: true });
      return;
    }
    if (act === "vyr-cancel") { await viewVyrovnani(); return; }
    if (b.dataset.vyr) { await viewVyrovnani(b.dataset.vyr); return; }
    if (act === "vyr-save") {
      const kolik = parseAmount(document.getElementById("vyr-kolik").value);
      const kdy = document.getElementById("vyr-kdy").value;
      if (kolik == null || kolik <= 0) { toast("napiš částku"); return; }
      if (!kdy) { toast("vyber datum"); return; }
      b.disabled = true;
      const who = document.getElementById("vyr-who").value;
      await store.saveVyrovnani({ id: ed?.id, who, kolik, kdy, pozn: document.getElementById("vyr-pozn").value.trim(), ucet: document.getElementById("vyr-ucet").checked });
      await syncVyrovnani();
      toast(ed ? "vyrovnání upraveno" : `${who}: vyrovnáno ${f.kc(kolik)}`);
      await viewVyrovnani();
      return;
    }
    if (act === "vyr-del") {
      if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "opravdu smazat? klepni znovu"; return; }
      await store.deleteVyrovnani(ed.id);
      await syncVyrovnani();
      toast("vyrovnání smazáno");
      await viewVyrovnani();
      return;
    }
    if (b.dataset.paid) { const [m, who, total] = b.dataset.paid.split("|"); await store.markProplaceno(m, who, Number(total)); toast(`${who}: ${f.monthLabel(m)} proplaceno`); }
    if (b.dataset.unpaid) { const [m, who] = b.dataset.unpaid.split("|"); await store.unmarkProplaceno(m, who); }
    if (!b.dataset.paid && !b.dataset.unpaid) return;
    await syncVyrovnani();
    const open = [...document.querySelectorAll(".settle details")].map((d) => d.open);
    await viewVyrovnani();
    document.querySelectorAll(".settle details").forEach((d, i) => (d.open = open[i]));
  };
}

/** Appka ještě není napojená na Google (třeba appka na ploše iPhonu má vlastní úložiště). */
function viewSetup() {
  $view.innerHTML = h`<main>
    <h1 class="title">připojení</h1>
    ${googleSection()}
  </main>`;
  $view.onclick = (e) => handleGoogleClick(e, viewSetup);
}

async function viewNastaveni() {
  const [people, cats, akce] = await Promise.all([store.people(), store.categories(), store.akce()]);
  $view.innerHTML = h`
    <main>
      <h1 class="title">nastavení</h1>
      ${googleSection()}
      <section class="card">
        <h2>kdo může platit z pokladny</h2>
        <p class="muted">jedno jméno na řádek</p>
        <textarea id="people" rows="4">${esc(people.join("\n"))}</textarea>
        <button class="btn sec small mt" data-act="people">uložit jména</button>
      </section>
      <section class="card">
        <h2>aktivity</h2>
        <p class="hrow wrap">${akce.map((a) => `<span class="pill">${esc(a.name)}</span>`).join("")}</p>
        <div class="hrow"><input id="newakce" placeholder="nová aktivita, např. Vuelta" aria-label="nová aktivita"><button class="btn sec small" data-act="akce">přidat</button></div>
      </section>
      <section class="card">
        <h2>kategorie a klíčová slova</h2>
        <p class="muted">podle těchhle slov appka navrhuje kategorii. když kategorii při ukládání změníš, appka si to zapamatuje.</p>
        <table class="kvlist">${cats.map((c) => `<tr><td>${esc(c.name)}</td><td class="kw">${esc((c.keywords || []).join(", "))}${(c.learned || []).length ? `<br><em>naučeno: ${esc(c.learned.join(", "))}</em>` : ""}</td></tr>`).join("")}</table>
      </section>
      ${store.mode === "demo" ? `<section class="card">
        <h2>zkušební data</h2>
        <button class="btn sec small" data-act="reset">vrátit zkušební data na začátek</button>
      </section>` : ""}
      <p class="muted foot">gg doklady · verze <span id="ver"></span></p>
    </main>`;
  document.getElementById("ver").textContent = window.GG_VERSION || "";
  $view.onclick = async (e) => {
    if (await handleGoogleClick(e, viewNastaveni)) return;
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
  // každá obrazovka si nastaví vlastní obsluhu, staré se zahodí
  $view.onclick = $view.oninput = $view.onchange = $view.onkeydown = null;
  const menuPage = { upravit: "doklady", faktura: "prehled", ocekavany: "prehled", zapujcka: "zapujcky", prijem: "prijmy", doklad: "doklady", novy: "doklady", vyber: "doklady" }[page] || page || "prehled";
  document.querySelectorAll("#menu a").forEach((a) => a.classList.toggle("on", a.dataset.page === menuPage));
  document.getElementById("sheet")?.remove();
  // bez napojení na Google appka nic neukazuje (žádná vymyšlená data), jen připojení
  if (store.mode !== "google" && !DEMO) return viewSetup();
  switch (page) {
    case "novy": return viewNovy();
    case "hotovo": return viewHotovo();
    case "doklad": return viewDoklad(decodeURIComponent(arg));
    case "faktura": return viewFaktura(decodeURIComponent(arg));
    case "upravit": return viewUpravit(decodeURIComponent(arg));
    case "ocekavany": return viewOcekavany(decodeURIComponent(arg));
    case "prijmy": return viewPrijmy(valid(arg));
    case "prijem": return viewPrijem(valid(arg));
    case "vyrovnani": return viewVyrovnani();
    case "prehled": return viewPrehled();
    case "": return viewPrehled(); // hlavní stránka
    case "kontrola": return viewKontrola(valid(arg));
    case "vyber": return viewVyber(valid(arg));
    case "zapujcky": return arg === "nacist" && store.findLoanRows ? viewZapujckyImport() : viewZapujcky();
    case "zapujcka": return arg === "nova" ? viewZapujckaNova() : viewZapujcka(decodeURIComponent(arg));
    case "nastaveni": return viewNastaveni();
    case "sladit": return viewSladit();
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
async function onFiles(e) {
  let files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  // fotka z fotoaparátu: hned nabídnout ořez a srovnání
  if (e.target.id === "camera") files = await Promise.all(files.map((x) => (x.type.startsWith("image/") ? editPhoto(x) : x)));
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
  if (act === "camera") { state.pendingFor = "doklad"; state.prefill = null; cam.click(); }
  if (act === "pick") { state.pendingFor = "doklad"; state.prefill = null; pick.click(); }
});

// Rozšíření do Chromu (Gmail) předává přílohu e-mailu. Přichází jen z téhle stránky (od rozšíření
// běžícího v ní), soubor se otevře jako nový doklad, nic dalšího se neděje.
window.addEventListener("message", (e) => {
  const m = e.data;
  if (e.source !== window || e.origin !== location.origin || m?.source !== "gg-ext") return;
  if (m.type === "hello") { window.postMessage({ source: "gg-app", type: "ready" }, location.origin); return; }
  if (m.type !== "file" || !(m.bytes instanceof ArrayBuffer)) return;
  const name = String(m.name || "faktura.pdf");
  const mime = m.mime && m.mime !== "application/octet-stream" ? m.mime : extensionOf(name) === "pdf" ? "application/pdf" : "";
  const file = new File([m.bytes], name, { type: mime });
  const sender = String(m.sender || "").replace(/\s*<.*>\s*$/, "").trim();
  if (m.kind === "prijem") {
    // vydaná faktura: formulář příjmu (přišlo s datem, nebo očekávám platbu)
    state.prefill = { file, co: String(m.subject || "").slice(0, 80), fromGmail: true };
    toast("vydaná faktura z Gmailu je tady");
    const target = `#/prijem/${monthOf(f.today())}`;
    if (location.hash === target && googleStarted() !== null) route(); else location.hash = target;
    return;
  }
  state.pending = [file];
  state.pendingFor = "doklad";
  state.prefill = { co: sender || String(m.subject || "").slice(0, 80), kdy: f.today(), fromGmail: true, back: "#/prehled" };
  toast("příloha z Gmailu je tady");
  if (location.hash === "#/novy" && googleStarted() !== null) route(); else location.hash = "#/novy";
});
window.postMessage({ source: "gg-app", type: "ready" }, location.origin);

window.addEventListener("hashchange", () => (googleStarted() === null && isConnected() ? null : route()));
if (isConnected()) {
  document.body.classList.add("google");
  viewConnect(() => { document.body.classList.toggle("google", store.mode === "google"); route(); });
}
else route();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  // nová verze se načte sama: kontrola při startu a při každém návratu do appky,
  // po aktivaci nové verze se stránka obnoví (ale ne uprostřed rozepsaného dokladu)
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
    reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
  });
  let reloading = false;
  const reloadSafe = () => {
    if (reloading) return;
    const busy = /^#\/(novy|prijem|vyber|zapujcka|upravit|faktura|ocekavany)/.test(location.hash);
    if (busy) { window.addEventListener("hashchange", reloadSafe, { once: true }); return; }
    reloading = true;
    location.reload();
  };
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) reloadSafe(); });
}
