// Obrazovky: kontrola měsíce s výpisem z banky, výběr hotovosti, zápůjčky.
import * as f from "./format.js";
import { decodeStatement, demoGPC, matchExpected, parseGPC, parseStatement, reconcile } from "./bank.js";
import { extensionOf, monthOf, numberGaps, parseAmount } from "./logic.js";
import { FALLBACK_CATEGORY } from "./defaults.js";
import { $view, ICON, esc, h, pickFile, showSheet, state, store, toast } from "./ui.js";

export { showSheet };

// ---------- kontrola měsíce ----------

// Načtený, ale ještě neuložený výpis (uloží se až tlačítkem "uložit kontrolu").
let draft = null;

/** Měsíc, do kterého výpis patří (podle většiny plateb). */
function statementMonth(st, fallback) {
  const c = new Map();
  for (const t of st.txs) if (t.date) c.set(t.date.slice(0, 7), (c.get(t.date.slice(0, 7)) || 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] || fallback;
}

/** Platby kartou z uloženého výpisu, ke kterým zatím není doklad. */
export async function pendingPayments(month) {
  const st = await store.statement(month);
  if (!st) return [];
  const [resolved, doklady, prijmy, zapujcky, vyrovnani] = await Promise.all([store.resolutions(), store.allDoklady(), store.allPrijmy(), store.zapujcky(), store.vyrovnani ? store.vyrovnani() : []]);
  return reconcile(st.txs, { doklady, prijmy, zapujcky, vyrovnani, resolved }).unmatchedTx.filter((t) => t.amount < 0);
}

/** Akce "jiné…" u platby bez dokladu. */
export async function otherPaymentActions(tx, after) {
  // platba z výpisu může být faktura, která čekala na zaplacení
  const amount = Math.abs(tx.amount);
  const faktury = (await store.faktury()).sort((x, y) => Math.abs(x.kolik - amount) - Math.abs(y.kolik - amount));
  showSheet([
    ...faktury.slice(0, 3).map((fa) => ({
      label: `zaplacená faktura: ${fa.co} (${f.kc(fa.kolik)})`,
      act: async () => {
        try {
          const res = await store.payFaktura(fa.id, { kdy: tx.date, kolik: amount, uhrada: "karta" });
          toast(`zaplaceno: doklad č. ${res.doklad.num}`);
        } catch (e) { toast(e.message); }
        after();
      },
    })),
    { label: "výběr hotovosti z karty", act: async () => { await addVyber(Math.abs(tx.amount), tx.date, ""); after(); } },
    { label: "poplatek banky (doklad je výpis)", act: async () => { await addBez(tx, "poplatek banky"); after(); } },
    { label: "vrácení zápůjčky", act: () => (location.hash = "#/zapujcky") },
    { label: "jiné, bez dokladu (zapíše se do dokladů)", act: () => openBez(tx) },
    { label: "nepatří do účetnictví (nezapisovat)", act: async () => { await store.resolve(tx.id, { type: "ignore", label: "nezapisovat" }); after(); } },
  ]);
}

/** Platba bez dokladu jedním klepnutím (poplatek banky): doklad bez souboru, dokladem je výpis. */
async function addBez(tx, label) {
  const month = monthOf(tx.date);
  if (store.hasMonthFolders && !store.hasMonthFolders(month) && store.ensureMonthFolders) await store.ensureMonthFolders(month);
  const cats = await store.categories();
  const kat = cats.find((c) => /poplat|admin/i.test(c.name))?.name || FALLBACK_CATEGORY;
  await store.resolve(tx.id, null);
  const rec = await store.addDoklad({
    typ: "bez", num: await store.nextNumber(month), co: label, kolik: Math.abs(tx.amount), eur: null, kdy: tx.date,
    uhrada: "karta", platil: null, pozn: "bez dokladu, dokladem je výpis z banky", kategorie: kat, akce: null, files: [], vs: tx.vs || null,
  });
  toast(`zapsáno jako doklad č. ${rec.num} bez dokladu`);
  return rec;
}

/** Platba bez dokladu přes formulář (kategorie, akce…): uloží se jako doklad bez souboru, který soubor nepotřebuje. */
export function openBez(tx, back = `#/kontrola/${monthOf(tx.date)}`) {
  state.pending = [];
  state.prefill = { co: tx.name || "", kolik: Math.abs(tx.amount), kdy: tx.date, vs: tx.vs, back, bez: true, unresolve: tx.id };
  location.hash = "#/novy";
}

async function checkMonth(month) {
  const [saved, resolved, doklady, prijmy, zapujcky, uz, vyrovnani] = await Promise.all([
    store.statement(month), store.resolutions(), store.allDoklady(), store.allPrijmy(), store.zapujcky(), store.uzaverka(month), store.vyrovnani ? store.vyrovnani() : [],
  ]);
  const isDraft = draft?.month === month;
  const st = isDraft ? draft.st : saved;
  const inMonth = doklady.filter((d) => d.month === month);
  const res = st ? reconcile(st.txs, { doklady, prijmy, zapujcky, vyrovnani, resolved }, { from: `${month}-01`, to: `${month}-31` }) : null;
  const dateIssues = res ? res.matched.filter((m) => m.kind === "doklad" && m.dateDiff !== 0 && !resolved[m.tx.id]?.keepDate) : [];
  const amountIssues = res ? res.matched.filter((m) => m.amountDiff && Math.abs(m.amountDiff) >= 0.01) : [];
  const noFile = inMonth.filter((d) => d.typ !== "vyber" && !d.fromSheet && !(d.files || []).length);
  const gaps = numberGaps(inMonth);
  const open = res ? res.unmatchedTx.length + dateIssues.length + res.missingInBank.length : null;
  return { st, isDraft, res, resolved, inMonth, dateIssues, amountIssues, noFile, gaps, open, uz };
}

/** Řádek na přehledu měsíce: stav kontroly s výpisem. */
export async function kontrolaLine(month) {
  const c = await checkMonth(month);
  if (c.uz) return `<p class="alert"><span class="dot pokladna"></span><a href="#/kontrola/${month}">připraveno pro účetní ${f.dateShort(c.uz.kdy)}</a></p>`;
  if (!c.st) return `<p class="alert"><a class="link" href="#/kontrola/${month}">nahrát výpis z banky a zkontrolovat měsíc ›</a></p>`;
  if (c.isDraft) return `<p class="alert"><span class="dot pend"></span><a class="link" href="#/kontrola/${month}">načtený výpis čeká na uložení ›</a></p>`;
  if (c.open) return `<p class="alert"><span class="dot pend"></span><a class="link" href="#/kontrola/${month}">kontrola s výpisem: ${f.plural(c.open, "věc", "věci", "věcí")} k vyřešení ›</a></p>`;
  return `<p class="alert"><span class="dot pokladna"></span><a class="link" href="#/kontrola/${month}">výpis sedí ›</a></p>`;
}

function txRow(tx, actions) {
  return h`<div class="row">
    <div class="t"><div class="name">${esc(tx.name || (tx.amount < 0 ? "odchozí platba" : "příchozí platba"))}</div>
      <div class="meta">${f.dateShort(tx.date)}${tx.vs ? ` · VS ${esc(tx.vs)}` : ""}${tx.note ? ` · ${esc(tx.note)}` : ""}</div>
      <div class="acts">${actions}</div></div>
    <div class="r ${tx.amount > 0 ? "plus" : ""}">${tx.amount > 0 ? "+" : "−"}${f.kc(Math.abs(tx.amount))}</div>
  </div>`;
}

export async function viewKontrola(month) {
  const c = await checkMonth(month);
  const back = `#/kontrola/${month}`;
  const ok = (cond) => `<span class="dot ${cond ? "pokladna" : "pend"}"></span>`;
  const issues = c.res ? c.res.unmatchedTx : [];
  const out = issues.filter((t) => t.amount < 0);
  const inc = issues.filter((t) => t.amount > 0);
  const ignored = c.res ? c.res.matched.filter((m) => m.kind === "ignore").map((m) => m.tx) : [];
  // vydané faktury, na které čekáme: platby z výpisu, které k nim sedí
  const expMatches = matchExpected(inc, await store.ocekavane());
  const expByTx = new Map(expMatches.map((m) => [m.tx.id, m.exp]));

  $view.innerHTML = h`
    <main>
      <div class="month"><h1>kontrola · ${f.monthLabel(month)}</h1>
        <a class="chev" href="#/kontrola/${f.shiftMonth(month, -1)}" aria-label="předchozí měsíc">${ICON.left}</a>
        <a class="chev" href="#/kontrola/${f.shiftMonth(month, 1)}" aria-label="další měsíc">${ICON.right}</a></div>

      <section class="card">
        <h2>výpis z banky</h2>
        ${c.isDraft ? h`<p class="muted">${f.date(c.st.from)} – ${f.date(c.st.to)} · ${f.plural(c.st.txs.length, "platba", "platby", "plateb")} · ${c.res.matched.length} sedí</p>
          <div class="msg warn">výpis je načtený, ale ještě <b>není uložený</b>. projdi si to níž a dej uložit. platby bez dokladu pak uvidíš na přehledu měsíce a doklady k nim můžeš dofotit postupně.</div>
          <div class="hrow wrap"><button class="btn small" data-act="save-st">uložit kontrolu</button><button class="btn ghost small" data-act="drop-st">zahodit</button></div>`
        : c.st ? h`<p class="muted">${f.date(c.st.from)} – ${f.date(c.st.to)} · ${f.plural(c.st.txs.length, "platba", "platby", "plateb")} · ${c.res.matched.length} sedí · <span class="dot pokladna"></span>uloženo</p>
          <button class="btn sec small" data-act="upload">${ICON.upload}nahrát nový výpis</button>`
        : h`<p class="muted">stáhni si z banky výpis za měsíc (<b>GPC</b>, <b>XML</b> nebo <b>CSV</b>) a nahraj ho sem. appka ho porovná s doklady a řekne ti, co chybí. výpis zůstává jen v telefonu.</p>
          <div class="hrow wrap"><button class="btn small" data-act="upload">${ICON.upload}nahrát výpis</button>
          ${store.mode === "demo" ? `<button class="btn sec small" data-act="demo">zkusit zkušební výpis</button>` : ""}</div>`}
      </section>

      ${c.st && !c.open && !c.amountIssues.length ? `<p class="alert"><span class="dot pokladna"></span>všechny platby ve výpisu sedí s doklady.</p>` : ""}

      ${out.length ? h`<h2 class="section-h">platby kartou bez dokladu · ${out.length}</h2>
        <div class="list">${out.map((tx) => txRow(tx, `
          <button class="chip" data-tx="${esc(tx.id)}" data-do="doklad">zapsat, doklad dodám</button>
          <button class="chip" data-tx="${esc(tx.id)}" data-do="vyber">výběr hotovosti</button>
          <button class="chip" data-tx="${esc(tx.id)}" data-do="more">jiné…</button>`)).join("")}</div>` : ""}

      ${expMatches.length ? h`<h2 class="section-h"><span class="dot pokladna"></span>zaplacené očekávané příjmy · ${expMatches.length}</h2>
        <p class="muted small">${c.isDraft ? "po uložení kontroly se zapíšou jako příjmy samy." : "klepni na potvrdit a zapíšou se jako příjmy."}</p>
        <div class="list">${expMatches.map(({ tx, exp }) => txRow(tx, `<span class="pill">${esc(exp.co)}</span>${c.isDraft ? "" : ` <button class="chip on" data-tx="${esc(tx.id)}" data-do="exp">potvrdit</button>`}`)).join("")}</div>` : ""}

      ${inc.filter((t) => !expByTx.has(t.id)).length ? h`<h2 class="section-h">příchozí platby, které appka nezná · ${inc.filter((t) => !expByTx.has(t.id)).length}</h2>
        <div class="list">${inc.filter((t) => !expByTx.has(t.id)).map((tx) => txRow(tx, `
          <button class="chip" data-tx="${esc(tx.id)}" data-do="prijem">zapsat jako příjem</button>
          <button class="chip" data-tx="${esc(tx.id)}" data-do="zapujcka">zápůjčka</button>
          <button class="chip" data-tx="${esc(tx.id)}" data-do="ignore">nezapisovat</button>`)).join("")}</div>` : ""}

      ${ignored.length ? h`<h2 class="section-h mt">nezapsané do účetnictví · ${ignored.length}</h2>
        <p class="muted small">tyhle platby jsi označil, že se nezapisují, takže nejsou v dokladech ani v příjmech. když do účetnictví patří, zapiš je.</p>
        <div class="list">${ignored.map((tx) => txRow(tx, `
          ${tx.amount < 0 ? `<button class="chip on" data-tx="${esc(tx.id)}" data-do="bez">zapsat do dokladů</button>` : `<button class="chip on" data-tx="${esc(tx.id)}" data-do="prijem">zapsat jako příjem</button>`}
          <button class="chip" data-tx="${esc(tx.id)}" data-do="unignore">vrátit mezi nevyřešené</button>`)).join("")}</div>` : ""}

      ${c.dateIssues.length ? h`<h2 class="section-h">datum platby nesedí · ${c.dateIssues.length}</h2>
        <div class="list">${c.dateIssues.map((m) => h`<div class="row">
          <span class="no">${m.item.num}</span>
          <div class="t"><div class="name">${esc(m.item.co)}</div>
            <div class="meta">v appce ${f.dateShort(m.item.kdy)} · v bance ${f.dateShort(m.tx.date)}</div>
            <div class="acts"><button class="chip on" data-fix="${esc(m.item.id)}|${m.tx.date}">opravit na ${f.dateShort(m.tx.date)}</button>
              <button class="chip" data-keep="${esc(m.tx.id)}">nechat</button></div></div>
          <div class="r">${f.kc(m.item.kolik)}</div></div>`).join("")}</div>` : ""}

      ${c.amountIssues.length ? h`<h2 class="section-h">částka se liší (kurz) · ${c.amountIssues.length}</h2>
        <div class="list">${c.amountIssues.map((m) => h`<a class="row" href="#/doklad/${esc(m.item.id)}">
          <span class="no">${m.item.num || ""}</span>
          <div class="t"><div class="name">${esc(m.item.co)}</div><div class="meta">v appce ${f.kc(m.item.kolik)} · v bance ${f.kc(Math.abs(m.tx.amount))}</div></div>
          <div class="r">${m.amountDiff > 0 ? "+" : ""}${f.kc(m.amountDiff)}</div></a>`).join("")}</div>` : ""}

      ${c.res?.missingInBank.length ? h`<h2 class="section-h">doklady kartou, které ve výpisu nejsou · ${c.res.missingInBank.length}</h2>
        <p class="lead">možná se platilo jindy, jinou kartou, nebo je v dokladu překlep v částce.</p>
        <div class="list">${c.res.missingInBank.map((d) => h`<a class="row" href="#/doklad/${esc(d.id)}">
          <span class="no">${d.num}</span>
          <div class="t"><div class="name">${esc(d.co)}</div><div class="meta">${f.dateShort(d.kdy)}</div></div>
          <div class="r">${f.kc(d.kolik)}</div></a>`).join("")}</div>` : ""}

      <h2 class="section-h">uzávěrka pro účetní</h2>
      <section class="card checklist">
        <p>${ok(!!c.st)}výpis z banky ${c.st ? "nahraný" : "zatím chybí"}</p>
        <p>${ok(c.st && !issues.length)}${!c.st ? "platby zatím nejde zkontrolovat" : issues.length ? `${f.plural(issues.length, "platba nemá", "platby nemají", "plateb nemá")} doklad` : "každá platba má doklad"}</p>
        <p>${ok(!c.gaps.length)}${c.gaps.length ? `v číslování chybí ${c.gaps.join(", ")}` : "číslování bez děr"}</p>
        <p>${ok(!c.noFile.length)}${c.noFile.length ? `${f.plural(c.noFile.length, "doklad nemá", "doklady nemají", "dokladů nemá")} soubor` : "všechny doklady mají soubor"}</p>
        ${c.uz ? h`<div class="msg ok">připraveno pro účetní ${f.date(c.uz.kdy)}</div><button class="btn ghost small" data-act="reopen">otevřít měsíc znovu</button>`
          : `<button class="btn small mt" data-act="close">označit jako připravené pro účetní</button>`}
      </section>
    </main>`;

  function openDraft(st) {
    const m = statementMonth(st, month);
    draft = { month: m, st };
    if (m !== month) { toast(`výpis je za ${f.monthLabel(m)}`); location.hash = `#/kontrola/${m}`; }
    else viewKontrola(month);
  }

  let confirmClose = false;
  $view.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const act = b.dataset.act;
    if (act === "upload") {
      const file = await pickFile(".gpc,.GPC,.xml,.XML,.csv,.CSV,.txt,text/plain,text/csv,text/xml,application/xml,application/octet-stream");
      if (!file) return;
      const st = parseStatement(decodeStatement(await file.arrayBuffer()), file.name);
      if (!st.txs.length) return toast("v souboru jsem nenašel žádné platby. zkus výpis v jiném formátu (GPC, XML nebo CSV) a případně mi ho pošli.");
      return openDraft({ ...st, fileName: file.name });
    }
    if (act === "demo") {
      const st = parseGPC(demoGPC(month, await store.allDoklady(), await store.allPrijmy(), await store.zapujcky()));
      return openDraft({ ...st, fileName: "zkusebni.gpc" });
    }
    if (act === "save-st") {
      await store.saveStatement(month, draft.st);
      draft = null;
      let conf = 0;
      for (const { tx, exp } of expMatches) {
        try { await store.confirmOcekavany(exp.id, { kdy: tx.date, kolik: tx.amount, txId: tx.id }); conf++; } catch (e) { toast(e.message); }
      }
      if (conf) toast(`${f.plural(conf, "očekávaný příjem potvrzen", "očekávané příjmy potvrzeny", "očekávaných příjmů potvrzeno")} z výpisu`);
      const n = (await pendingPayments(month)).length;
      toast(n ? `uloženo. ${f.plural(n, "platba čeká", "platby čekají", "plateb čeká")} na doklad` : "uloženo, všechno sedí");
      location.hash = `#/doklady/${month}`;
      return;
    }
    if (act === "drop-st") { draft = null; return viewKontrola(month); }
    if (act === "close") {
      const blockers = (c.st ? 0 : 1) + issues.length + c.gaps.length + c.noFile.length;
      if (blockers && !confirmClose) {
        confirmClose = true;
        b.textContent = "pořád něco chybí. klepni znovu, jestli i tak";
        return;
      }
      await store.setUzaverka(month, { kdy: f.today() });
      toast(`${f.monthLabel(month)} je připravený pro účetní`);
      return viewKontrola(month);
    }
    if (act === "reopen") { await store.setUzaverka(month, null); return viewKontrola(month); }
    if (b.dataset.fix) {
      const [id, date] = b.dataset.fix.split("|");
      await store.fixDate(id, date);
      toast(`datum opraveno na ${f.date(date)}`);
      return viewKontrola(month);
    }
    if (b.dataset.keep) { await store.resolve(b.dataset.keep, { keepDate: true }); return viewKontrola(month); }

    const tx = c.st?.txs.find((t) => t.id === b.dataset.tx);
    if (!tx) return;
    const amount = Math.abs(tx.amount);
    switch (b.dataset.do) {
      case "exp": {
        const exp = expByTx.get(tx.id);
        if (!exp) return;
        b.textContent = "zapisuju…";
        try { await store.confirmOcekavany(exp.id, { kdy: tx.date, kolik: amount, txId: tx.id }); toast(`příjem ${f.kc(amount)} zapsán`); } catch (e) { toast(e.message); }
        viewKontrola(month);
        break;
      }
      case "doklad":
        state.pending = [];
        state.prefill = { co: tx.name, kolik: amount, kdy: tx.date, vs: tx.vs, back };
        location.hash = "#/novy";
        break;
      case "vyber":
        await addVyber(amount, tx.date, "");
        viewKontrola(month);
        break;
      case "bez":
        openBez(tx, back);
        break;
      case "unignore":
        await store.resolve(tx.id, null);
        viewKontrola(month);
        break;
      case "prijem":
        if (c.resolved[tx.id]) await store.resolve(tx.id, null);
        state.prefill = { co: tx.name, kolik: amount, kdy: tx.date, back };
        location.hash = `#/prijem/${monthOf(tx.date)}`;
        break;
      case "zapujcka":
        state.prefill = { kolik: amount, kdy: tx.date, back };
        location.hash = "#/zapujcka/nova";
        break;
      case "ignore":
        await store.resolve(tx.id, { type: "ignore", label: "nezapisovat" });
        viewKontrola(month);
        break;
      case "more":
        otherPaymentActions(tx, () => viewKontrola(month));
        break;
    }
  };
}

