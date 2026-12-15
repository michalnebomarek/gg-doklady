// gg doklady – okénko rozšíření. Najde přílohy v otevřeném e-mailu v Gmailu
// a vybranou předá appce gg doklady (přes chrome.storage na tomhle počítači, nikam jinam).
import { APP_URL } from "./config.js";

const $main = document.getElementById("main");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const extOf = (name) => (/\.([a-z0-9]{1,5})$/i.exec(name || "")?.[1] || "").toLowerCase();
const USEFUL = /^(pdf|jpe?g|png|heic|webp|gif|tiff?)$/;

async function openApp() {
  const tabs = await chrome.tabs.query({ url: APP_URL + "*" });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: APP_URL });
  }
  window.close();
}

function fallback(text) {
  $main.innerHTML = `<p class="msg">${text}</p><p><button data-act="app">otevřít appku</button></p>`;
}

async function ask(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // Gmail byl otevřený dřív, než se rozšíření nainstalovalo: doplníme skript a zkusíme znovu
    await chrome.scripting.executeScript({ target: { tabId }, files: ["gmail.js"] });
    return chrome.tabs.sendMessage(tabId, msg);
  }
}

function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Je to opravdu soubor (a ne přihlašovací stránka Gmailu)? */
function looksLikeFile(b64, name) {
  const head = atob(b64.slice(0, 16));
  if (extOf(name) === "pdf") return head.startsWith("%PDF");
  return !/^\s*<(!doctype|html)/i.test(head);
}

async function download(tabId, att) {
  const urls = [att.url];
  if (/disp=safe/.test(att.url)) urls.push(att.url.replace("disp=safe", "disp=attd"));
  const errors = [];
  for (const url of urls) {
    // 1) přímo z rozšíření (s přihlášením do Gmailu v tomhle Chromu)
    try {
      const res = await fetch(url, { credentials: "include" });
      if (res.ok) {
        const b64 = toB64(await res.arrayBuffer());
        if (looksLikeFile(b64, att.name)) return b64;
        errors.push("místo souboru přišla stránka");
      } else errors.push(`chyba ${res.status}`);
    } catch (e) { errors.push(e.message); }
    // 2) přes otevřený Gmail
    try {
      const r = await ask(tabId, { type: "gg-fetch", url });
      if (r?.b64 && looksLikeFile(r.b64, att.name)) return r.b64;
      errors.push(r?.error || "místo souboru přišla stránka");
    } catch (e) { errors.push(e.message); }
  }
  throw new Error(errors.join(", "));
}

async function main() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.startsWith("https://mail.google.com/")) {
    return fallback("otevři v Gmailu e-mail s fakturou a klepni na mě znovu.");
  }
  let info;
  try { info = await ask(tab.id, { type: "gg-list" }); } catch { info = null; }
  const atts = (info?.attachments || []).filter((a) => USEFUL.test(extOf(a.name)) || /pdf|image/.test(a.mime || ""));
  if (!atts.length) {
    return fallback("v otevřeném e-mailu nevidím žádnou přílohu (pdf nebo obrázek). otevři e-mail s fakturou. když přílohu vidíš a já ne, stáhni ji a nahraj v appce.");
  }
  $main.innerHTML = `
    ${info.subject ? `<p class="subj">${esc(info.subject)}</p>` : ""}
    ${info.sender ? `<p class="muted small">od: ${esc(info.sender)}</p>` : ""}
    <p class="muted small">${atts.length > 1 ? "přílohy z celé konverzace, vyber tu správnou." : "příloha e-mailu."} <b>výdaj</b> = faktura nebo účtenka, kterou platíš. <b>příjem</b> = tvoje vydaná faktura.</p>
    <ul>${atts.map((a, i) => `<li class="att"><div class="nm"><span class="ext">${esc(extOf(a.name) || "?")}</span><span title="${esc(a.name)}">${esc(a.name)}</span>${a.opened ? `<small class="muted">otevřená</small>` : ""}</div>
      <div class="bt"><button data-i="${i}" data-kind="vydaj">výdaj</button><button class="sec" data-i="${i}" data-kind="prijem">příjem</button></div></li>`).join("")}</ul>
    <p class="muted small">otevře se appka s vyplněným formulářem. u výdaje vybereš zaplaceno nebo k zaplacení, u příjmu přišlo (a kdy) nebo očekávám platbu.</p>
    <div id="err"></div>`;
  $main.onclick = async (e) => {
    const b = e.target.closest("button[data-i]");
    if (!b) return;
    const att = atts[Number(b.dataset.i)];
    const kind = b.dataset.kind === "prijem" ? "prijem" : "vydaj";
    const label = b.textContent;
    $main.querySelectorAll("button").forEach((x) => (x.disabled = true));
    b.textContent = "stahuju…";
    try {
      const b64 = await download(tab.id, att);
      await chrome.storage.local.set({ pending: { kind, name: att.name, mime: att.mime || "", b64, subject: info.subject || "", sender: info.sender || "", at: Date.now() } });
      await openApp();
    } catch (err) {
      document.getElementById("err").innerHTML = `<p class="msg"><span class="dot"></span>přílohu se nepodařilo stáhnout (${esc(err.message)}). stáhni ji ručně a nahraj v appce.</p><p><button data-act="app">otevřít appku</button></p>`;
      $main.querySelectorAll("button[data-i]").forEach((x) => (x.disabled = false));
      b.textContent = label;
    }
  };
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-act=app]")) openApp();
});
main();
