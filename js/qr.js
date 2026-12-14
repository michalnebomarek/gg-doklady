// Hledání QR Platby v dokladu (fotka nebo PDF). Všechno se počítá v telefonu,
// knihovny jsou přibalené v appce (vendor/), nic se nikam neposílá.
import { parseQRPayment } from "./logic.js";

let jsQRPromise = null;
function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  jsQRPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "vendor/jsQR.js";
    s.onload = () => resolve(window.jsQR);
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return jsQRPromise;
}

async function pdfPages(file, maxPages = 2, scale = 2.5) {
  const pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true }).promise;
  const canvases = [];
  for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    canvases.push(c);
  }
  doc.destroy();
  return canvases;
}

async function imageCanvas(file, max) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

function scaled(src, max) {
  const scale = Math.min(1, max / Math.max(src.width, src.height));
  if (scale === 1) return src;
  const c = document.createElement("canvas");
  c.width = Math.round(src.width * scale);
  c.height = Math.round(src.height * scale);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return c;
}

async function decode(canvas) {
  if ("BarcodeDetector" in window) {
    try {
      const det = new window.BarcodeDetector({ formats: ["qr_code"] });
      for (const r of await det.detect(canvas)) if (parseQRPayment(r.rawValue)) return r.rawValue;
    } catch { /* jdeme na jsQR */ }
  }
  const jsQR = await loadJsQR();
  for (const size of [1600, 1000, 2400]) {
    const c = scaled(canvas, size);
    const data = c.getContext("2d").getImageData(0, 0, c.width, c.height);
    const r = jsQR(data.data, c.width, c.height, { inversionAttempts: "dontInvert" });
    if (r?.data && parseQRPayment(r.data)) return r.data;
  }
  return null;
}

/** Najde v souboru QR Platbu. Vrací výsledek parseQRPayment nebo null. */
export async function findPaymentQR(file) {
  try {
    const canvases = file.type === "application/pdf" || /\.pdf$/i.test(file.name)
      ? await pdfPages(file)
      : [await imageCanvas(file, 2400)];
    for (const c of canvases) {
      const text = await decode(c);
      if (text) return parseQRPayment(text);
    }
  } catch (e) {
    console.warn("QR se nepodařilo přečíst", e);
  }
  return null;
}

/** Náhled první stránky PDF jako obrázek (data URL), šířka max px. */
export async function pdfPreview(file, max = 600) {
  try {
    const [c] = await pdfPages(file, 1, 1.5);
    const s = scaled(c, max);
    return s.toDataURL("image/jpeg", 0.8);
  } catch {
    return null;
  }
}
