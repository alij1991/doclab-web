// What a photo says beside its picture. A JPEG from a phone or a camera can
// hold the place it was taken, the time, the device and its serial number,
// and the name of its owner; also a small copy of itself and, after its end,
// a second picture or a short film. None of that is needed to show it. pdf-lib
// puts a JPEG into a PDF byte for byte, so all of it used to travel along.
// withoutNotes() leaves it out and keeps every byte the picture is made of,
// and photoNotes() reads what is there. Pure functions; unit-tested.
import { xmpList, xmpOne } from './xmp';

/** One part of a JPEG: its marker's code, and where it starts and ends, marker included. */
interface Part { marker: number; start: number; end: number }

const [SOI, EOI, SOS, JFIF, COMMENT] = [0xd8, 0xd9, 0xda, 0xe0, 0xfe];

/**
 * The parts of a JPEG, from its first marker to its end, found the way
 * decoders find them: stray bytes before a marker are passed over, and so is
 * everything after the end. Null when it isn't a JPEG.
 */
function partsOf(b: Uint8Array): Part[] | null {
  let p = b.indexOf(0xff);
  while (p >= 0 && b[p + 1] !== SOI) p = b.indexOf(0xff, p + 1);
  if (p < 0) return null;
  const parts: Part[] = [{ marker: SOI, start: p, end: p + 2 }];
  p += 2;
  while ((p = b.indexOf(0xff, p)) >= 0) {
    while (b[p + 1] === 0xff) p++; // fill bytes before a marker
    const marker = b[p + 1];
    if (marker === undefined) break;
    if (marker === 0) { p += 2; continue; }
    let end = p + 2;
    // All but a few markers are followed by their length, which counts itself.
    if (marker > 0x01 && !(marker >= 0xd0 && marker <= EOI)) {
      end = Math.min(b.length, end + Math.max(2, ((b[p + 2] ?? 0) << 8) | (b[p + 3] ?? 0)));
      if (marker === SOS) end = endOfScan(b, end);
    }
    parts.push({ marker, start: p, end });
    if (marker === EOI) break;
    p = end;
  }
  return parts;
}

/** Where the coded picture data starting at `p` ends: at the first marker that isn't part of it. */
function endOfScan(b: Uint8Array, p: number): number {
  while ((p = b.indexOf(0xff, p)) >= 0 && p + 1 < b.length) {
    const next = b[p + 1]!;
    if (next === 0xff) p++;
    else if (next < 0xc0 || (next >= 0xd0 && next <= 0xd7)) p += 2; // 00 stands for a plain FF, D0 to D7 are restarts
    else return p;
  }
  return b.length;
}

const startsWith = (b: Uint8Array, part: Part, id: string) => {
  const at = part.start + 4;
  return at + id.length <= part.end && [...id].every((ch, i) => b[at + i] === ch.charCodeAt(0));
};

/**
 * Whether a part only says something about the picture. What stays is the
 * picture, how its colours are stored (JFIF, Adobe) and its colour profile.
 */
function isNote(b: Uint8Array, part: Part): boolean {
  if (part.marker === COMMENT) return true;
  if (part.marker < 0xe0 || part.marker > 0xef) return false;
  if (part.marker === JFIF) return !startsWith(b, part, 'JFIF\0');
  if (part.marker === 0xe2) return !startsWith(b, part, 'ICC_PROFILE\0');
  if (part.marker === 0xee) return !startsWith(b, part, 'Adobe');
  return true;
}

/** The JFIF part without the small copy of the picture it can hold. */
function plainJfif(b: Uint8Array, part: Part): Uint8Array {
  if (part.end - part.start <= 18) return b.subarray(part.start, part.end);
  const out = b.slice(part.start, part.start + 18);
  out.set([0, 16], 2); // its length
  out.set([0, 0], 16); // the small copy's width and height
  return out;
}

function joined(pieces: Uint8Array[], whole: Uint8Array): Uint8Array {
  const size = pieces.reduce((n, piece) => n + piece.length, 0);
  if (size === whole.length) return whole;
  const out = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) { out.set(piece, at); at += piece.length; }
  return out;
}

/** The same picture without its notes: the very same bytes when it has none, or isn't a JPEG. */
export function withoutNotes(jpeg: Uint8Array): Uint8Array {
  const parts = partsOf(jpeg);
  if (!parts?.some((p) => p.marker === SOS)) return jpeg;
  const kept = parts.filter((p) => !isNote(jpeg, p));
  return joined(kept.map((p) => (p.marker === JFIF ? plainJfif(jpeg, p) : jpeg.subarray(p.start, p.end))), jpeg);
}

