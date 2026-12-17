// Stage 3 rows 1 and 2: unlock and password-protect. A protected file must
// open only with its password (in pdf-lib AND in pdf.js, which the editor
// uses), with AES-256; unlocking must need the real password and produce a
// copy that opens without one.
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { PDFDocument, PDFDict, PDFName, PDFNumber } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analyze } from './pdfInspect';
import { api } from './pdfOps';
import * as F from '../test/pdfFixtures';

async function pdfjsText(bytes: Uint8Array, password?: string): Promise<string> {
  const pdf = await getDocument({ data: bytes.slice(), password, useWorkerFetch: false, verbosity: 0 }).promise;
  const tc = await (await pdf.getPage(1)).getTextContent();
  return tc.items.map((t) => ('str' in t ? t.str : '')).join(' ');
}

describe('protect', () => {
  it('encrypts with AES-256 and opens only with the password', async () => {
    const out = await api.protect(await F.save(await F.plain(2, 'Secret')), { password: 'correct horse', noPrinting: true });
    // Encryption dictionary: AES-256 (V5 / R6).
    const raw = await PDFDocument.load(out, { ignoreEncryption: true });
    const enc = raw.context.lookup(raw.context.trailerInfo.Encrypt, PDFDict);
    expect(enc.lookup(PDFName.of('V'), PDFNumber).asNumber()).toBe(5);
    expect(enc.lookup(PDFName.of('R'), PDFNumber).asNumber()).toBe(6);
    // DocLab's own check: needs the password, rejects a wrong one, accepts the right one.
    expect((await analyze(F.ab(out))).problem).toBe('password');
    expect((await analyze(F.ab(out), 'wrong')).problem).toBe('wrongPassword');
    expect((await analyze(F.ab(out), 'correct horse')).problem).toBeNull();
    // pdf.js (the editor's renderer and Firefox's reader) refuses without it and reads it with it.
    await expect(pdfjsText(out)).rejects.toThrow();
    expect(await pdfjsText(out, 'correct horse')).toContain('Secret 1');
  });

  it('keeps forms and bookmarks inside the protected file', async () => {
    const out = await api.protect(await F.save(await F.rich()), { password: 'pw' });
    const info = await analyze(F.ab(out), 'pw');
    expect(info.losses).toEqual(expect.arrayContaining(['forms', 'bookmarks', 'openPassword']));
  });

  it('round-trips a password with accents and symbols through pdf.js', async () => {
    const password = 'Pässwörd-€-2026';
    const out = await api.protect(await F.save(await F.plain(1, 'Accents')), { password });
    expect((await analyze(F.ab(out), password)).problem).toBeNull();
    expect(await pdfjsText(out, password)).toContain('Accents 1');
  });

  it('refuses an empty password', async () => {
    await expect(api.protect(await F.save(await F.plain(1)), { password: '' })).rejects.toThrow(/password/i);
  });
});

describe('unlock', () => {
  it('opens an AES-128 file with its password and gives an unprotected copy', async () => {
    const doc = await F.plain(1, 'Aes128');
    doc.encrypt({ userPassword: 'pw128', ownerPassword: 'owner', algorithm: 'AES-128' } as never);
    const locked = F.ab(await doc.save());
    const info = await analyze(locked, 'pw128');
    expect(info.problem).toBeNull();
    expect(await pdfjsText(info.decrypted!)).toContain('Aes128 1');
    expect(Buffer.from(info.decrypted!).toString('latin1')).not.toContain('/Encrypt');
  });

  const qa = F.desktopQa('qa-protected.pdf');
  it.skipIf(!existsSync(qa))('opens the desktop QA file (RC4, 40-bit) with its password', async () => {
    const b = readFileSync(qa);
    const bytes = F.ab(new Uint8Array(b));
    expect((await analyze(bytes)).problem).toBe('password');
    const info = await analyze(bytes, 'doclab');
    expect(info.problem).toBeNull();
    expect(await pdfjsText(info.decrypted!)).toContain('Protected page 1');
    expect(Buffer.from(info.decrypted!).toString('latin1')).not.toContain('/Encrypt');
  });
});
