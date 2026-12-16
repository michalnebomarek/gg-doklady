// Spojení s Googlem: přihlášení (Google Identity Services), Google Picker,
// Drive API v3 a Sheets API v4. Volá se přímo z prohlížeče, žádný server mezi.
// Přihlašovací údaje vyplní Michal v Nastavení, ukládají se jen v tomhle prohlížeči.

const CFG_KEY = "gg-google-v1";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

export function loadConfig() {
  try {
    return JSON.parse(localStorage.getItem(CFG_KEY)) || {};
  } catch {
    return {};
  }
}

export function saveConfig(patch) {
  const cfg = { ...loadConfig(), ...patch };
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  return cfg;
}

export function clearConfig() {
  localStorage.removeItem(CFG_KEY);
}

/** Je nastaveno tolik, že appka může pracovat s Googlem? */
export function isConnected(cfg = loadConfig()) {
  return !!(cfg.clientId && cfg.sheetId && cfg.rootFolderId);
}

// ---------- načtení skriptů Googlu ----------

const scripts = {};
function loadScript(src) {
  scripts[src] ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error("nepodařilo se načíst přihlášení Googlu. jsi online?"));
    document.head.appendChild(s);
  });
  return scripts[src];
}

// ---------- přihlášení ----------

// Token platí u Googlu hodinu. Ukládá se jen v tomhle prohlížeči, aby se při znovuotevření
// appky do hodiny nemuselo znovu přihlašovat. Scope je jen drive.file (soubory appky).
const TOKEN_KEY = "gg-google-token";
let token = (() => {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY));
    return t && t.expires_at > Date.now() + 60_000 ? t : null;
  } catch { return null; }
})();

/** Je uložený platný token (appka se může rovnou spustit bez přihlašovací obrazovky)? */
export function hasValidToken() {
  return !!(token && token.expires_at > Date.now() + 60_000);
}
let tokenClient = null;

async function getTokenClient() {
  if (tokenClient) return tokenClient;
  await loadScript("https://accounts.google.com/gsi/client");
  const cfg = loadConfig();
  if (!cfg.clientId) throw new Error("chybí Client ID (nastavení → google)");
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: cfg.clientId,
    scope: SCOPE,
    callback: (r) => tokenClient.callback?.(r),
    error_callback: (e) => tokenClient.error_callback?.(e),
  });
  return tokenClient;
}

/** Vrátí platný přístupový token, případně si o něj řekne (okno Googlu). */
export async function getToken(interactive = false) {
  if (token && token.expires_at > Date.now() + 60_000) return token.access_token;
  const client = await getTokenClient();
  const cfg = loadConfig();
  return new Promise((resolve, reject) => {
    let done = false;
    // Pozor: některé prohlížeče hlásí "okno zavřeno" dřív, než Google pošle token
    // (zabezpečení mezi okny). Proto na zavření okna jen chvíli počkáme.
    let closedTimer = null;
    client.callback = (resp) => {
      if (done) return;
      done = true;
      clearTimeout(closedTimer);
      if (resp.error) return reject(new Error(`přihlášení se nepovedlo (${resp.error})`));
      token = { access_token: resp.access_token, expires_at: Date.now() + Number(resp.expires_in || 3600) * 1000 };
      try { localStorage.setItem(TOKEN_KEY, JSON.stringify(token)); } catch { /* nevadí */ }
      saveConfig({ signedIn: true });
      // e-mail účtu jako nápověda pro Google: příště bez výběru účtu
      if (!loadConfig().email) {
        fetch(`${DRIVE}/about?fields=user(emailAddress)`, { headers: { Authorization: `Bearer ${resp.access_token}` } })
          .then((r) => r.json()).then((j) => j?.user?.emailAddress && saveConfig({ email: j.user.emailAddress })).catch(() => {});
      }
      resolve(token.access_token);
    };
    client.error_callback = (err) => {
      if (done) return;
      if (err?.type === "popup_closed") {
        closedTimer = setTimeout(() => {
          if (done) return;
          done = true;
          reject(new Error("přihlašovací okno se zavřelo a Google nevrátil přístup. zkus to prosím znovu."));
        }, 20000);
        return;
      }
      done = true;
      reject(new Error(err?.type === "popup_failed_to_open" ? "prohlížeč zablokoval přihlašovací okno. povol vyskakovací okna pro tuhle stránku." : `přihlášení se nepovedlo (${err?.type || "neznámá chyba"})`));
    };
    client.requestAccessToken({ prompt: interactive && !cfg.signedIn ? "consent" : "", hint: cfg.email || undefined });
  });
}

