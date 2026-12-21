// The Sign panel: a signature drawn, typed or uploaded becomes a PNG, then
// each click on the page places it there (it stays ready for more pages),
// with keyboard routes to put it in the middle of the page or on every page.
// It can be remembered on this device (savedSignature.ts), if asked.
// Placed signatures are image annotations, moved and resized like the rest.
import { displayRectToUser, displaySize, normRotation } from '../pageGeometry';
import { forgetSignature, loadSignature, saveSignature } from '../savedSignature';
import { byId, type EditorContext } from './context';

type SigMode = 'draw' | 'type' | 'upload' | 'saved';

/**
 * The smallest box holding every pixel more than `threshold` opaque, as
 * inclusive pixel edges; null for a picture with nothing on it.
 */
export function opaqueBounds(data: ArrayLike<number>, width: number, height: number, threshold = 8): { x0: number; y0: number; x1: number; y1: number } | null {
  let mnx = width, mny = height, mxx = -1, mxy = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3]! > threshold) { if (x < mnx) mnx = x; if (x > mxx) mxx = x; if (y < mny) mny = y; if (y > mxy) mxy = y; }
  }
  return mxx < mnx || mxy < mny ? null : { x0: mnx, y0: mny, x1: mxx, y1: mxy };
}

export interface SignPanel {
  /** A signature is ready: a click on the page places it. */
  isPlacing(): boolean;
  /** Stop placing (the panel closed). */
  stopPlacing(): void;
  /** Place the ready signature with its top-left at (cx, cy), CSS px on the page shown. */
  stampAt(id: string, cx: number, cy: number): void;
  /** Forget the signature being placed and clear the pad (a new file). */
  reset(): void;
}

