import { describe, expect, it } from 'vitest';
import { forgetSignature, loadSignature, saveSignature } from './savedSignature';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  constructor(private readonly limit = Infinity) {}
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(k: string) { return this.map.get(k) ?? null; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  removeItem(k: string) { this.map.delete(k); }
  setItem(k: string, v: string) {
    if (v.length > this.limit) throw new DOMException('full', 'QuotaExceededError');
    this.map.set(k, v);
  }
}

const png = (n: number) => {
  const b = new Uint8Array(8 + n);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < b.length; i++) b[i] = i % 256;
  return b;
};

describe('remembered signature', () => {
  it('is kept and read back unchanged, then forgotten', () => {
    const store = new MemoryStorage();
    const sig = { png: png(70_000), aspect: 3.2 };
    expect(saveSignature(sig, store)).toBe(true);
    const back = loadSignature(store)!;
    expect(back.aspect).toBe(3.2);
    expect(Buffer.compare(Buffer.from(back.png), Buffer.from(sig.png))).toBe(0);
    forgetSignature(store);
    expect(loadSignature(store)).toBeNull();
  });

  it('says so when the browser will not keep it', () => {
    expect(saveSignature({ png: png(10_000), aspect: 2 }, new MemoryStorage(100))).toBe(false);
    expect(saveSignature({ png: png(10), aspect: 2 }, null)).toBe(false);
  });

  it('ignores anything in its place that is not a signature', () => {
    const store = new MemoryStorage();
    for (const junk of ['not json', '{"png":"aGVsbG8=","aspect":2}', '{"png":"","aspect":-1}', '{"aspect":2}']) {
      store.setItem('doclab:signature', junk);
      expect(loadSignature(store), junk).toBeNull();
    }
    expect(loadSignature(null)).toBeNull();
  });
});