export function signOut() {
  if (token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token.access_token, () => {});
  token = null;
  localStorage.removeItem(TOKEN_KEY);
  saveConfig({ signedIn: false, email: null });
}

// ---------- volání API ----------

export class GoogleError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const isJson = (b) => b && typeof b === "object" && !(b instanceof Blob) && !(b instanceof FormData) && !(b instanceof ArrayBuffer);

export async function api(url, { method = "GET", body, headers = {}, raw = false } = {}) {
  let tok = await getToken();
  const doFetch = (t) => fetch(url, {
    method,
    headers: { Authorization: `Bearer ${t}`, ...(isJson(body) ? { "Content-Type": "application/json" } : {}), ...headers },
    body: isJson(body) ? JSON.stringify(body) : body,
  });
  let res = await doFetch(tok);
  if (res.status === 401) {
    token = null;
    localStorage.removeItem(TOKEN_KEY);
    tok = await getToken(true);
    res = await doFetch(tok);
  }
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).error?.message || msg; } catch { /* nic */ }
    throw new GoogleError(res.status, `Google odpověděl chybou: ${msg}`);
  }
  return raw ? res : res.status === 204 ? null : res.json();
}

// ---------- kontrola API klíče ----------

/** Odstraní mezery a neviditelné znaky, které se občas zkopírují s klíčem. */
export function cleanKey(k) {
  return String(k || "").replace(/[\s\u00A0\u200B-\u200D\u2060\uFEFF]/g, "");
}

/**
 * Ověří API klíč přímo u Googlu (bez přihlášení, žádná data). Zeptá se Drive API
 * na neexistující soubor a podle odpovědi pozná, jestli je klíč platný,
 * jestli ho Google pustí z téhle adresy a z jakého je projektu.
 * Vrací { ok, text, project }.
 */
export async function checkApiKey(key = loadConfig().apiKey, appId = loadConfig().appId) {
  key = cleanKey(key);
  if (!/^AIza[0-9A-Za-z_-]{35}$/.test(key)) {
    return { ok: false, text: `klíč nemá správný tvar (má začínat AIza a mít 39 znaků, tenhle má ${key.length}). zkopíruj ho znovu tlačítkem „Show key“ v Google Cloud.` };
  }
  let body = {};
  try {
    const r = await fetch(`${DRIVE}/files/gg-doklady-test-klice?key=${encodeURIComponent(key)}`);
    body = await r.json().catch(() => ({}));
  } catch {
    return { ok: false, text: "nepodařilo se spojit s Googlem. zkontroluj internet." };
  }
  const err = body.error || {};
  const details = err.details || [];
  const info = details.find((d) => d.reason) || {};
  const reason = info.reason || (err.errors && err.errors[0] && err.errors[0].reason) || "";
  const consumer = (info.metadata && info.metadata.consumer) || "";
  const project = (consumer.match(/projects\/(\d+)/) || [])[1] || "";
  const other = project && appId && project !== String(appId)
    ? ` pozor: klíč patří projektu číslo ${project}, ale v appce máš číslo ${appId}. klíč a číslo musí být ze stejného projektu.`
    : "";
  if (reason === "API_KEY_INVALID" || /API key not valid/i.test(err.message || "")) {
    return { ok: false, text: "Google tenhle klíč nezná. buď je v něm překlep, nebo byl smazaný či znovu vygenerovaný. v Google Cloud > Credentials klikni u klíče na „Show key“ a zkopíruj ho znovu." };
  }
  if (reason === "API_KEY_HTTP_REFERRER_BLOCKED") {
    return { ok: false, project, text: `klíč je platný, ale Google ho z téhle adresy nepustí. u klíče v „Application restrictions > Websites“ musí být přesně https://michalnebomarek.github.io/*${other}` };
  }
  if (reason === "API_KEY_ANDROID_APP_BLOCKED" || reason === "API_KEY_IOS_APP_BLOCKED" || reason === "API_KEY_IP_ADDRESS_BLOCKED") {
    return { ok: false, project, text: `klíč má špatný typ omezení. v „Application restrictions“ zvol „Websites“ (ne Android, iOS ani IP).${other}` };
  }
  // SERVICE_BLOCKED = klíč je platný, jen nesmí na Drive (smí jen na Picker) – to je v pořádku.
  // 404 / SERVICE_DISABLED / chybějící přihlášení = klíč prošel kontrolou.
  return { ok: !other, project, text: other ? other.trim() : `klíč je v pořádku${project ? ` (projekt ${project})` : ""}.` };
}

