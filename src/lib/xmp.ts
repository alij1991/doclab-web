// Reading XMP, the XML in which programs keep a file's properties a second
// time, often with more: who changed it when, and what it was made from. PDFs
// and photos both have it. There is no XML parser in a web worker, and only a
// few values are wanted, so they are picked out of the text. Nothing is ever
// written back: DocLab removes XMP as a whole. Pure functions.

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** An XML text as it reads: without tags, with its entities filled in. */
function plain(s: string): string {
  return s
    .replace(/<!\[CDATA\[([^]*?)\]\]>|<[^>]*>/g, (_, data?: string) => data ?? ' ')
    .replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{2,4}));/gi, (whole, hex?: string, dec?: string, name?: string) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? whole;
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** What is inside every element `name`, such as "dc:creator", tags and all. */
function inside(xml: string, name: string): string[] {
  const found: string[] = [];
  const [open, close] = [`<${name}`, `</${name}>`];
  for (let at = xml.indexOf(open); at >= 0; at = xml.indexOf(open, at + open.length)) {
    const after = xml[at + open.length];
    if (after === undefined || !/[\s>/]/.test(after)) continue; // a longer name
    const start = xml.indexOf('>', at) + 1;
    const end = start > 0 && xml[start - 2] !== '/' ? xml.indexOf(close, start) : -1;
    if (end >= 0) found.push(xml.slice(start, end));
  }
  return found;
}

/** The items of a list, such as the names in dc:creator; or the one value a list of one is sometimes written as. */
export function xmpList(xml: string, name: string): string[] {
  const all = inside(xml, name).flatMap((body) => (body.includes('<rdf:li') ? inside(body, 'rdf:li') : [body])).map(plain);
  const attribute = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(xml);
  if (attribute) all.push(plain(attribute[1] ?? attribute[2]!));
  return [...new Set(all.filter(Boolean))];
}

/** A single value, or '' when the XMP doesn't have it. */
export const xmpOne = (xml: string, name: string): string => xmpList(xml, name)[0] ?? '';

/** How many steps the list `name` has, such as xmpMM:History. */
export const xmpSteps = (xml: string, name: string): number =>
  inside(xml, name).reduce((n, body) => n + (body.match(/<rdf:li[\s>/]/g)?.length ?? 0), 0);

/** XMP bytes as text, in whichever Unicode form they are written. */
export function xmpText(b: Uint8Array): string {
  const form = b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0 && b[1] === 0x3c ? 'utf-16be' : b[0] === 0x3c && b[1] === 0 ? 'utf-16le' : 'utf-8';
  return new TextDecoder(form).decode(b);
}
