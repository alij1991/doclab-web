// Pinch with two fingers to zoom the page (moving them also pans), or hold
// Ctrl and turn the mouse wheel, which is also how a trackpad pinch arrives.
// While the gesture runs the drawn page is only scaled; when it ends the
// page is drawn again at the new zoom, with the point under the fingers or
// the pointer kept where it is. The − and + buttons do the same in one click.

/** How much one turn of the wheel zooms: by lines (Firefox) or by pixels. Above 1 zooms in. */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const step = deltaMode === 1 ? deltaY * 0.05 : deltaY * 0.002;
  return Math.exp(-step);
}

/** A point of the page (`fx` and `fy`, as fractions of its width and height) at a point of the window (`x` and `y`, in px). */
export interface Held { x: number; y: number; fx: number; fy: number }

/** The page view and the editor's zoom, as the gestures need them. */
export interface ZoomHost {
  /** The page and its overlays, scaled while a gesture runs. */
  pageWrap: HTMLElement;
  /** The scrolling area round the page. */
  stageScroll: HTMLElement;
  zoom(): number;
  /** The least and the most the page can be zoomed to. */
  limits(): [number, number];
  /** Draw the page again at `z`, with the point under the fingers or the pointer where it is. */
  setZoom(z: number, held: Held): Promise<void>;
  /** A page is on screen to zoom. */
  hasPage(): boolean;
  /** A second finger came down: what the first began on the page is not a mark or a box. */
  onPinchStart(): void;
}

export function setupZoomGestures(h: ZoomHost): void {
  const { pageWrap, stageScroll } = h;
  type ZoomGesture = { z0: number; z: number; x0: number; y0: number; x: number; y: number; fx: number; fy: number };
  let gesture: ZoomGesture | null = null;
  function startZoomGesture(x: number, y: number): ZoomGesture {
    const r = pageWrap.getBoundingClientRect();
    pageWrap.style.transformOrigin = `${x - r.left}px ${y - r.top}px`;
    const zoom = h.zoom();
    return { z0: zoom, z: zoom, x0: x, y0: y, x, y, fx: (x - r.left) / (r.width || 1), fy: (y - r.top) / (r.height || 1) };
  }
  function previewZoom(g: ZoomGesture, z: number, x: number, y: number) {
    const [least, most] = h.limits();
    g.z = Math.min(most, Math.max(least, z));
    g.x = x;
    g.y = y;
    pageWrap.style.transform = `translate(${x - g.x0}px, ${y - g.y0}px) scale(${g.z / g.z0})`;
  }
  const showUnscaled = () => { pageWrap.style.transform = ''; pageWrap.style.transformOrigin = ''; };
  // While the page is drawn again after a gesture, no new one starts: it would
  // measure the page at its old size, and its scaling would throw off the
  // scroll that keeps the point under the fingers.
  let zoomSettling = false;
  async function finishZoomGesture(g: ZoomGesture) {
    zoomSettling = true;
    try {
      if (Math.abs(g.z / h.zoom() - 1) > 0.004) {
        await h.setZoom(g.z, g); // the scaling ends when the page has its new size
      } else {
        showUnscaled(); // only moved
        const r = pageWrap.getBoundingClientRect();
        stageScroll.scrollLeft += r.left + g.fx * r.width - g.x;
        stageScroll.scrollTop += r.top + g.fy * r.height - g.y;
      }
    } finally {
      showUnscaled();
      zoomSettling = false;
    }
  }
  const fingerGap = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY) || 1;
  const fingerMid = (t: TouchList): [number, number] => [(t[0]!.clientX + t[1]!.clientX) / 2, (t[0]!.clientY + t[1]!.clientY) / 2];
  let pinchGap = 1;
  stageScroll.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || !h.hasPage()) return;
    e.preventDefault(); // the page zooms, not the whole site
    h.onPinchStart();
    if (zoomSettling) return;
    pinchGap = fingerGap(e.touches);
    gesture = startZoomGesture(...fingerMid(e.touches));
  }, { passive: false });
  stageScroll.addEventListener('touchmove', (e) => {
    if (!gesture || e.touches.length !== 2) return;
    e.preventDefault();
    previewZoom(gesture, (gesture.z0 * fingerGap(e.touches)) / pinchGap, ...fingerMid(e.touches));
  }, { passive: false });
  const endPinch = (e: TouchEvent) => {
    if (!gesture || e.touches.length >= 2) return;
    const g = gesture;
    gesture = null;
    void finishZoomGesture(g);
  };
  stageScroll.addEventListener('touchend', endPinch);
  stageScroll.addEventListener('touchcancel', endPinch);
  let wheelTimer = 0;
  stageScroll.addEventListener('wheel', (e) => {
    if (!e.ctrlKey || !h.hasPage()) return;
    e.preventDefault(); // Ctrl with the wheel zooms the page, not the whole site
    if (zoomSettling) return;
    gesture ??= startZoomGesture(e.clientX, e.clientY);
    previewZoom(gesture, gesture.z * wheelZoomFactor(e.deltaY, e.deltaMode), gesture.x0, gesture.y0);
    clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(() => {
      const g = gesture;
      gesture = null;
      if (g) void finishZoomGesture(g);
    }, 180);
  }, { passive: false });
}