// ---------- Google Picker ----------

/**
 * Otevře výběr z Disku. kind: "sheet" | "folder" | "folders".
 * Vrací [{ id, name }] nebo [] při zrušení.
 */
export async function pick(kind, title) {
  const cfg = loadConfig();
  const tok = await getToken(true);
  await loadScript("https://apis.google.com/js/api.js");
  await new Promise((r) => window.gapi.load("picker", r));
  const g = window.google.picker;
  let view;
  if (kind === "sheet") {
    view = new g.DocsView(g.ViewId.SPREADSHEETS).setMode(g.DocsViewMode.LIST);
  } else {
    view = new g.DocsView(g.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes("application/vnd.google-apps.folder").setMode(g.DocsViewMode.LIST);
  }
  return new Promise((resolve, reject) => {
    const shown = setTimeout(() => {
      if (!document.querySelector(".picker-dialog, .picker.modal-dialog, iframe[src*='docs.google.com/picker']")) {
        reject(new Error("okno pro výběr z disku se neotevřelo. zkontroluj v Google Cloud, že je zapnutá Google Picker API a že API klíč má povolenou adresu https://michalnebomarek.github.io/*"));
      }
    }, 15000);
    const builder = new g.PickerBuilder()
      .addView(view)
      .setOAuthToken(tok)
      .setDeveloperKey(cleanKey(cfg.apiKey))
      .setAppId(cfg.appId)
      .setLocale("cs")
      .setTitle(title)
      .setOrigin(`${location.protocol}//${location.host}`)
      .setCallback((data) => {
        clearTimeout(shown);
        if (data.action === g.Action.PICKED) resolve(data.docs.map((d) => ({ id: d.id, name: d.name })));
        else if (data.action === g.Action.CANCEL) resolve([]);
      });
    if (kind === "folders") builder.enableFeature(g.Feature.MULTISELECT_ENABLED);
    builder.build().setVisible(true);
  });
}

// ---------- Drive ----------

const FOLDER = "application/vnd.google-apps.folder";
const q = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function listChildren(folderId, { foldersOnly = false } = {}) {
  const query = `'${q(folderId)}' in parents and trashed = false${foldersOnly ? ` and mimeType = '${FOLDER}'` : ""}`;
  const out = [];
  let pageToken = "";
  do {
    const r = await api(`${DRIVE}/files?q=${encodeURIComponent(query)}&fields=nextPageToken,files(id,name,mimeType,webViewLink)&pageSize=200${pageToken ? `&pageToken=${pageToken}` : ""}`);
    out.push(...r.files);
    pageToken = r.nextPageToken || "";
  } while (pageToken);
  return out;
}

export async function createFolder(name, parentId) {
  return api(`${DRIVE}/files?fields=id,name,webViewLink`, { method: "POST", body: { name, mimeType: FOLDER, parents: [parentId] } });
}

/** Najde podsložku podle názvu (jen mezi tím, co appka vidí), jinak ji založí. */
export async function ensureFolder(name, parentId) {
  const found = (await listChildren(parentId, { foldersOnly: true })).find((f) => f.name === name);
  return found || createFolder(name, parentId);
}

/** Nahraje soubor. Nikdy nepřepisuje: když název ve složce už je, přidá číslo. */
export async function uploadFile(file, name, folderId) {
  const taken = new Set((await listChildren(folderId)).map((f) => f.name));
  let finalName = name;
  for (let i = 2; taken.has(finalName); i++) finalName = name.replace(/(\.[^.]+)$/, ` (${i})$1`);
  const meta = { name: finalName, parents: [folderId] };
  // multipart/related podle dokumentace Drive API: metadata + obsah souboru
  const boundary = `gg${Date.now()}${Math.random().toString(16).slice(2)}`;
  const enc = new TextEncoder();
  const head = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${file.type || "application/octet-stream"}\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--`);
  const data = new Uint8Array(await file.arrayBuffer());
  const body = new Uint8Array(head.length + data.length + tail.length);
  body.set(head, 0);
  body.set(data, head.length);
  body.set(tail, head.length + data.length);
  return api(`${UPLOAD}/files?uploadType=multipart&fields=id,name,webViewLink`, { method: "POST", body: body.buffer, headers: { "Content-Type": `multipart/related; boundary=${boundary}` } });
}

export const folderUrl = (id) => `https://drive.google.com/drive/folders/${id}`;

// ---------- Sheets ----------

/** Přesune soubor do koše na Disku (dá se 30 dní obnovit). Jen soubory, které nahrála appka. */
export async function trashFile(fileId) {
  return api(`${DRIVE}/files/${encodeURIComponent(fileId)}?fields=id`, { method: "PATCH", body: { trashed: true } });
}

/** Přejmenuje soubor na Disku. */
export async function renameFile(fileId, name) {
  return api(`${DRIVE}/files/${encodeURIComponent(fileId)}?fields=id,name,webViewLink`, { method: "PATCH", body: { name } });
}

/** Přesune soubor appky do jiné složky a zároveň přejmenuje (nic se nemaže ani nekopíruje). */
export async function moveFile(fileId, name, toFolderId, fromFolderId) {
  const q = `addParents=${encodeURIComponent(toFolderId)}${fromFolderId ? `&removeParents=${encodeURIComponent(fromFolderId)}` : ""}`;
  return api(`${DRIVE}/files/${encodeURIComponent(fileId)}?${q}&fields=id,name,webViewLink`, { method: "PATCH", body: { name } });
}

export async function sheetMeta(sheetId) {
  return api(`${SHEETS}/${sheetId}?fields=properties(title,locale),sheets.properties`);
}

export async function getValues(sheetId, range, render = "UNFORMATTED_VALUE") {
  const r = await api(`${SHEETS}/${sheetId}/values/${encodeURIComponent(range)}?valueRenderOption=${render}&dateTimeRenderOption=FORMATTED_STRING`);
  return r.values || [];
}

export async function batchGet(sheetId, ranges, render = "UNFORMATTED_VALUE") {
  if (!ranges.length) return [];
  const qs = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join("&");
  const r = await api(`${SHEETS}/${sheetId}/values:batchGet?${qs}&valueRenderOption=${render}&dateTimeRenderOption=FORMATTED_STRING`);
  return (r.valueRanges || []).map((v) => v.values || []);
}

export async function getFormulas(sheetId, range) {
  return getValues(sheetId, range, "FORMULA");
}

export async function updateValues(sheetId, range, values) {
  return api(`${SHEETS}/${sheetId}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, { method: "PUT", body: { range, values } });
}

/** Výšky řádků (px) v rozsahu, jen pro kopírování vzhledu. */
export async function rowHeights(sheetId, range) {
  const r = await api(`${SHEETS}/${sheetId}?ranges=${encodeURIComponent(range)}&fields=sheets(data(rowMetadata(pixelSize)))`);
  return (r.sheets?.[0]?.data?.[0]?.rowMetadata || []).map((m) => m.pixelSize);
}

export async function batchUpdateValues(sheetId, data) {
  return api(`${SHEETS}/${sheetId}/values:batchUpdate`, { method: "POST", body: { valueInputOption: "USER_ENTERED", data } });
}

export async function appendValues(sheetId, range, values, raw = false) {
  return api(`${SHEETS}/${sheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=${raw ? "RAW" : "USER_ENTERED"}&insertDataOption=INSERT_ROWS`, { method: "POST", body: { values } });
}

export async function batchUpdate(sheetId, requests) {
  return api(`${SHEETS}/${sheetId}:batchUpdate`, { method: "POST", body: { requests } });
}

/** 'Listopad 26'!A1:I  – název listu v rozsahu vždy v apostrofech. */
export const rng = (sheet, a1) => `'${sheet.replace(/'/g, "''")}'!${a1}`;

/** Oddělovač argumentů ve vzorcích podle národního prostředí tabulky (cs_CZ používá středník). */
export function argSep(locale = "") {
  return /^(en|ja|zh|ko|th|he|iw|hi)(_|$)/i.test(locale) ? "," : ";";
}
