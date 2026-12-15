// gg doklady – část rozšíření, která běží v Gmailu.
// Jen čte, jaké přílohy má otevřený e-mail, a na požádání jednu stáhne (pro popup rozšíření).
// Nic neposílá nikam mimo Gmail a rozšíření.
(() => {
  if (window.__ggGmail) return;
  window.__ggGmail = true;

  const attId = (url) => {
    try {
      const u = new URL(url, location.href);
      return `${u.searchParams.get("th") || u.searchParams.get("permmsgid") || ""}|${u.searchParams.get("attid") || u.searchParams.get("realattid") || url}`;
    } catch { return url; }
  };

  function cardName(el) {
    const card = el.closest("[download_url]") || el.closest(".aQH > span, .aZo") || el;
    const n = card.querySelector?.(".aV3")?.textContent || el.getAttribute("download") || "";
    if (n.trim()) return n.trim();
    const label = el.getAttribute("aria-label") || "";
    const m = /(?:stáhnout|download|příloha|attachment)[:\s]+(.+?)$/i.exec(label);
    return (m ? m[1] : label || el.textContent || "příloha").trim();
  }

  const decode = (s) => {
    let n = String(s || "").trim();
    for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(n); i++) { try { n = decodeURIComponent(n); } catch { break; } }
    return n.replace(/\s+/g, " ");
  };

  /** Název přílohy, která je právě otevřená v náhledu Gmailu (když nějaká je). */
  function openedName(names) {
    if (!/projector=1/.test(location.href)) return null;
    for (const el of document.querySelectorAll('[role="dialog"] *, [aria-modal="true"] *')) {
      if (el.children.length) continue;
      const t = decode(el.textContent);
      const hit = names.find((n) => n.toLowerCase() === t.toLowerCase());
      if (hit) return hit;
    }
    return null;
  }

  function list() {
    const seen = new Map();
    const byName = new Set();
    const add = (name, mime, url) => {
      if (!url) return;
      const key = attId(url);
      const nm = decode(name) || "příloha";
      // stejná příloha bývá v Gmailu víckrát (karta, odkaz, náhled): stačí jednou
      if (seen.has(key) || byName.has(nm.toLowerCase())) return;
      byName.add(nm.toLowerCase());
      seen.set(key, { name: nm, mime: mime || guessMime(nm), url });
    };
    // přílohy v otevřeném e-mailu: Gmail u nich má atribut download_url = "mime:název:adresa"
    for (const el of document.querySelectorAll("[download_url]")) {
      const v = el.getAttribute("download_url") || "";
      const m = /^([^:]*):([^:]*):(https?:.+)$/.exec(v);
      if (m) add(m[2], m[1], m[3]);
    }
    // záloha: odkazy na přílohy (attid=…)
    for (const a of document.querySelectorAll('a[href*="attid="]')) add(cardName(a), "", a.href);
    const subject = document.querySelector("h2.hP")?.textContent?.trim() || document.title.replace(/\s*-\s*[^-]*Gmail.*$/i, "").trim();
    const senders = [...document.querySelectorAll("span.gD")];
    const last = senders[senders.length - 1];
    const sender = last ? (last.getAttribute("name") || last.textContent || "").trim() : "";
    const attachments = [...seen.values()];
    const opened = openedName(attachments.map((a) => a.name));
    if (opened) {
      attachments.forEach((a) => (a.opened = a.name === opened));
      attachments.sort((a, b) => (b.opened ? 1 : 0) - (a.opened ? 1 : 0));
    }
    return { subject, sender, attachments };
  }

  function guessMime(name = "") {
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
    return { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", webp: "image/webp" }[ext] || "";
  }

  async function fetchB64(url) {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error(`Gmail vrátil chybu ${res.status}`);
    const buf = await res.arrayBuffer();
    let bin = "";
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { b64: btoa(bin), type: res.headers.get("content-type") || "" };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, send) => {
    if (msg?.type === "gg-list") { send(list()); return false; }
    if (msg?.type === "gg-fetch") { fetchB64(msg.url).then(send, (e) => send({ error: String(e?.message || e) })); return true; }
    return false;
  });
})();
