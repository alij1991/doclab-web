// The Hidden data panel: what the open file says beside its pages (found by
// pdfHidden, in the PDF worker), and a clean copy without what is ticked, or
// with other properties. The open document itself never changes: the copy is
// a new file, like the smaller one from Compress.
//
// What each line says is worked out by the functions at the top, which need
// no page and have their tests (panels.test.ts).
import { hidden as en } from '../../i18n/en/editor.json';
import { joinList, numberLocale, section } from '../../i18n/text';
import type { CleanOpts, HiddenData, HiddenKind } from '../pdfOps';
import { give, giveAll, pdfApi } from '../pdfClient';
import { fileNameFor } from '../fileNames';
import { savedNote } from '../saveFile';
import { byId, shortError, toAB, type EditorContext } from './context';

const t = section('hidden', en);

/** The kinds in the order the panel lists them. */
const KINDS: readonly HiddenKind[] = ['pictures', 'comments', 'paths', 'appData', 'signatures', 'files', 'scripts'];
/** Not ticked at first: people attach files on purpose, and forms can need their scripts. */
const KEPT_AT_FIRST: readonly HiddenKind[] = ['files', 'scripts'];

/** Something the file says, and what it is; without a label it speaks for itself. */
export interface Line { label: string; value: string }
/** One kind of hidden data the file has, with a box to tick. */
export interface Row { kind: HiddenKind; title: string; lines: Line[]; note: string; ticked: boolean }

const short = (s: string, most = 240) => (s.length > most ? `${s.slice(0, most - 1).trimEnd()}…` : s);

/** "a, b and c", or the first five "and 12 more". */
export function someOf(names: readonly string[], most = 5): string {
  const shown = names.slice(0, most).map((name) => short(name, 80));
  return joinList(names.length > most ? [...shown, t('more', { n: names.length - most })] : shown);
}

/** "2026-03-03T14:02:12+01:00" as "3 Mar 2026, 14:02 (UTC+1)": the clock where the file was made, since that is what it gives away. */
export function whenText(iso: string, withTime = true): string {
  const m = /^(\d+)-(\d+)-(\d+)(?:T(\d+):(\d+):\d+(?:Z|([+-])(\d\d):(\d\d))?)?$/.exec(iso);
  if (!m) return iso;
  const [year, month, day, hour, minute] = m.slice(1, 6).map((part) => Number(part ?? 0)) as [number, number, number, number, number];
  const timed = withTime && m[4] !== undefined;
  const shown = new Date(Date.UTC(year, month - 1, day, hour, minute))
    .toLocaleString(numberLocale(), { dateStyle: 'medium', ...(timed ? { timeStyle: 'short' } : {}), timeZone: 'UTC' });
  if (!timed || !/(?:Z|:\d\d[+-]\d\d:\d\d)$/.test(iso)) return shown;
  const off = m[6] && `${m[6] === '-' ? '−' : '+'}${Number(m[7])}${m[8] === '00' ? '' : `:${m[8]}`}`;
  return `${shown} (UTC${!off || /^.0$/.test(off) ? '' : off})`;
}

/** The first and the last day pictures were taken. */
function daysText(taken: readonly string[]): string {
  const days = [...new Set(taken.map((iso) => whenText(iso, false)))];
  return days.length > 1 ? t('span', { first: days[0]!, last: days.at(-1)! }) : days[0] ?? '';
}

/** What the file says about itself, line by line. */
export function propertyLines(d: HiddenData): Line[] {
  const lines: Line[] = [
    ...(['title', 'author', 'subject', 'keywords'] as const).map((key) => ({ label: t(key), value: short(d[key]) })),
    { label: t('madeWith'), value: someOf(d.programs) },
    { label: t('created'), value: whenText(d.created) },
    { label: t('changed'), value: whenText(d.changed) },
    { label: t('history'), value: d.history ? t('steps', { n: d.history }) : '' },
    ...d.others.slice(0, 8).map(({ name, value }) => ({ label: short(name, 40), value: short(value) })),
    { label: '', value: d.others.length > 8 ? t('more', { n: d.others.length - 8 }) : '' },
  ];
  return lines.filter((line) => line.value);
}