export function setupSign(ctx: EditorContext): SignPanel {
  const annotCanvas = byId('annotCanvas') as HTMLCanvasElement;
  const sigPad = byId('sigPad') as HTMLCanvasElement;
  const sigPadCtx = sigPad.getContext('2d');
  const sigTypePreview = byId('sigTypePreview') as HTMLCanvasElement;
  const sigUploadPreview = byId('sigUploadPreview') as HTMLCanvasElement;
  const sigText = byId('sigText') as HTMLInputElement;
  const sigFont = byId('sigFont') as HTMLSelectElement;
  let sigMode: SigMode = 'draw';
  let pendingSig: { bytes: Uint8Array; aspect: number } | null = null; // created sig, awaiting placement
  let placingSig = false; // true while the Sign panel has a ready signature → click page to stamp
  let sigDrawing = false;

  function setSigMode(m: SigMode, btn?: HTMLElement) {
    sigMode = m;
    const target = btn ?? document.querySelector<HTMLElement>('[data-sigmode="' + m + '"]');
    document.querySelectorAll<HTMLElement>('[data-sigmode]').forEach((x) => {
      x.classList.toggle('active', x === target);
      x.setAttribute('aria-pressed', String(x === target));
    });
    byId('sigDrawWrap').hidden = m !== 'draw';
    byId('sigTypeWrap').hidden = m !== 'type';
    byId('sigUploadWrap').hidden = m !== 'upload';
  }
  document.querySelectorAll<HTMLElement>('[data-sigmode]').forEach((b) =>
    b.addEventListener('click', () => setSigMode((b.dataset.sigmode as SigMode) ?? 'draw', b)));

  // Trim transparent margins; return a tight crop canvas (or null if blank).
  function trimTransparent(src: HTMLCanvasElement): { canvas: HTMLCanvasElement; w: number; h: number } | null {
    const c2d = src.getContext('2d'); if (!c2d) return null;
    const { width, height } = src;
    const b = opaqueBounds(c2d.getImageData(0, 0, width, height).data, width, height);
    if (!b) return null;
    const pad = 6, w = b.x1 - b.x0 + 1 + pad * 2, h = b.y1 - b.y0 + 1 + pad * 2;
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    out.getContext('2d')!.drawImage(src, b.x0 - pad, b.y0 - pad, w, h, 0, 0, w, h);
    return { canvas: out, w, h };
  }
  function canvasToPngBytes(c: HTMLCanvasElement): Promise<Uint8Array> {
    return new Promise((res, rej) => c.toBlob(async (b) => {
      if (!b) { rej(new Error('encode failed')); return; }
      res(new Uint8Array(await b.arrayBuffer()));
    }, 'image/png'));
  }
  async function finalizeSig(src: HTMLCanvasElement, trim: boolean) {
    const cropped = trim ? trimTransparent(src) : { canvas: src, w: src.width, h: src.height };
    if (!cropped) { ctx.setStatus('Draw or type a signature first.', 'err'); return; }
    pendingSig = { bytes: await canvasToPngBytes(cropped.canvas), aspect: cropped.w / Math.max(1, cropped.h) };
    placingSig = true;
    byId('sigHint').textContent = 'Click on the page to place your signature. It stays ready for more pages.';
    annotCanvas.style.cursor = 'copy';
    if (sigRemember.checked) rememberSig();
  }

  // ---- Remember this signature on this device (opt-in) ----
  const sigRemember = byId('sigRemember') as HTMLInputElement;
  const sigSaved = byId('sigSaved');
  const sigSavedImg = byId('sigSavedImg') as HTMLImageElement;
  let savedUrl = '';
  function showSavedSig() {
    const saved = loadSignature();
    if (savedUrl) { URL.revokeObjectURL(savedUrl); savedUrl = ''; }
    sigSaved.hidden = !saved;
    if (saved) {
      savedUrl = URL.createObjectURL(new Blob([saved.png as BlobPart], { type: 'image/png' }));
      sigSavedImg.src = savedUrl;
    }
  }
  function rememberSig() {
    if (!pendingSig) return;
    if (saveSignature({ png: pendingSig.bytes, aspect: pendingSig.aspect })) {
      showSavedSig();
      ctx.setStatus('Signature remembered on this device. Forget it removes it.', 'ok');
    } else {
      sigRemember.checked = false;
      ctx.setStatus("This browser won't keep the signature, so it can't be remembered here.", 'err');
    }
  }
  sigRemember.addEventListener('change', () => { if (sigRemember.checked && pendingSig) rememberSig(); });
  byId('sigSavedUse').addEventListener('click', () => {
    const saved = loadSignature();
    if (!saved) { showSavedSig(); return; }
    setSigMode('saved');
    pendingSig = { bytes: saved.png, aspect: saved.aspect };
    placingSig = true;
    annotCanvas.style.cursor = 'copy';
    byId('sigHint').textContent = 'Click on the page to place your remembered signature, or use the buttons below. It stays ready for more pages.';
    ctx.setStatus('Using your remembered signature. Click on the page to place it.', 'ok');
  });
  byId('sigSavedForget').addEventListener('click', () => {
    forgetSignature();
    showSavedSig();
    sigRemember.checked = false;
    if (sigMode === 'saved') { setSigMode('draw'); pendingSig = null; placingSig = false; annotCanvas.style.cursor = 'default'; }
    ctx.setStatus('Forgotten. The signature is no longer kept on this device.', 'ok');
  });
  showSavedSig();

  // Draw pad
  function sigPadPoint(e: PointerEvent): [number, number] {
    const r = sigPad.getBoundingClientRect();
    return [(e.clientX - r.left) * (sigPad.width / r.width), (e.clientY - r.top) * (sigPad.height / r.height)];
  }
  sigPad.addEventListener('pointerdown', (e) => {
    if (!sigPadCtx) return; sigDrawing = true; sigPad.setPointerCapture(e.pointerId);
    const [x, y] = sigPadPoint(e);
    sigPadCtx.beginPath(); sigPadCtx.moveTo(x, y);
    sigPadCtx.lineWidth = 3; sigPadCtx.lineCap = 'round'; sigPadCtx.lineJoin = 'round'; sigPadCtx.strokeStyle = '#111';
  });
  sigPad.addEventListener('pointermove', (e) => { if (!sigDrawing || !sigPadCtx) return; const [x, y] = sigPadPoint(e); sigPadCtx.lineTo(x, y); sigPadCtx.stroke(); });
  sigPad.addEventListener('pointerup', () => { sigDrawing = false; });

  // Type preview
  function renderTypePreview() {
    const c2d = sigTypePreview.getContext('2d'); if (!c2d) return;
    c2d.clearRect(0, 0, sigTypePreview.width, sigTypePreview.height);
    const txt = sigText.value.trim(); if (!txt) return;
    c2d.fillStyle = '#111'; c2d.textBaseline = 'middle'; c2d.font = `64px ${sigFont.value}`;
    c2d.fillText(txt, 12, sigTypePreview.height / 2);
  }
  sigText.addEventListener('input', renderTypePreview);
  sigFont.addEventListener('change', renderTypePreview);

  // Upload (normalize to PNG; JPG drawn onto a canvas then re-encoded)
  byId('sigUploadBtn').addEventListener('click', () => (byId('sigUploadInput') as HTMLInputElement).click());
  (byId('sigUploadInput') as HTMLInputElement).addEventListener('change', (e) => {
    const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
    const url = URL.createObjectURL(f); const img = new Image();
    img.onload = () => {
      const c = sigUploadPreview; const s = Math.min(1, 520 / img.naturalWidth);
      c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
      c.hidden = false; const c2d = c.getContext('2d')!; c2d.clearRect(0, 0, c.width, c.height); c2d.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      // PNG may carry alpha (trim it); JPG is opaque (no trim).
      void finalizeSig(c, /\.png$/i.test(f.name) || f.type === 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); ctx.setStatus('Could not read that image.', 'err'); };
    img.src = url;
    (e.target as HTMLInputElement).value = '';
  });

  byId('sigClear').addEventListener('click', () => {
    if (sigMode === 'saved') setSigMode('draw'); // back to a pad to make a new one
    sigPadCtx?.clearRect(0, 0, sigPad.width, sigPad.height);
    sigTypePreview.getContext('2d')?.clearRect(0, 0, sigTypePreview.width, sigTypePreview.height);
    sigUploadPreview.hidden = true; sigText.value = '';
    pendingSig = null; placingSig = false; annotCanvas.style.cursor = 'default';
    byId('sigHint').textContent = 'Create a signature, then click on the page to place it.';
  });
  async function prepareSignature(): Promise<boolean> {
    try {
      if (sigMode === 'draw') await finalizeSig(sigPad, true);
      else if (sigMode === 'type') { renderTypePreview(); await finalizeSig(sigTypePreview, true); }
      else if (pendingSig) { placingSig = true; annotCanvas.style.cursor = 'copy'; } // upload already finalized → re-arm
    } catch (e) {
      console.error('[sign] finalize failed', e);
      ctx.setStatus("Couldn't prepare that signature — try again.", 'err');
      return false;
    }
    return pendingSig !== null;
  }
  (byId('sigUse') as HTMLButtonElement).addEventListener('click', () => { void prepareSignature(); });
  // Keyboard route: the signature goes in the middle of the page, selected, ready to nudge.
  (byId('sigCenter') as HTMLButtonElement).addEventListener('click', async () => {
    if (!ctx.activeId || !ctx.curView || !(await prepareSignature()) || !pendingSig) return;
    const id = ctx.activeId, v = ctx.curView;
    if (!id || !v) return;
    const w = v.cssWidth * 0.30;
    const h = w / Math.max(0.01, pendingSig.aspect);
    stampSigAt(id, (v.cssWidth - w) / 2, (v.cssHeight - h) / 2);
    ctx.selAnnot = ctx.annots.get(id)?.at(-1) ?? null;
    ctx.redrawOverlay();
    ctx.setStatus('Signature placed in the middle of the page. Move it with the arrow keys, holding Shift to move further; Delete removes it.', 'ok');
  });
  // One step: prepare the signature that is on the pad and put it on every page.
  (byId('sigEvery') as HTMLButtonElement).addEventListener('click', async () => {
    if (await prepareSignature()) await stampOnEveryPage();
  });

  // Stamp the ready signature with its top-left at the clicked point (CSS px
  // on the shown page), 30% of the shown page's width. The upright rectangle
  // is converted to user space through the page view, so it is right on
  // rotated and cropped pages too.
  function stampSigAt(id: string, cx: number, cy: number) {
    const v = ctx.curView;
    if (!pendingSig || !v) return;
    const w = v.cssWidth * 0.30, h = w / Math.max(0.01, pendingSig.aspect);
    // Keep the whole signature on the page, even when clicking near an edge.
    cx = Math.min(Math.max(cx, 0), Math.max(0, v.cssWidth - w));
    cy = Math.min(Math.max(cy, 0), Math.max(0, v.cssHeight - h));
    const [ax, ay] = v.toPdf(cx, cy);
    const [bx, by] = v.toPdf(cx + w, cy + h);
    let list = ctx.annots.get(id); if (!list) { list = []; ctx.annots.set(id, list); }
    list.push({
      kind: 'image', x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay),
      data: pendingSig.bytes.slice(), key: crypto.randomUUID(),
    });
    ctx.newMarkMade();
    ctx.dirty = true;
  }
  // Bottom-centre of every page AS SHOWN, 48 pt above its lower edge, sized
  // from each page's own visible width (pages can differ, rotate or be cropped).
  async function stampOnEveryPage() {
    const sig = pendingSig;
    if (!sig) return;
    let placed = 0;
    for (const id of ctx.orderedIds()) {
      const s = ctx.state.get(id);
      const doc = s ? ctx.docFor(s.sourceId) : undefined;
      if (!s || !doc) continue;
      const { view, rotate } = await doc.frame(s.src);
      const rot = normRotation(rotate + s.rotate);
      const { width, height } = displaySize(view, rot);
      const w = width * 0.30, h = w / Math.max(0.01, sig.aspect);
      const r = displayRectToUser(view, rot, (width - w) / 2, height - 48 - h, w, h);
      let list = ctx.annots.get(id); if (!list) { list = []; ctx.annots.set(id, list); }
      list.push({ kind: 'image', ...r, data: sig.bytes.slice(), key: crypto.randomUUID() });
      placed++;
    }
    ctx.newMarkMade();
    ctx.dirty = true;
    ctx.redrawOverlay();
    ctx.setStatus(`Signature placed on ${placed === 1 ? 'the page' : `all ${placed} pages`}.`, 'ok');
  }

  return {
    isPlacing: () => placingSig,
    stopPlacing() { placingSig = false; },
    stampAt: stampSigAt,
    reset() {
      pendingSig = null; placingSig = false;
      if (sigMode === 'saved') setSigMode('draw'); // the remembered one is offered again with Use it
      sigPadCtx?.clearRect(0, 0, sigPad.width, sigPad.height);
    },
  };
}