/** The same for a JPEG 2000 picture, whose notes sit in boxes of their own. */
export function withoutNotesJp2(jp2: Uint8Array): Uint8Array {
  const view = new DataView(jp2.buffer, jp2.byteOffset, jp2.byteLength);
  if (jp2.length < 12 || view.getUint32(4) !== 0x6a502020) return jp2; // a bare picture has no boxes
  const kept: Uint8Array[] = [];
  for (let p = 0; p + 8 <= jp2.length; ) {
    let size = view.getUint32(p);
    if (size === 1 && p + 16 <= jp2.length) size = view.getUint32(p + 8) * 2 ** 32 + view.getUint32(p + 12);
    const end = size === 0 ? jp2.length : p + size;
    if (end < p + 8 || end > jp2.length) return jp2; // damaged: left alone
    const type = String.fromCharCode(...jp2.subarray(p + 4, p + 8));
    if (!['xml ', 'uuid', 'uinf', 'jp2i'].includes(type)) kept.push(jp2.subarray(p, end));
    p = end;
  }
  return joined(kept, jp2);
}

// ---------- Reading them ----------

/** What a photo's notes say. Empty where they say nothing. */
export interface PhotoNotes {
  /** Latitude and longitude, in degrees. */
  place: [number, number] | null;
  /** The phone or camera, such as "Apple iPhone 15". */
  camera: string;
  /** The serial number of the camera, or of its lens. */
  serial: string;
  /** The photographer, the owner of the camera, the holder of the rights. */
  names: string[];
  /** When it was taken: "2026-12-01T14:30:05", with the time zone where the camera wrote it. */
  taken: string;
}

/** What the notes of a JPEG say, or null when it has none. */
export function photoNotes(jpeg: Uint8Array): PhotoNotes | null {
  const parts = partsOf(jpeg);
  if (!parts?.some((p) => p.marker === SOS)) return null;
  const small = parts.some((p) => p.marker === JFIF && p.end - p.start > 18);
  if (!small && !parts.some((p) => isNote(jpeg, p)) && !more(jpeg.subarray(parts.at(-1)!.end))) return null;
  const notes: PhotoNotes = { place: null, camera: '', serial: '', names: [], taken: '' };
  const name = (s: string) => { if (s && !notes.names.includes(s)) notes.names.push(s); };
  for (const part of parts) {
    if (part.marker === SOS) break;
    const from = (id: string) => (startsWith(jpeg, part, id) ? jpeg.subarray(part.start + 4 + id.length, part.end) : null);
    if (part.marker === 0xe1) {
      const exif = from('Exif\0\0');
      if (exif) readExif(exif, notes, name);
      const xmp = from('http://ns.adobe.com/xap/1.0/\0');
      if (xmp) {
        const xml = new TextDecoder().decode(xmp);
        xmpList(xml, 'dc:creator').forEach(name);
        name(xmpOne(xml, 'aux:OwnerName'));
        const [lat, lon] = [xmpDegrees(xmpOne(xml, 'exif:GPSLatitude')), xmpDegrees(xmpOne(xml, 'exif:GPSLongitude'))];
        if (lat !== null && lon !== null) notes.place ??= [lat, lon];
        notes.camera ||= device(xmpOne(xml, 'tiff:Make'), xmpOne(xml, 'tiff:Model'));
        notes.serial ||= xmpOne(xml, 'aux:SerialNumber');
      }
    } else if (part.marker === 0xed) {
      const photoshop = from('Photoshop 3.0\0');
      if (photoshop) readIptc(photoshop).forEach(name);
    }
  }
  return notes;
}

/** Whether what follows the end of a picture is something, and not a line break or empty space. */
function more(rest: Uint8Array): boolean {
  let bytes = 0;
  return rest.some((c) => c > 0x20 && ++bytes >= 64);
}