/** What else the file holds, kind by kind. */
export function hiddenRows(d: HiddenData): Row[] {
  const lines: Record<HiddenKind, Line[]> = {
    pictures: [
      { label: t('place'), value: someOf(d.places.map(([lat, lon]) => `${lat.toFixed(4)}, ${lon.toFixed(4)}`), 3) },
      { label: t('taken'), value: daysText(d.taken) },
      { label: t('camera'), value: someOf(d.cameras) },
      { label: t('serial'), value: someOf(d.serials) },
      { label: t('names'), value: someOf(d.pictures.names) },
    ],
    comments: [{ label: '', value: someOf(d.comments.names) }],
    paths: [...d.paths.names.slice(0, 4).map((value) => ({ label: '', value: short(value) })), { label: '', value: d.paths.names.length > 4 ? t('more', { n: d.paths.names.length - 4 }) : '' }],
    appData: [{ label: '', value: someOf(d.appData.names) }, { label: '', value: d.thumbnails ? t('thumbnails', { n: d.thumbnails }) : '' }],
    signatures: [{ label: '', value: someOf(d.signatures.names) }],
    files: [{ label: '', value: someOf(d.files.names) }],
    scripts: [],
  };
  const notes: Partial<Record<HiddenKind, string>> = {
    comments: t('commentsNote'), paths: t('pathsNote'), signatures: t('signaturesNote'), files: t('filesNote'), scripts: t('scriptsNote'),
  };
  return KINDS.filter((kind) => d[kind].count > 0).map((kind) => ({
    kind,
    title: kind === 'appData' ? t('appData') : t(kind, { n: d[kind].count }),
    lines: lines[kind].filter((line) => line.value),
    note: notes[kind] ?? '',
    ticked: !KEPT_AT_FIRST.includes(kind),
  }));
}

/** What there is no box for: it goes in any case, or only Redact takes it out. */
export function hiddenNotes(d: HiddenData): string[] {
  return [
    d.versions ? t('versions', { n: d.versions }) : '',
    d.oldPages ? t('oldPages', { n: d.oldPages }) : '',
    d.oldNotes ? t('oldNotes', { n: d.oldNotes }) : '',
    d.unshown ? t('unshown', { n: d.unshown }) : '',
    d.layersOff.length ? t('layersOff', { n: d.layersOff.length, names: someOf(d.layersOff.map((name) => name || '…')) }) : '',
    d.cropped ? t('cropped', { n: d.cropped }) : '',
  ].filter(Boolean);
}

export interface HiddenPanel {
  /** Read what the open files say, unless that is what the panel shows already. */
  load(): void;
  /** Save a copy without what is ticked (the tool page's main button too). */
  cleanAndDownload(): Promise<void>;
  /** Keyboard focus to the panel's first line: the boxes come once the files are read. */
  focusSummary(): void;
  /** A new file: nothing read, and every choice as it was at first. */
  reset(): void;
}

const FIELDS = { title: 'hdTitle', author: 'hdAuthor', subject: 'hdSubject', keywords: 'hdKeywords' } as const;

