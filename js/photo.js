// Úprava fotky dokladu: ořez se srovnáním perspektivy (4 rohy), otočení,
// zesvětlení a zvýraznění. A spojení víc fotek do jednoho PDF.
// Všechno se počítá v telefonu.

const MAX_OUT = 2000; // delší strana výsledku v px

// ---------- matematika ----------

/** Homografie, která převede čtverec jednotky (0,0)-(1,1) na čtyřúhelník q (pořadí: lh, ph, pd, ld). */
function squareToQuad(q) {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  let g = 0, hh = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    hh = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return {
    a: p1.x - p0.x + g * p1.x, b: p3.x - p0.x + hh * p3.x, c: p0.x,
    d: p1.y - p0.y + g * p1.y, e: p3.y - p0.y + hh * p3.y, f: p0.y,
    g, h: hh,
  };
}

const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

/** Vyrovná čtyřúhelník quad (v pixelech zdroje) do obdélníku. Vrací canvas. */
export function warp(srcCanvas, quad) {
  const wTop = dist(quad[0], quad[1]), wBot = dist(quad[3], quad[2]);
  const hL = dist(quad[0], quad[3]), hR = dist(quad[1], quad[2]);
  let W = Math.max(wTop, wBot), H = Math.max(hL, hR);
  const k = Math.min(1, MAX_OUT / Math.max(W, H));
  W = Math.max(1, Math.round(W * k));
  H = Math.max(1, Math.round(H * k));

  const sw = srcCanvas.width, sh = srcCanvas.height;
  const src = srcCanvas.getContext("2d").getImageData(0, 0, sw, sh).data;
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const octx = out.getContext("2d");
  const img = octx.createImageData(W, H);
  const dst = img.data;
  const m = squareToQuad(quad);
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const den = m.g * u + m.h * v + 1;
      const sx = (m.a * u + m.b * v + m.c) / den;
      const sy = (m.d * u + m.e * v + m.f) / den;
      // bilineární vzorkování
      const x0 = Math.max(0, Math.min(sw - 2, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(sh - 2, Math.floor(sy)));
      const fx = Math.min(1, Math.max(0, sx - x0)), fy = Math.min(1, Math.max(0, sy - y0));
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * fx;
        const bot = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * fx;
        dst[o + c] = top + (bot - top) * fy;
      }
      dst[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/** Zvýraznění: roztáhne jas tak, aby papír byl bílý a text tmavý. */
export function enhance(canvas) {
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  // pro každý kanál zvlášť: tmavé 1 % -> černá, světlá většina (papír) -> bílá
  const lo = [0, 0, 0], hi = [255, 255, 255];
  for (let c = 0; c < 3; c++) {
    const hist = new Uint32Array(256);
    let total = 0;
    for (let i = c; i < d.length; i += 16) { hist[d[i]]++; total++; }
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.01) { lo[c] = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.12) { hi[c] = v; break; } }
    if (hi[c] - lo[c] < 40) { lo[c] = 0; hi[c] = 255; }
  }
  const k = hi.map((h, c) => 255 / (h - lo[c]));
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) d[i + c] = Math.max(0, Math.min(255, (d[i + c] - lo[c]) * k[c]));
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function rotate90(canvas) {
  const out = document.createElement("canvas");
  out.width = canvas.height;
  out.height = canvas.width;
  const ctx = out.getContext("2d");
  ctx.translate(out.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(canvas, 0, 0);
  return out;
}

async function fileToCanvas(file, max = 2600) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

const toBlob = (canvas, q = 0.85) => new Promise((r) => canvas.toBlob(r, "image/jpeg", q));

// ---------- editor ----------

/**
 * Otevře editor fotky přes celou obrazovku.
 * Vrací Promise<File> s upravenou fotkou, nebo původní soubor, když se úprava zruší.
 */
export async function editPhoto(file) {
  let src;
  try {
    src = await fileToCanvas(file);
  } catch {
    return file; // formát, který prohlížeč neumí (např. HEIC) necháme, jak je
  }
  let enhanceOn = true;
  const inset = 0.06;
  let quad = [
    { x: src.width * inset, y: src.height * inset }, { x: src.width * (1 - inset), y: src.height * inset },
    { x: src.width * (1 - inset), y: src.height * (1 - inset) }, { x: src.width * inset, y: src.height * (1 - inset) },
  ];

  const root = document.createElement("div");
  root.className = "editor";
  root.innerHTML = `
    <div class="ed-top"><button type="button" data-ed="cancel" class="btn ghost small">zrušit</button>
      <span>posuň rohy na okraje dokladu</span></div>
    <div class="ed-stage"><canvas></canvas><svg class="ed-lines"><polygon/></svg>${[0, 1, 2, 3].map((i) => `<div class="ed-h" data-i="${i}"></div>`).join("")}</div>
    <div class="ed-bar">
      <button type="button" class="chip" data-ed="rotate">otočit</button>
      <button type="button" class="chip on" data-ed="enhance">zvýraznit</button>
      <button type="button" class="chip" data-ed="full">celá fotka</button>
      <button type="button" class="btn small" data-ed="done">hotovo</button>
    </div>`;
  document.body.appendChild(root);
  document.body.classList.add("no-scroll");
  const stage = root.querySelector(".ed-stage");
  const canvas = root.querySelector("canvas");
  const poly = root.querySelector("polygon");
  const handles = [...root.querySelectorAll(".ed-h")];
  let scale = 1, offX = 0, offY = 0;

  function layout() {
    const r = stage.getBoundingClientRect();
    scale = Math.min(r.width / src.width, r.height / src.height);
    const w = src.width * scale, hgt = src.height * scale;
    offX = (r.width - w) / 2;
    offY = (r.height - hgt) / 2;
    canvas.width = Math.round(w * devicePixelRatio);
    canvas.height = Math.round(hgt * devicePixelRatio);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${hgt}px`;
    canvas.style.left = `${offX}px`;
    canvas.style.top = `${offY}px`;
    canvas.getContext("2d").drawImage(src, 0, 0, canvas.width, canvas.height);
    draw();
  }
  function draw() {
    const pts = quad.map((p) => ({ x: offX + p.x * scale, y: offY + p.y * scale }));
    poly.setAttribute("points", pts.map((p) => `${p.x},${p.y}`).join(" "));
    pts.forEach((p, i) => { handles[i].style.left = `${p.x}px`; handles[i].style.top = `${p.y}px`; });
  }

  let drag = null;
  stage.addEventListener("pointerdown", (e) => {
    const r = stage.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    // nejbližší roh (velká dotyková plocha)
    let best = -1, bd = 60;
    quad.forEach((p, i) => {
      const d = Math.hypot(offX + p.x * scale - px, offY + p.y * scale - py);
      if (d < bd) { bd = d; best = i; }
    });
    if (best < 0) return;
    drag = best;
    stage.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  stage.addEventListener("pointermove", (e) => {
    if (drag == null) return;
    const r = stage.getBoundingClientRect();
    quad[drag] = {
      x: Math.max(0, Math.min(src.width, (e.clientX - r.left - offX) / scale)),
      y: Math.max(0, Math.min(src.height, (e.clientY - r.top - offY) / scale)),
    };
    draw();
  });
  stage.addEventListener("pointerup", () => (drag = null));
  stage.addEventListener("pointercancel", () => (drag = null));

  const onResize = () => layout();
  window.addEventListener("resize", onResize);
  requestAnimationFrame(layout);

  return new Promise((resolve) => {
    const close = (result) => {
      window.removeEventListener("resize", onResize);
      document.body.classList.remove("no-scroll");
      root.remove();
      resolve(result);
    };
    root.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-ed]");
      if (!b) return;
      const act = b.dataset.ed;
      if (act === "cancel") close(file);
      if (act === "enhance") { enhanceOn = !enhanceOn; b.classList.toggle("on", enhanceOn); }
      if (act === "full") { quad = [{ x: 0, y: 0 }, { x: src.width, y: 0 }, { x: src.width, y: src.height }, { x: 0, y: src.height }]; draw(); }
      if (act === "rotate") {
        const w = src.width, hgt = src.height;
        src = rotate90(src);
        quad = quad.map((p) => ({ x: hgt - p.y, y: p.x }));
        quad = [quad[3], quad[0], quad[1], quad[2]];
        void w;
        layout();
      }
      if (act === "done") {
        b.textContent = "chvilku…";
        await new Promise((r) => setTimeout(r, 30));
        let out = warp(src, quad);
        if (enhanceOn) out = enhance(out);
        const blob = await toBlob(out);
        const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
        close(new File([blob], name, { type: "image/jpeg", lastModified: Date.now() }));
      }
    });
  });
}

// ---------- víc fotek do PDF ----------

/** Spojí JPEG fotky do jednoho PDF (každá fotka = jedna stránka A4 na šířku nebo výšku). */
export async function imagesToPdf(files, name = "doklad.pdf") {
  const pages = [];
  for (const f of files) {
    let c = await fileToCanvas(f, MAX_OUT);
    const jpg = new Uint8Array(await (await toBlob(c, 0.82)).arrayBuffer());
    pages.push({ jpg, w: c.width, h: c.height });
    c = null;
  }
  const enc = new TextEncoder();
  const chunks = [];
  let length = 0;
  const offsets = [];
  const push = (data) => { const b = typeof data === "string" ? enc.encode(data) : data; chunks.push(b); length += b.length; };
  const obj = (n, body) => { offsets[n] = length; push(`${n} 0 obj\n`); body(); push("\nendobj\n"); };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const nPages = pages.length;
  // 1 katalog, 2 stránky, pak pro každou stránku: page, image, content
  const pageIds = pages.map((_, i) => 3 + i * 3);
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push(`<< /Type /Pages /Count ${nPages} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`));
  pages.forEach((p, i) => {
    const id = pageIds[i];
    // A4 v bodech, stránka orientovaná podle fotky
    const portrait = p.h >= p.w;
    const PW = portrait ? 595.28 : 841.89, PH = portrait ? 841.89 : 595.28;
    const k = Math.min(PW / p.w, PH / p.h);
    const dw = p.w * k, dh = p.h * k;
    const content = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${((PW - dw) / 2).toFixed(2)} ${((PH - dh) / 2).toFixed(2)} cm /Im0 Do Q`;
    obj(id, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`));
    obj(id + 1, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpg.length} >>\nstream\n`);
      push(p.jpg);
      push("\nendstream");
    });
    obj(id + 2, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  });
  const total = 3 + nPages * 3;
  const xref = length;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let n = 1; n < total; n++) x += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(x);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new File(chunks, name, { type: "application/pdf", lastModified: Date.now() });
}