// ---------- výběr hotovosti ----------

async function addVyber(kolik, kdy, pozn) {
  const month = monthOf(kdy);
  const rec = await store.addDoklad({
    typ: "vyber", num: await store.nextNumber(month), co: "výběr hotovosti", kolik, eur: null, kdy,
    uhrada: "karta", platil: null, pozn, kategorie: "výběr hotovosti", akce: null, files: [],
  });
  toast(`výběr hotovosti ${f.kc(kolik)} zapsán jako č. ${rec.num}`);
  return rec;
}

export async function viewVyber(month) {
  const kdy = month === monthOf(f.today()) ? f.today() : `${month}-01`;
  $view.innerHTML = h`
    <main>
      <a class="back" href="#/doklady/${month}">${ICON.left}${f.monthLabel(month)}</a>
      <h1 class="title">výběr hotovosti</h1>
      <p class="lead">peníze vybrané z firemní karty. doklad k tomu není, stačí výpis z banky. v tabulce bude řádek bez souboru.</p>
      <div class="row2">
        <div class="field"><label for="kolik">kolik (Kč)</label><input id="kolik" inputmode="decimal" placeholder="0,00"></div>
        <div class="field"><label for="kdy">kdy</label><input id="kdy" type="date" value="${kdy}"></div>
      </div>
      <div class="field"><label for="pozn">na co (nepovinné)</label><input id="pozn" placeholder="např. drobné na Giro" autocomplete="off"></div>
      <div id="warn"></div>
    </main>
    <div class="cta"><button class="btn" data-act="save">uložit</button></div>`;
  $view.onclick = async (e) => {
    if (!e.target.closest("[data-act=save]")) return;
    const kolik = parseAmount(document.getElementById("kolik").value);
    const date = document.getElementById("kdy").value || f.today();
    if (!kolik || kolik <= 0) { document.getElementById("warn").innerHTML = `<div class="msg err">vyplň částku</div>`; return; }
    await addVyber(kolik, date, document.getElementById("pozn").value.trim());
    location.hash = `#/doklady/${monthOf(date)}`;
  };
}

