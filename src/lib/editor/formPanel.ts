// The Fill form panel. The opened file's form is read in the worker. The
// fields of the page on screen get real inputs laid over the page (the canvas
// leaves the fields out meanwhile). What is typed collects in a draft and is
// written into the PDF by Save entries, by leaving the tool, or before any
// export, as a new version of that file that Undo can take back.
import { form as en } from '../../i18n/en/editor.json';
import { section } from '../../i18n/text';
import type { FieldValue, FormField, FormInfo, FormWidget } from '../pdfOps';
import type { ThumbDoc } from '../pdfThumbs';
import { fileText } from '../fileNotices';
import { newId } from '../ids';
import { giveCopy, pdfApi } from '../pdfClient';
import { textProblem } from '../scriptFonts';
import { byId, shortError, toAB, type EditorContext } from './context';

const t = section('form', en);

/** Two answers are the same (choices in any order). */
export function sameValue(a: FieldValue, b: FieldValue): boolean {
  const norm = (v: FieldValue) => (Array.isArray(v) ? [...v].sort() : v);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/**
 * On-screen text size for a field `h` CSS px tall at `scale` CSS px a point:
 * what the form asks for, kept within the box (single line) or at most 16 pt
 * (several lines), and never unreadably small.
 */
export function fieldFont(f: Pick<FormField, 'fontSize' | 'multiline'>, h: number, scale: number): number {
  const asked = (f.fontSize ?? 0) > 0 ? f.fontSize! * scale : f.multiline ? 10 * scale : h * 0.62;
  const most = f.multiline ? 16 * scale : h * 0.85;
  return Math.round(Math.max(7, Math.min(asked, most, 40)));
}

/** What a field is called on screen and by screen readers. */
export function labelOf(f: Pick<FormField, 'label'> | undefined): string {
  return f?.label || t('noName');
}

/** What a dropdown or list shows for an answer the form stores; a typed one is shown as it is. */
export function shownAnswer(f: Pick<FormField, 'options' | 'labels'>, stored: string): string {
  return f.labels?.[f.options!.indexOf(stored)] ?? stored;
}

/** What the form stores for the words someone chose or typed. */
export function storedAnswer(f: Pick<FormField, 'options' | 'labels'>, shown: string): string {
  return f.options?.[f.labels?.indexOf(shown) ?? -1] ?? shown;
}

/** Pages (0-based, in the form's file) with fields on them. */
export function formPagesOf(info: FormInfo | undefined): Set<number> {
  return new Set(info?.fields.flatMap((f) => f.widgets.map((w) => w.page)) ?? []);
}

export interface FormPanel {
  /** Fields typed but not written into the PDF yet. */
  draftCount(): number;
  /** Forget what was typed and not saved (Undo). */
  discardDraft(): void;
  /** Read the opened file's form, if it isn't read yet. */
  load(): Promise<void>;
  /** Write the typed entries into the PDF (and flatten it if asked). A problem to show, or null when done. */
  commit(flatten: boolean): Promise<string | null>;
  /** Put inputs over the fields of the page on screen (or hide them). */
  layout(): void;
  /** The file whose form is open, whose fields the page view leaves out. */
  sourceId(): string | null;
  /** Keyboard focus to the panel's summary (the fields themselves are on the page). */
  focusSummary(): void;
  /** Forget the form and what was typed (a new file). */
  reset(): void;
}

export function setupForm(ctx: EditorContext): FormPanel {
  const formLayer = byId('formLayer');
  const formSummary = byId('formSummary');
  formSummary.tabIndex = -1;
  const formWarn = byId('formWarn');
  const formNav = byId('formNav');
  const formPending = byId('formPending');
  const formApply = byId('formApply') as HTMLButtonElement;
  const formFlatten = byId('formFlatten') as HTMLInputElement;
  let form: { sid: string; info: FormInfo } | null = null;
  let formLoading: string | null = null;
  const formDraft = new Map<string, FieldValue>();
  // The filled copy that Save entries just made: same fields, so what was
  // typed while it was being saved still applies to it.
  let formCarry: string | null = null;

  async function loadForm(): Promise<void> {
    const sid = ctx.mainSid;
    if (!sid || !ctx.sources.has(sid)) { form = null; updateFormPanel(); return; }
    if (form?.sid === sid || formLoading === sid) { updateFormPanel(); return; }
    formLoading = sid;
    formSummary.textContent = t('reading');
    let info: FormInfo;
    try {
      info = await pdfApi().formInfo(giveCopy(ctx.sources.get(sid)!.bytes));
    } catch (e) {
      console.error(e);
      if (formLoading === sid) formLoading = null;
      formSummary.textContent = t('unreadable', { error: shortError(e) });
      return;
    }
    if (formLoading === sid) formLoading = null;
    if (ctx.mainSid !== sid) return; // the file changed meanwhile
    form = { sid, info };
    if (sid === formCarry) {
      // Keep entries typed while the save ran; drop ones the save already holds.
      for (const [id, v] of formDraft) {
        const f = info.fields.find((x) => x.id === id);
        if (!f || f.readOnly || sameValue(v, f.value)) formDraft.delete(id);
      }
    } else {
      formDraft.clear();
    }
    formCarry = null;
    updateFormPanel();
    void ctx.renderBig(); // leave the fields off the canvas and lay out the inputs
  }

  const formPages = () => formPagesOf(form?.info);

  function updateFormPanel() {
    const info = form?.info;
    const fillable = !!info && info.xfa !== 'dynamic' && info.fields.length > 0;
    const warns: string[] = [];
    if (!info) {
      if (!formLoading) formSummary.textContent = t('reading');
    } else if (info.xfa === 'dynamic') {
      formSummary.textContent = t('adobeOnly');
    } else if (info.fields.length === 0) {
      formSummary.textContent = t('noFields');
    } else {
      const pages = formPages();
      const s = ctx.activeId ? ctx.state.get(ctx.activeId) : undefined;
      const here = s && s.sourceId === form!.sid && pages.has(s.src);
      const fields = t('fields', { n: info.fields.length, pages: fileText('pages', { n: pages.size }) });
      formSummary.textContent = `${fields} ${t(here ? 'clickField' : 'noneHere')}`;
      if (info.calculations) warns.push(t('calculations'));
      if (info.xfa === 'hybrid') warns.push(t('hybrid'));
    }
    formWarn.textContent = warns.join(' ');
    formWarn.hidden = warns.length === 0;
    formNav.hidden = !fillable || formPages().size < 2;
    formFlatten.disabled = !fillable;
    formApply.disabled = !fillable || (formDraft.size === 0 && !formFlatten.checked);
    formApply.textContent = t(formFlatten.checked ? 'saveAndFlatten' : 'saveEntries');
    formPending.textContent = formDraft.size ? t('changed', { n: formDraft.size }) : '';
  }

  function gotoFormPage(dir: 1 | -1) {
    if (!form) return;
    const pages = formPages();
    const ids = ctx.orderedIds();
    const at = ctx.activeId ? ids.indexOf(ctx.activeId) : -1;
    for (let i = at + dir; i >= 0 && i < ids.length; i += dir) {
      const s = ctx.state.get(ids[i]!)!;
      if (s.sourceId !== form.sid || !pages.has(s.src)) continue;
      ctx.selectOnly(ids[i]!);
      ctx.setActive(ids[i]!);
      // The first field can be further down than the view shows.
      void ctx.renderBig().then(() => formLayer.querySelector('[data-key]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      return;
    }
    ctx.setStatus(t(dir > 0 ? 'noMore' : 'noneBefore'), 'ok');
  }

  /** A widget's rectangle as shown, in CSS px of the page view. */
  function viewBox(r: [number, number, number, number]) {
    const v = ctx.curView!;
    const pts = [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]].map(([x, y]) => v.toView(x!, y!));
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
  }

  function fieldInput(f: FormField, fi: number, w: FormWidget, h: number, lists: HTMLDataListElement[]): HTMLElement {
    const cur = formDraft.has(f.id) ? formDraft.get(f.id)! : f.value;
    const scale = ctx.curView!.scale;
    let el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (f.kind === 'text') {
      const box = f.multiline ? document.createElement('textarea') : document.createElement('input');
      if (box instanceof HTMLInputElement) box.type = f.password ? 'password' : 'text';
      box.value = typeof cur === 'string' ? cur : '';
      if (f.maxLength !== undefined) box.maxLength = f.maxLength;
      box.spellcheck = false;
      box.autocomplete = 'off';
      box.style.textAlign = f.align ?? 'left';
      box.style.fontSize = fieldFont(f, h, scale) + 'px';
      box.addEventListener('input', () => setDraft(f, box.value, box));
      el = box;
    } else if (f.kind === 'checkbox' || f.kind === 'radio') {
      const c = document.createElement('input');
      c.type = f.kind;
      if (f.kind === 'radio') c.name = `ff-${fi}`;
      if (w.option === undefined) {
        c.checked = cur === true;
      } else {
        c.dataset.option = w.option; // a radio button, or a tick box for one of several answers, such as Yes and No
        c.checked = cur === w.option;
      }
      c.addEventListener('change', () => setDraft(f, w.option === undefined ? c.checked : c.checked ? w.option : '', c));
      el = c;
    } else if (f.kind === 'dropdown' && f.editable && !f.multiSelect) {
      // A dropdown that also takes a typed answer: a text box that suggests its choices.
      const box = document.createElement('input');
      box.type = 'text';
      box.value = typeof cur === 'string' ? shownAnswer(f, cur) : '';
      box.spellcheck = false;
      box.style.fontSize = fieldFont(f, h, scale) + 'px';
      const listId = `ff-choices-${fi}`;
      if (!lists.some((l) => l.id === listId)) {
        const dl = document.createElement('datalist');
        dl.id = listId;
        for (const o of f.labels ?? f.options ?? []) dl.append(new Option(o, o));
        lists.push(dl);
      }
      box.setAttribute('list', listId);
      box.addEventListener('input', () => setDraft(f, storedAnswer(f, box.value), box));
      el = box;
    } else {
      const sel = document.createElement('select');
      const box = f.kind === 'list';
      sel.multiple = !!f.multiSelect; // only fields that take several answers
      const chosen = Array.isArray(cur) ? cur : typeof cur === 'string' && cur ? [cur] : [];
      const options = f.options ?? [];
      if (!sel.multiple && !box && !options.includes('')) sel.append(new Option('', '')); // so a dropdown can be emptied
      for (const o of options) sel.append(new Option(shownAnswer(f, o), o, false, chosen.includes(o)));
      for (const c of chosen) if (!options.includes(c)) sel.append(new Option(c, c, false, true)); // a typed-in value
      if (!sel.multiple) sel.value = chosen[0] ?? '';
      if (box) sel.size = Math.max(2, sel.options.length); // shown open, like the PDF's list box
      sel.style.fontSize = fieldFont(f, box || sel.multiple ? 16 * scale : h, scale) + 'px';
      sel.addEventListener('change', () => {
        const picked = [...sel.selectedOptions].map((o) => o.value).filter(Boolean);
        setDraft(f, box || sel.multiple ? picked : sel.value, sel);
      });
      el = sel;
    }
    el.className = `ff ff-${f.kind}` + (f.calculated ? ' ff-calc' : '') + (f.required ? ' ff-req' : '');
    el.dataset.field = f.id;
    const notes = [f.required ? t('required') : '', f.calculated ? t('workedOut') : '', f.readOnly ? t('readOnly') : ''].filter(Boolean);
    const label = w.option ? `${labelOf(f)}: ${w.option}` : labelOf(f);
    el.setAttribute('aria-label', notes.length ? `${label} (${notes.join(', ')})` : label);
    el.title = el.getAttribute('aria-label')!;
    if (f.readOnly) el.disabled = true;
    return el;
  }

  // Put inputs over the fields of the page on screen (or hide the layer).
  function layoutForm() {
    if (ctx.curTool === 'form' && form && ctx.mainSid && form.sid !== ctx.mainSid) void loadForm(); // the file changed (Undo, a stamp)
    const s = ctx.activeId ? ctx.state.get(ctx.activeId) : undefined;
    const show = ctx.curTool === 'form' && !!form && !!ctx.curView && !!s && s.sourceId === form.sid && ctx.pageShown();
    const focused = document.activeElement instanceof HTMLElement && formLayer.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
    formLayer.replaceChildren();
    formLayer.hidden = !show;
    if (show) {
      formLayer.style.width = Math.round(ctx.curView!.cssWidth) + 'px';
      formLayer.style.height = Math.round(ctx.curView!.cssHeight) + 'px';
      const placed: { el: HTMLElement; top: number; left: number }[] = [];
      const lists: HTMLDataListElement[] = []; // choices offered by editable dropdowns
      form!.info.fields.forEach((f, fi) => {
        f.widgets.forEach((w, wi) => {
          if (w.page !== s!.src) return;
          const box = viewBox(w.rect);
          if (box.width < 3 || box.height < 3) return;
          const el = fieldInput(f, fi, w, box.height, lists);
          el.dataset.key = `${fi}:${wi}`;
          Object.assign(el.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
          placed.push({ el, top: box.top, left: box.left });
        });
      });
      placed.sort((a, b) => a.top - b.top || a.left - b.left); // Tab follows the page, top to bottom
      formLayer.append(...placed.map((p) => p.el), ...lists);
      if (focused) formLayer.querySelector<HTMLElement>(`[data-key="${focused}"]`)?.focus({ preventScroll: true });
    }
    if (ctx.curTool === 'form') updateFormPanel();
  }

  function setDraft(f: FormField, value: FieldValue, from: HTMLElement) {
    if (sameValue(value, f.value)) formDraft.delete(f.id);
    else formDraft.set(f.id, value);
    // Other boxes of the same field on this page show the same value.
    for (const el of formLayer.querySelectorAll<HTMLElement>('.ff')) {
      if (el === from || el.dataset.field !== f.id) continue;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = value === (el.dataset.option ?? true);
      else if (el instanceof HTMLSelectElement) for (const o of el.options) o.selected = Array.isArray(value) ? value.includes(o.value) : value === o.value;
      else if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type !== 'radio')) el.value = shownAnswer(f, String(value));
    }
    ctx.updateUndoButtons();
    if (formDraft.size) ctx.dirty = true; // leaving the page would lose what was typed
    updateFormPanel();
  }

  // Replace one file with a new version of the same pages (a filled form),
  // keeping page order, rotation and annotations. Undo brings the old one back.
  async function swapSource(oldSid: string, bytes: ArrayBuffer, label: string, formGone: boolean): Promise<boolean> {
    const old = ctx.sources.get(oldSid);
    if (!old) return false;
    let doc: ThumbDoc;
    try { doc = await ctx.openForThumbs(bytes.slice(0)); }
    catch (e) { console.error(e); return false; }
    if (doc.pageCount !== old.doc.pageCount || !ctx.sources.has(oldSid)) { doc.destroy(); return false; }
    ctx.pushUndo(label);
    const sid = newId('s');
    ctx.sources.set(sid, { bytes, doc });
    ctx.sources.delete(oldSid); // the undo snapshot keeps it
    const list = ctx.carried.get(oldSid) ?? [];
    ctx.carried.delete(oldSid);
    ctx.carried.set(sid, formGone ? list.filter((l) => l !== 'forms') : list);
    if (ctx.mainSid === oldSid) ctx.mainSid = sid;
    formCarry = formGone ? null : sid;
    for (const [id, tile] of ctx.state) {
      if (tile.sourceId !== oldSid) continue;
      tile.sourceId = sid;
      if (ctx.rendered.has(id)) ctx.queueRender(id);
    }
    ctx.showLosses();
    void ctx.renderBig();
    return true;
  }

  async function commitForm(flatten: boolean): Promise<string | null> {
    if (!form || (formDraft.size === 0 && !flatten)) return null;
    const { sid, info } = form;
    const src = ctx.sources.get(sid);
    if (!src) return null;
    for (const [id, v] of formDraft) {
      const f = info.fields.find((x) => x.id === id);
      if (f?.kind === 'checkbox' || f?.kind === 'radio' || f?.password) continue; // drawn as a mark, or as stars
      for (const answer of Array.isArray(v) ? v : typeof v === 'string' ? [v] : []) {
        // One font writes the whole answer, as the worker chooses it: its lines as one.
        const problem = textProblem((f ? shownAnswer(f, answer) : answer).replace(/\r\n|\r|\n/g, ' '));
        if (problem) return `${labelOf(f)}: ${problem}`;
      }
    }
    const values = Object.fromEntries(formDraft);
    const count = formDraft.size;
    ctx.setStatus(t(flatten ? 'flattening' : 'saving'));
    formLayer.inert = true; // typing now would miss this save (or vanish in a flatten)
    try {
      const out = await pdfApi().fillForm(giveCopy(src.bytes), values, flatten);
      if (!(await swapSource(sid, toAB(out), t(flatten ? 'changeFlatten' : 'changeFill'), flatten))) return t('cantShow');
    } catch (e) {
      console.error(e);
      return shortError(e);
    } finally {
      formLayer.inert = false;
    }
    for (const [id, v] of Object.entries(values)) if (sameValue(formDraft.get(id) ?? v, v)) formDraft.delete(id);
    form = null; // read again from the new version
    if (ctx.curTool === 'form') await loadForm();
    ctx.setStatus(flatten ? t('flattened') : t('saved', { n: count }), 'ok');
    return null;
  }

  formApply.addEventListener('click', async () => {
    const flatten = formFlatten.checked;
    formApply.disabled = true;
    const problem = await commitForm(flatten);
    if (problem) { ctx.setStatus(problem, 'err'); updateFormPanel(); return; }
    if (flatten) { formFlatten.checked = false; ctx.showPanel(''); }
  });
  formFlatten.addEventListener('change', updateFormPanel);
  byId('formPrev').addEventListener('click', () => gotoFormPage(-1));
  byId('formNext').addEventListener('click', () => gotoFormPage(1));

  return {
    draftCount: () => formDraft.size,
    discardDraft() {
      formDraft.clear();
      layoutForm();
    },
    load: loadForm,
    commit: commitForm,
    layout: layoutForm,
    sourceId: () => form?.sid ?? null,
    focusSummary: () => formSummary.focus(),
    reset() {
      form = null;
      formDraft.clear();
      formCarry = null;
      formLayer.replaceChildren();
      formLayer.hidden = true;
    },
  };
}
