// gg doklady – část rozšíření, která běží v appce (michalnebomarek.github.io/gg-doklady).
// Předá appce soubor, který jsi v Gmailu poslal přes rozšíření. Soubor nikam jinam nejde.
(() => {
  const ORIGIN = location.origin;
  let ready = false;
  let busy = false;

  async function deliver() {
    if (!ready || busy) return;
    busy = true;
    try {
      const { pending } = await chrome.storage.local.get("pending");
      if (!pending) return;
      await chrome.storage.local.remove("pending"); // jen jednou, i když je appka otevřená ve víc oknech
      if (Date.now() - (pending.at || 0) > 15 * 60 * 1000) return; // starší než 15 minut: zahodit
      const bin = atob(pending.b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      window.postMessage({ source: "gg-ext", type: "file", kind: pending.kind || "vydaj", name: pending.name, mime: pending.mime, bytes: bytes.buffer, subject: pending.subject || "", sender: pending.sender || "" }, ORIGIN, [bytes.buffer]);
    } finally {
      busy = false;
    }
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== ORIGIN || e.data?.source !== "gg-app") return;
    if (e.data.type === "ready") { ready = true; deliver(); }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.pending?.newValue) deliver();
  });
  // appka se ozve „ready“, až bude připravená (i když se načetla dřív než tohle)
  window.postMessage({ source: "gg-ext", type: "hello" }, ORIGIN);
})();