export function setupHidden(ctx: EditorContext): HiddenPanel {
  const downloadBtn = byId('downloadBtn') as HTMLButtonElement;
  const apply = byId('hdApply') as HTMLButtonElement;
  const said = byId('hdState');
  const body = byId('hdBody');
  const properties = byId('hdProperties');
  const kinds = byId('hdKinds');
  const notes = byId('hdNotes');
  const own = byId('hdOwn');
  const result = byId('hdResult');
  const keepRest = byId('hdKeep') as HTMLInputElement;
  const saveAs = byId('annSaveAs') as HTMLSelectElement;
  const [removeAll, change] = [byId('hdRemove') as HTMLInputElement, byId('hdChange') as HTMLInputElement];
  const field = (key: keyof typeof FIELDS) => byId(FIELDS[key]) as HTMLInputElement | HTMLTextAreaElement;

  /** The files the list is about, by id, and what they say (null until it is read). */
  let shown = '';
  let data: HiddenData | null = null;
  let reading: Promise<void> = Promise.resolve();
  /** Boxes the visitor changed: they stay so when pages are added and the list is made again. */
  const chosen = new Map<HiddenKind, boolean>();
  const ticked = (kind: HiddenKind) => chosen.get(kind) ?? !KEPT_AT_FIRST.includes(kind);

  function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }
  /** Lines with a label as a list of terms, the others as they are. */
  function show(lines: readonly Line[]): HTMLElement[] {
    const labelled = lines.filter((line) => line.label);
    const list = make('dl', 'hd-list');
    for (const { label, value } of labelled) {
      const pair = make('div');
      pair.append(make('dt', '', label), make('dd', '', value));
      list.append(pair);
    }
    return [...(labelled.length ? [list] : []), ...lines.filter((line) => !line.label).map(({ value }) => make('p', 'hd-line', value))];
  }

  function showData(d: HiddenData) {
    data = d;
    said.textContent = '';
    body.hidden = false;
    const lines = propertyLines(d);
    properties.replaceChildren(...(lines.length ? show(lines) : [make('p', 'muted tp-note', t('noProperties'))]));
    byId('hdRemoveText').textContent = t(d.properties ? 'removeAll' : 'leaveNone');
    byId('hdChangeText').textContent = t(d.properties ? 'change' : 'addSome');
    byId('hdKeepRow').hidden = !d.properties;
    // What the visitor is typing stays when the list is made again.
    if (!change.checked) for (const key of Object.keys(FIELDS) as (keyof typeof FIELDS)[]) field(key).value = d[key];
    const rows = hiddenRows(d).map((row) => {
      const el = make('div', 'hd-kind');
      const label = make('label', 'tp-check');
      const box = make('input');
      const details = make('div', 'hd-details');
      box.type = 'checkbox';
      box.checked = ticked(row.kind);
      box.dataset.kind = row.kind;
      box.addEventListener('change', () => { chosen.set(row.kind, box.checked); });
      label.append(box, make('strong', '', row.title));
      details.append(...show(row.lines), ...(row.note ? [make('p', 'muted tp-note', row.note)] : []));
      if (details.childElementCount) {
        details.id = `hd-${row.kind}`;
        box.setAttribute('aria-describedby', details.id);
      }
      el.append(label, details);
      return el;
    });
    const stays = hiddenNotes(d);
    kinds.replaceChildren(...(rows.length || stays.length ? rows : [make('p', 'muted tp-note', t('nothingElse'))]));
    notes.replaceChildren(...stays.map((text) => make('p', 'muted tp-note', text)));
  }

  function load() {
    // The opened file first: the properties are its own.
    const used = [...new Set(ctx.orderedIds().map((id) => ctx.state.get(id)!.sourceId))].sort((a, b) => Number(b === ctx.mainSid) - Number(a === ctx.mainSid));
    // Marks made in DocLab, today or in an earlier visit, are lifted off the pages. Each is saved
    // as a comment with a date; signatures and other pictures are drawn into the page.
    const marks = saveAs.value === 'flatten' ? 0 : [...ctx.annots.values()].flat().filter((mark) => mark.kind !== 'image').length;
    const key = [...used, marks].join(' ');
    if (key === shown || !used.length) return;
    shown = key;
    data = null;
    if (body.hidden) said.textContent = t('reading');
    const files = used.map((id) => ctx.sources.get(id)!.bytes.slice(0));
    reading = pdfApi().hiddenData(giveAll(files, files)).then(
      (d) => { if (shown === key) showData({ ...d, comments: { ...d.comments, count: d.comments.count + marks } }); },
      (e) => { console.error(e); if (shown === key) { shown = ''; said.textContent = shortError(e); } },
    );
  }

  function options(): CleanOpts {
    const typed = Object.fromEntries((Object.keys(FIELDS) as (keyof typeof FIELDS)[]).map((key) => [key, field(key).value])) as Record<keyof typeof FIELDS, string>;
    return {
      ...(change.checked ? { properties: { ...typed, keepRest: keepRest.checked } } : {}),
      remove: KINDS.filter(ticked),
    };
  }

  async function cleanAndDownload() {
    if (ctx.tileCount() === 0) return;
    const target = await ctx.saveAs(`${fileNameFor('clean', { name: ctx.baseName() })}.pdf`);
    if (!target) return;
    apply.disabled = true;
    downloadBtn.disabled = true;
    result.textContent = '';
    ctx.setStatus(t('working'));
    try {
      load(); // the document may have changed since the list was made
      await reading;
      const opts = options();
      const input = ctx.untouched() ? ctx.sources.get(ctx.mainSid!)!.bytes.slice(0) : toAB(await ctx.composeBaked(ctx.orderedIds()));
      await ctx.saveInto(target, await pdfApi().cleanHidden(give(input), opts));
      ctx.dirty = false;
      const left = KINDS.some((kind) => !!data?.[kind].count && !opts.remove.includes(kind));
      const msg = [t('done', { saved: savedNote(target) }), left ? t('kept') : ''].filter(Boolean).join(' ');
      ctx.reportDone(msg);
      result.textContent = msg;
    } catch (e) {
      console.error(e);
      ctx.setStatus(shortError(e), 'err');
    } finally {
      await target.release();
      apply.disabled = false;
      ctx.updateButtons();
    }
  }
  apply.addEventListener('click', () => void cleanAndDownload());

  const showOwn = () => { own.hidden = !change.checked; };
  for (const choice of [removeAll, change]) choice.addEventListener('change', showOwn);

  return {
    load,
    cleanAndDownload,
    focusSummary: () => byId('hdHelp').focus(),
    reset() {
      shown = '';
      data = null;
      chosen.clear();
      removeAll.checked = true;
      keepRest.checked = true;
      showOwn();
      body.hidden = true;
      said.textContent = '';
      result.textContent = '';
    },
  };
}