// ---------- zápůjčky ----------

function zbyva(z) {
  return Number(z.kolik) - (z.splatky || []).reduce((s, x) => s + Number(x.kolik), 0);
}

export async function viewZapujcky() {
  const list = await store.zapujcky();
  const per = new Map();
  for (const z of list) {
    const p = per.get(z.who) || { who: z.who, pujceno: 0, zbyva: 0 };
    p.pujceno += Number(z.kolik);
    p.zbyva += zbyva(z);
    per.set(z.who, p);
  }
  $view.innerHTML = h`
    <main>
      <h1 class="title">zápůjčky</h1>
      <p class="lead">peníze, které někdo z vás půjčil firmě. nejsou to příjmy, firma je vrací. účetní k nim potřebuje smlouvu.</p>
      ${per.size ? `<div class="people">${[...per.values()].map((p) => `<div class="person"><small>${esc(p.who)} · ještě vrátit</small><b>${f.kc(p.zbyva)}</b><small>půjčeno celkem ${f.kc(p.pujceno)}</small></div>`).join("")}</div>` : ""}
      ${list.length ? `<div class="list">${list.map((z) => {
        const rest = zbyva(z);
        return h`<div class="row tap" data-open="${esc(z.id)}">
          <div class="t"><div class="name">${esc(z.who)}${z.pozn ? ` · ${esc(z.pozn)}` : ""}</div>
            <div class="meta">${f.date(z.kdy)} · ${rest <= 0 ? `<span class="dot pokladna"></span>vráceno celé` : `zbývá vrátit ${f.kc(rest)}`}${(z.files || []).length ? "" : ` <span class="pill warn">chybí smlouva</span>`}</div>
            ${rest > 0 ? `<div class="acts"><button class="chip" data-repaid="${esc(z.id)}">vráceno</button></div>` : ""}</div>
          <div class="r">${f.kc(z.kolik)}</div></div>`;
      }).join("")}</div>` : `<div class="empty">žádné zápůjčky. firma žije z vlastního.</div>`}
      ${store.findLoanRows ? `<p class="mt"><a class="btn sec small" href="#/zapujcky/nacist">načíst zápůjčky z měsíčních listů</a></p>` : ""}
    </main>
    <div class="cta"><a class="btn" href="#/zapujcka/nova">nová zápůjčka</a></div>`;
  $view.onclick = async (e) => {
    const r = e.target.closest("[data-repaid]");
    if (r) {
      const z = list.find((x) => x.id === r.dataset.repaid);
      await store.addSplatka(z.id, { kolik: zbyva(z), kdy: f.today() });
      toast(`${z.who}: vráceno ${f.kc(zbyva(z))} (dnes). datum jde změnit v detailu.`);
      return viewZapujcky();
    }
    const row = e.target.closest("[data-open]");
    if (row) location.hash = `#/zapujcka/${row.dataset.open}`;
  };
}