/** Text as it was most likely meant: UTF-8, or the older Western European letters. */
function words(b: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

/** "Canon" and "Canon EOS R5" are one name, "Apple" and "iPhone 15" are two. */
const device = (make: string, model: string) => (model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`).trim();

/** XMP writes "48,51.4917N" or "48,51,29N". */
function xmpDegrees(s: string): number | null {
  const m = /^(\d+),([\d.]+)(?:,([\d.]+))?([NSEW])$/.exec(s);
  if (!m) return null;
  const value = Number(m[1]) + Number(m[2]) / 60 + Number(m[3] ?? 0) / 3600;
  return m[4] === 'S' || m[4] === 'W' ? -value : value;
}

/** EXIF: a small TIFF file, whose lists of tags point at one another. */
function readExif(b: Uint8Array, notes: PhotoNotes, name: (s: string) => void): void {
  if (b.length < 8) return; // cut off
  const little = b[0] === 0x49 && b[1] === 0x49;
  if (!little && !(b[0] === 0x4d && b[1] === 0x4d)) return;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8];
  /** The tags of the list at `at`: where each one's value is. */
  const list = (at: number) => {
    const tags = new Map<number, { type: number; count: number; at: number }>();
    if (at < 8 || at + 2 > b.length) return tags;
    const count = view.getUint16(at, little);
    for (let i = 0, e = at + 2; i < count && e + 12 <= b.length; i++, e += 12) {
      const type = view.getUint16(e + 2, little);
      const n = view.getUint32(e + 4, little);
      const size = (SIZES[type] ?? 0) * n;
      const where = size <= 4 ? e + 8 : view.getUint32(e + 8, little);
      if (size > 0 && where + size <= b.length) tags.set(view.getUint16(e, little), { type, count: n, at: where });
    }
    return tags;
  };
  type Tags = ReturnType<typeof list>;
  const text = (tags: Tags, tag: number) => {
    const t = tags.get(tag);
    if (!t || (t.type !== 2 && t.type !== 7 && t.type !== 1)) return '';
    const raw = b.subarray(t.at, t.at + t.count);
    // Windows keeps its own notes, such as the author's, in UTF-16.
    const windows = tag >= 0x9c9b && tag <= 0x9c9f;
    return (windows ? new TextDecoder('utf-16le').decode(raw) : words(raw)).replace(/\0[^]*$/, '').trim();
  };
  const offset = (tags: Tags, tag: number) => { const t = tags.get(tag); return t?.type === 4 ? view.getUint32(t.at, little) : 0; };
  const degrees = (tags: Tags, tag: number, minus: string) => {
    const t = tags.get(tag);
    if (t?.type !== 5 || t.count < 1) return null;
    let value = 0;
    for (let i = 0; i < Math.min(3, t.count); i++) {
      const [over, under] = [view.getUint32(t.at + i * 8, little), view.getUint32(t.at + i * 8 + 4, little)];
      if (under) value += over / under / 60 ** i;
      else if (i === 0) return null; // written when the phone didn't know
    }
    return text(tags, tag - 1).startsWith(minus) ? -value : value;
  };

  const main = list(view.getUint32(4, little));
  const photo = list(offset(main, 0x8769));
  const gps = list(offset(main, 0x8825));
  const [lat, lon] = [degrees(gps, 2, 'S'), degrees(gps, 4, 'W')];
  if (lat !== null && lon !== null) notes.place = [lat, lon];
  notes.camera = device(text(main, 0x010f), text(main, 0x0110));
  notes.serial = text(photo, 0xa431) || text(photo, 0xa435);
  for (const [tags, tag] of [[main, 0x013b], [main, 0x9c9d], [photo, 0xa430], [main, 0x8298]] as const) name(text(tags, tag));
  const when = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(text(photo, 0x9003) || text(main, 0x0132));
  if (when) notes.taken = `${when[1]}-${when[2]}-${when[3]}T${when[4]}${/^[+-]\d\d:\d\d$/.exec(text(photo, 0x9011))?.[0] ?? ''}`;
}

/** The names in the notes press agencies and photo programs write (IPTC): the author and the holder of the rights. */
function readIptc(b: Uint8Array): string[] {
  const names: string[] = [];
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = 0; p + 12 <= b.length && view.getUint32(p) === 0x3842494d; ) { // "8BIM"
    const id = view.getUint16(p + 4);
    const label = b[p + 6]! + 1;
    const at = p + 6 + label + (label % 2);
    if (at + 4 > b.length) break;
    const size = view.getUint32(at);
    if (id === 0x0404) {
      const end = Math.min(b.length, at + 4 + size);
      for (let q = at + 4; q + 5 <= end && b[q] === 0x1c; ) {
        const length = view.getUint16(q + 3);
        if (b[q + 1] === 2 && (b[q + 2] === 80 || b[q + 2] === 116)) names.push(words(b.subarray(q + 5, Math.min(end, q + 5 + length))).trim());
        q += 5 + length;
      }
    }
    p = at + 4 + size + (size % 2);
  }
  return names;
}
