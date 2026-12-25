// The Sign panel: a signature drawn, typed or uploaded becomes a PNG (a photo
// of one without its paper, signInk.ts), then each click on the page places it
// there (it stays ready for more pages), with keyboard routes to put it in the
// middle of the page or on every page. It can be remembered on this device
// (savedSignature.ts), if asked. Placed signatures are image annotations,
// moved and resized like the rest.
import { sign as en } from '../../i18n/en/editor.json';
import { section } from '../../i18n/text';
import { newId } from '../ids';
import { displayRectToUser, displaySize, normRotation } from '../pageGeometry';
import { forgetSignature, loadSignature, saveSignature } from '../savedSignature';
import { byId, type EditorContext } from './context';

const t = section('sign', en);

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

/** Where a typed name starts in its picture, and how wide the picture must be: script letters reach past the text's own width. */
export function typedBox(m: Pick<TextMetrics, 'width' | 'actualBoundingBoxLeft' | 'actualBoundingBoxRight'>): { x: number; width: number } {
  const margin = 12;
  const x = margin + Math.max(0, m.actualBoundingBoxLeft);
  return { x, width: Math.ceil(x + Math.max(m.width, m.actualBoundingBoxRight) + margin) };
}

/** How much of the page's width a signature takes: 30%, and up to half for a long name, so its letters don't get tiny. */
export function widthShare(aspect: number): number {
  return Math.min(0.5, Math.max(0.3, aspect * 0.04));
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
  /** What is on `src` becomes the signature to place. False when there is nothing on it. */
  async function finalizeSig(src: HTMLCanvasElement, trim: boolean): Promise<boolean> {
    const cropped = trim ? trimTransparent(src) : { canvas: src, w: src.width, h: src.height };
    if (!cropped) { ctx.setStatus(t('makeFirst'), 'err'); return false; }
    pendingSig = { bytes: await canvasToPngBytes(cropped.canvas), aspect: cropped.w / Math.max(1, cropped.h) };
    byId('sigHint').textContent = t('clickToPlace');
    readyToPlace();
    return true;
  }
  /** The next click on the page places the signature. */
  function readyToPlace() {
    placingSig = true;
    annotCanvas.style.cursor = 'copy';
    if (sigRemember.checked) rememberSig();
    else ctx.setStatus(t('clickToPlace'), 'ok');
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
      ctx.setStatus(t('remembered'), 'ok');
    } else {
      sigRemember.checked = false;
      ctx.setStatus(t('cantRemember'), 'err');
    }
  }
  sigRemember.addEventListener('change', () => { if (sigRemember.checked && pendingSig) readyToPlace(); });
  byId('sigSavedUse').addEventListener('click', () => {
    const saved = loadSignature();
    if (!saved) { showSavedSig(); return; }
    setSigMode('saved');
    pendingSig = { bytes: saved.png, aspect: saved.aspect };
    placingSig = true;
    annotCanvas.style.cursor = 'copy';
    byId('sigHint').textContent = t('clickToPlaceSaved');
    ctx.setStatus(t('usingSaved'), 'ok');
    ctx.foldPanel();
  });
  byId('sigSavedForget').addEventListener('click', () => {
    forgetSignature();
    showSavedSig();
    sigRemember.checked = false;
    if (sigMode === 'saved') { setSigMode('draw'); pendingSig = null; placingSig = false; annotCanvas.style.cursor = 'default'; }
    ctx.setStatus(t('forgotten'), 'ok');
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
  // Chrome would take the flick a signature ends with for a scroll, and lose the tap that comes next, on Use signature.
  sigPad.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  // Type: the name on a picture as wide as it needs; the preview shows it scaled to fit.
  function typedPicture(): HTMLCanvasElement | null {
    const txt = sigText.value.trim();
    const c = document.createElement('canvas');
    const c2d = c.getContext('2d');
    if (!txt || !c2d) return null;
    const style = () => { c2d.fillStyle = '#111'; c2d.textBaseline = 'middle'; c2d.font = `64px ${sigFont.value}`; };
    style();
    const { x, width } = typedBox(c2d.measureText(txt));
    c.width = width; c.height = sigTypePreview.height; // sizing a canvas resets its style
    style();
    c2d.fillText(txt, x, c.height / 2);
    return c;
  }
  function renderTypePreview() {
    const c2d = sigTypePreview.getContext('2d'); if (!c2d) return;
    const { width, height } = sigTypePreview;
    c2d.clearRect(0, 0, width, height);
    const name = typedPicture(); if (!name) return;
    const s = Math.min(1, width / name.width);
    c2d.drawImage(name, 0, (height - name.height * s) / 2, name.width * s, name.height * s);
  }
  sigText.addEventListener('input', renderTypePreview);
  sigFont.addEventListener('change', renderTypePreview);

  // Upload: a photo of a signature loses its paper, unless the visitor wants
  // to keep it. Any other picture is used as it is, down to its margins where
  // it has a transparent background.
  const sigCutWrap = byId('sigCutWrap');
  const sigPhotoNote = byId('sigPhotoNote'); // how to take the photo: not needed once it worked
  const sigCut = byId('sigCut') as HTMLInputElement;
  let uploaded: { whole: HTMLCanvasElement; ink: HTMLCanvasElement | null; clear: boolean } | null = null;
  /** `src` at most `max` pixels wide or high, on a canvas of its own. */
  function drawnAt(src: CanvasImageSource, w: number, h: number, max: number): HTMLCanvasElement {
    const s = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    const c2d = c.getContext('2d')!;
    c2d.imageSmoothingQuality = 'high';
    c2d.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  async function readUpload(img: HTMLImageElement): Promise<void> {
    const c = drawnAt(img, img.naturalWidth, img.naturalHeight, 1600);
    const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    let clear = false;
    for (let i = 3; i < px.data.length && !clear; i += 4) clear = px.data[i]! < 250;
    let ink: HTMLCanvasElement | null = null;
    if (!clear) {
      const found = (await import('../signInk')).inkOnly(px.data, c.width, c.height);
      if (found) {
        const cut = document.createElement('canvas');
        cut.width = found.width; cut.height = found.height;
        cut.getContext('2d')!.putImageData(new ImageData(found.data as Uint8ClampedArray<ArrayBuffer>, found.width, found.height), 0, 0);
        ink = drawnAt(cut, cut.width, cut.height, 1000);
      }
    }
    uploaded = { whole: drawnAt(c, c.width, c.height, clear ? 1000 : 520), ink, clear };
    sigCutWrap.hidden = !ink;
    sigPhotoNote.hidden = !!ink;
    await useUpload();
  }
  /** The picture shown becomes the signature to place. False when none is chosen, or there is nothing on it. */
  async function useUpload(): Promise<boolean> {
    if (!uploaded) { ctx.setStatus(t('makeFirst'), 'err'); return false; }
    const cut = uploaded.ink !== null && sigCut.checked;
    const shown = cut ? uploaded.ink! : uploaded.whole;
    const c = sigUploadPreview;
    c.width = shown.width; c.height = shown.height; c.hidden = false;
    c.getContext('2d')!.drawImage(shown, 0, 0);
    return finalizeSig(shown, cut || uploaded.clear);
  }
  sigCut.addEventListener('change', () => void useUpload());
  byId('sigUploadBtn').addEventListener('click', () => (byId('sigUploadInput') as HTMLInputElement).click());
  (byId('sigUploadInput') as HTMLInputElement).addEventListener('change', (e) => {
    const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
    const url = URL.createObjectURL(f); const img = new Image();
    const unreadable = (err?: unknown) => {
      if (err) console.error('[sign] picture failed', err);
      ctx.setStatus(t('imageUnreadable'), 'err');
    };
    img.onload = () => void readUpload(img).catch(unreadable).finally(() => URL.revokeObjectURL(url));
    img.onerror = () => { URL.revokeObjectURL(url); unreadable(); };
    img.src = url;
    (e.target as HTMLInputElement).value = '';
  });

  byId('sigClear').addEventListener('click', () => {
    if (sigMode === 'saved') setSigMode('draw'); // back to a pad to make a new one
    sigPadCtx?.clearRect(0, 0, sigPad.width, sigPad.height);
    sigTypePreview.getContext('2d')?.clearRect(0, 0, sigTypePreview.width, sigTypePreview.height);
    sigUploadPreview.hidden = true; sigText.value = '';
    uploaded = null; sigCutWrap.hidden = true; sigPhotoNote.hidden = false; sigCut.checked = true;
    pendingSig = null; placingSig = false; annotCanvas.style.cursor = 'default';
    byId('sigHint').textContent = t('create');
  });
  async function prepareSignature(): Promise<boolean> {
    try {
      if (sigMode === 'draw') return await finalizeSig(sigPad, true);
      if (sigMode === 'type') return await finalizeSig(typedPicture() ?? sigTypePreview, true); // with no name, the empty preview says so
      if (sigMode === 'upload') return await useUpload();
      if (pendingSig) readyToPlace(); // a remembered one was made ready before
    } catch (e) {
      console.error('[sign] finalize failed', e);
      ctx.setStatus(t('failed'), 'err');
      return false;
    }
    return pendingSig !== null;
  }
  (byId('sigUse') as HTMLButtonElement).addEventListener('click', async () => { if (await prepareSignature()) ctx.foldPanel(); });
  // Keyboard route: the signature goes in the middle of the page, selected, ready to nudge.
  (byId('sigCenter') as HTMLButtonElement).addEventListener('click', async () => {
    if (!ctx.activeId || !ctx.curView || !(await prepareSignature()) || !pendingSig) return;
    const id = ctx.activeId, v = ctx.curView;
    if (!id || !v) return;
    const w = v.cssWidth * widthShare(pendingSig.aspect);
    const h = w / Math.max(0.01, pendingSig.aspect);
    stampSigAt(id, (v.cssWidth - w) / 2, (v.cssHeight - h) / 2);
    ctx.selAnnot = ctx.annots.get(id)?.at(-1) ?? null;
    ctx.redrawOverlay();
    ctx.setStatus(t('placedMiddle'), 'ok');
    showPlaced();
  });
  // One step: prepare the signature that is on the pad and put it on every page.
  (byId('sigEvery') as HTMLButtonElement).addEventListener('click', async () => {
    if (await prepareSignature()) await stampOnEveryPage();
  });

  /** Show the signature just put on the open page: it can be further down than the view shows. */
  function showPlaced() {
    ctx.foldPanel();
    const placed = ctx.annots.get(ctx.activeId ?? '')?.at(-1);
    if (placed) ctx.showMark(placed);
  }

  // Stamp the ready signature with its top-left at the clicked point (CSS px
  // on the shown page), sized from the shown page's width. The upright rectangle
  // is converted to user space through the page view, so it is right on
  // rotated and cropped pages too.
  function stampSigAt(id: string, cx: number, cy: number) {
    const v = ctx.curView;
    if (!pendingSig || !v) return;
    const w = v.cssWidth * widthShare(pendingSig.aspect), h = w / Math.max(0.01, pendingSig.aspect);
    // Keep the whole signature on the page, even when clicking near an edge.
    cx = Math.min(Math.max(cx, 0), Math.max(0, v.cssWidth - w));
    cy = Math.min(Math.max(cy, 0), Math.max(0, v.cssHeight - h));
    const [ax, ay] = v.toPdf(cx, cy);
    const [bx, by] = v.toPdf(cx + w, cy + h);
    let list = ctx.annots.get(id); if (!list) { list = []; ctx.annots.set(id, list); }
    list.push({
      kind: 'image', x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay),
      data: pendingSig.bytes.slice(), key: newId('i'),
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
      const w = width * widthShare(sig.aspect), h = w / Math.max(0.01, sig.aspect);
      const r = displayRectToUser(view, rot, (width - w) / 2, height - 48 - h, w, h);
      let list = ctx.annots.get(id); if (!list) { list = []; ctx.annots.set(id, list); }
      list.push({ kind: 'image', ...r, data: sig.bytes.slice(), key: newId('i') });
      placed++;
    }
    ctx.newMarkMade(placed);
    ctx.dirty = true;
    ctx.redrawOverlay();
    ctx.setStatus(t('placed', { n: placed }), 'ok');
    showPlaced();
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