function zapFileName(z, ext, suffix = "smlouva") {
  return `${z.month}_Z${String(z.num).padStart(2, "0")}_${suffix}.${ext}`;
}

export async function viewZapujckaNova() {
  const pre = state.prefill;
  state.prefill = null;
  const people = await store.people();
  let who = people[0] || "";
  let file = null;
  const render = () => {
    $view.innerHTML = h`
      <main>
        <a class="back" href="${pre?.back || "#/zapujcky"}">${ICON.left}zpět</a>
        <h1 class="title">nová zápůjčka</h1>
        <p class="lead">stačí zapsat, kdo kolik půjčil. až firma peníze vrátí, klepneš u zápůjčky na „vráceno“.</p>
        <div class="field"><span class="lbl">kdo půjčil</span>
          <div class="choice">${people.map((p) => `<button type="button" class="${p === who ? "on" : ""}" data-who="${esc(p)}">${esc(p)}</button>`).join("")}</div></div>
        <div class="row2">
          <div class="field"><label for="kolik">kolik (Kč)</label><input id="kolik" inputmode="decimal" placeholder="0,00" value="${pre?.kolik ? f.amountInput(pre.kolik) : ""}"></div>
          <div class="field"><label for="kdy">kdy přišly peníze firmě</label><input id="kdy" type="date" value="${pre?.kdy || f.today()}"></div>
        </div>
        <div class="field"><label for="pozn">na co (nepovinné)</label><input id="pozn" autocomplete="off" placeholder="např. výroba dresů"></div>
        <div class="field"><span class="lbl">smlouva o zápůjčce</span>
          <div class="hrow"><button type="button" class="btn sec small" data-act="file">${ICON.upload}${file ? "vybrat jinou" : "vybrat soubor"}</button><small class="muted">${file ? esc(file.name) : "můžeš doplnit i později"}</small></div></div>
        <div id="warn"></div>
      </main>
      <div class="cta"><button class="btn" data-act="save">uložit</button></div>`;
  };
  render();
  const keep = () => ({ kolik: document.getElementById("kolik").value, kdy: document.getElementById("kdy").value, pozn: document.getElementById("pozn").value });
  const restore = (v) => { document.getElementById("kolik").value = v.kolik; document.getElementById("kdy").value = v.kdy; document.getElementById("pozn").value = v.pozn; };
  $view.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.who) { const v = keep(); who = b.dataset.who; render(); restore(v); }
    if (b.dataset.act === "file") { const v = keep(); file = (await pickFile()) || file; render(); restore(v); }
    if (b.dataset.act === "save") {
      const kolik = parseAmount(document.getElementById("kolik").value);
      if (!kolik || kolik <= 0 || !who) { document.getElementById("warn").innerHTML = `<div class="msg err">vyplň, kdo půjčil a kolik</div>`; return; }
      const z = await store.addZapujcka({ who, kolik, kdy: document.getElementById("kdy").value || f.today(), pozn: document.getElementById("pozn").value.trim(), files: [] });
      if (file) await store.addZapujckaFile(z.id, { name: zapFileName(z, extensionOf(file.name, file.type)), mime: file.type, size: file.size, blob: file });
      toast("zápůjčka uložena");
      location.hash = pre?.back || "#/zapujcky";
    }
  };
}

