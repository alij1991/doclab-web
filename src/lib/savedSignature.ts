// "Remember this signature on this device": the signature picture, kept in
// this browser's storage for this site only, when the visitor asks for it. It
// is never sent anywhere, and Forget (or clearing the site's data) removes it.

const KEY = 'doclab:signature';
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A signature picture is small; anything far bigger is not one of ours. */
const MAX_BYTES = 2_000_000;

export interface SavedSignature {
  /** The signature as a PNG. */
  png: Uint8Array;
  /** Width over height. */
  aspect: number;
}

/** The browser's storage, or null where it is blocked (some private modes, strict settings). */
export function deviceStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** The remembered signature, or null if there is none or it can't be read. */
export function loadSignature(store: Storage | null = deviceStorage()): SavedSignature | null {
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { png?: unknown; aspect?: unknown };
    if (typeof v.png !== 'string' || typeof v.aspect !== 'number' || !(v.aspect > 0) || !Number.isFinite(v.aspect)) return null;
    const png = fromBase64(v.png);
    if (png.length > MAX_BYTES || PNG.some((b, i) => png[i] !== b)) return null;
    return { png, aspect: v.aspect };
  } catch {
    return null;
  }
}

/** Remember `sig` on this device. False if the browser wouldn't keep it. */
export function saveSignature(sig: SavedSignature, store: Storage | null = deviceStorage()): boolean {
  if (!store || sig.png.length > MAX_BYTES) return false;
  try {
    store.setItem(KEY, JSON.stringify({ png: toBase64(sig.png), aspect: sig.aspect }));
    return true;
  } catch {
    return false; // full, or blocked
  }
}

/** Forget the remembered signature. */
export function forgetSignature(store: Storage | null = deviceStorage()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    /* nothing to forget, or storage blocked */
  }
}