export async function viewZapujcka(id) {
  const z = (await store.zapujcky()).find((x) => x.id === id);
  if (!z) { $view.innerHTML = `<main><div class="empty">tahle zápůjčka tu není.</div></main>`; return; }
  const rest = zbyva(z);
  $view.innerHTML = h`
    <main>
      <a class="back" href="#/zapujcky">${ICON.left}zápůjčky</a>
      <h1 class="title">${esc(z.who)} půjčil firmě</h1>
      <p class="big-amount num">${f.kc(z.kolik)}<small>${f.date(z.kdy)}</small></p>
      <div class="facts">
        <div><span>vráceno</span><b>${f.kc(Number(z.kolik) - rest)}</b></div>
        <div><span>zbývá vrátit</span><b>${rest <= 0 ? `<span class="dot pokladna"></span>nic, vráceno celé` : f.kc(rest)}</b></div>
        ${z.pozn ? `<div><span>na co</span><b>${esc(z.pozn)}</b></div>` : ""}
      </div>
      <h2 class="section-h">smlouva</h2>
      ${(z.files || []).length ? `<ul class="files">${z.files.map((x) => `<li><span class="ext">${esc(extensionOf(x.name, x.mime))}</span><span>${esc(x.name)}</span></li>`).join("")}</ul>`
        : `<p class="alert"><span class="dot pend"></span>smlouva chybí. účetní ji bude chtít.</p>`}
      <button class="btn sec small" data-act="file">${ICON.upload}${(z.files || []).length ? "přidat další soubor" : "nahrát smlouvu"}</button>

      <h2 class="section-h">vrácení</h2>
      ${(z.splatky || []).length ? `<div class="list">${z.splatky.map((s) => `<div class="row"><div class="t"><div class="name">${f.date(s.kdy)}</div></div><div class="r">${f.kc(s.kolik)}</div></div>`).join("")}</div>` : `<p class="muted">zatím nic nevráceno.</p>`}
      ${rest > 0 ? h`<div class="hrow wrap mt"><button class="btn small" data-act="all">vráceno celé (dnes)</button><button class="btn ghost small" data-act="partial">jen část nebo jiný den…</button></div>
      <section class="card mt" id="partial" hidden>
        <h2>zapsat vrácení</h2>
        <div class="row2">
          <div class="field"><label for="skolik">kolik (Kč)</label><input id="skolik" inputmode="decimal" value="${f.amountInput(rest)}"></div>
          <div class="field"><label for="skdy">kdy odešlo</label><input id="skdy" type="date" value="${f.today()}"></div>
        </div>
        <button class="btn small" data-act="splatka">zapsat</button>
      </section>` : ""}
    </main>`;
  $view.onclick = async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "file") {
      const file = await pickFile();
      if (!file) return;
      const n = (z.files || []).length;
      await store.addZapujckaFile(z.id, { name: zapFileName(z, extensionOf(file.name, file.type), n ? `smlouva ${n + 1}` : "smlouva"), mime: file.type, size: file.size, blob: file });
      toast("smlouva přidána");
      viewZapujcka(id);
    }
    if (act === "all") {
      await store.addSplatka(z.id, { kolik: rest, kdy: f.today() });
      toast("zapsáno: vráceno celé");
      return viewZapujcka(id);
    }
    if (act === "partial") { document.getElementById("partial").hidden = false; return; }
    if (act === "splatka") {
      const kolik = parseAmount(document.getElementById("skolik").value);
      if (!kolik || kolik <= 0) return;
      await store.addSplatka(z.id, { kolik: Math.min(kolik, rest), kdy: document.getElementById("skdy").value || f.today() });
      toast("vrácení zapsáno");
      viewZapujcka(id);
    }
  };
}

/** Načtení zápůjček zapsaných dřív v měsíčních listech. Michal každý řádek zkontroluje. */
export async function viewZapujckyImport() {
  $view.innerHTML = `<main><a class="back" href="#/zapujcky">${ICON.left}zápůjčky</a><h1 class="title">načíst z měsíčních listů</h1><p class="muted">hledám v listech řádky se slovy zápůjčka, půjčka, vklad, vrácení…</p></main>`;
  const items = (await store.findLoanRows()).map((x) => ({ ...x, on: true }));
  const people = await store.people();
  const render = () => {
    const owe = new Map();
    for (const it of items.filter((x) => x.on)) owe.set(it.who || "?", (owe.get(it.who || "?") || 0) + (it.typ === "zápůjčka" ? it.kolik : -it.kolik));
    const total = [...owe.values()].reduce((a, b) => a + b, 0);
    $view.innerHTML = h`<main>
      <a class="back" href="#/zapujcky">${ICON.left}zápůjčky</a>
      <h1 class="title">načíst z měsíčních listů</h1>
      ${items.length ? h`<p class="lead">zkontroluj typ a kdo. měsíční listy se nemění, řádky se jen přepíšou do listu Zápůjčky.</p>
        <div class="summary"><div class="total num">${f.kc(total)} <small>· firma by dlužila</small></div>
          <div class="split">${[...owe].map(([w, v]) => `<span>${esc(w)} <b class="num">${f.kc(v)}</b></span>`).join("")}</div></div>
        <div class="list">${items.map((it, i) => h`<div class="row">
          <div class="t"><div class="name">${esc(it.co)}</div>
            <div class="meta">${esc(it.title)} · řádek ${it.row} · ${f.date(it.kdy)}</div>
            <div class="acts">
              <button class="chip ${it.on ? "on" : ""}" data-i="${i}" data-k="on">${it.on ? "načíst" : "vynechat"}</button>
              <button class="chip" data-i="${i}" data-k="typ">${it.typ}</button>
              <select data-i="${i}" data-k="who"><option value="">kdo?</option>${people.map((p) => `<option ${p === it.who ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>
            </div></div>
          <div class="r">${f.kc(it.kolik)}</div></div>`).join("")}</div>`
        : `<div class="empty">v měsíčních listech jsem žádné další zápůjčky nenašel.</div>`}
    </main>
    ${items.length ? `<div class="cta"><button class="btn" data-act="import">načíst vybrané</button></div>` : ""}`;
  };
  render();
  $view.onclick = async (e) => {
    const b = e.target.closest("[data-k]");
    if (b && b.tagName === "BUTTON") {
      const it = items[Number(b.dataset.i)];
      if (b.dataset.k === "on") it.on = !it.on;
      if (b.dataset.k === "typ") it.typ = it.typ === "zápůjčka" ? "vrácení" : "zápůjčka";
      return render();
    }
    if (e.target.closest("[data-act=import]")) {
      const sel = items.filter((x) => x.on);
      if (sel.some((x) => !x.who)) return toast("u každého řádku vyber, kdo půjčil");
      e.target.closest("button").textContent = "načítám…";
      await store.importLoans(sel);
      toast(`načteno ${sel.length} řádků`);
      location.hash = "#/zapujcky";
    }
  };
  $view.onchange = (e) => {
    const sEl = e.target.closest("select[data-k=who]");
    if (sEl) { items[Number(sEl.dataset.i)].who = sEl.value; render(); }
  };
}
