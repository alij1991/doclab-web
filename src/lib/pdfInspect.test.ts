import { describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { analyze, hasPdfHeader } from './pdfInspect';
import { api } from './pdfOps';
import * as F from '../test/pdfFixtures';

describe('analyze: can the file be opened?', () => {
  it('opens a plain PDF and reports nothing lost', async () => {
    const info = await analyze(await F.save(await F.plain(3)));
    expect(info).toMatchObject({ pages: 3, problem: null, losses: [], decrypted: null });
  });

  it('says "empty" for a 0-byte file', async () => {
    expect((await analyze(new ArrayBuffer(0))).problem).toBe('empty');
  });

  it('says "notPdf" for a renamed text file', async () => {
    const txt = F.ab(new TextEncoder().encode('just some text, renamed to .pdf'));
    expect((await analyze(txt)).problem).toBe('notPdf');
  });

  it('says "damaged" for a header followed by garbage', async () => {
    expect((await analyze(F.garbagePdf())).problem).toBe('damaged');
  });

  it('says "damaged" for a file cut off inside its first object', async () => {
    // (pdf-lib 2.11 recovers what it can from some cut files, as pdf.js does;
    // a file that stops before any page exists can only be "damaged".)
    const whole = new Uint8Array(await F.save(await F.plain(2)));
    const info = await analyze(F.ab(whole.subarray(0, 60)));
    expect(info.problem).toBe('damaged');
  });

  it('says "password" (not "damaged") for a file that needs a password to open', async () => {
    const info = await analyze(await F.userPassword());
    expect(info).toMatchObject({ pages: 0, problem: 'password', decrypted: null });
  });

  it('opens a password-protected (AES-256) file with its password, never without', async () => {
    const locked = await F.userPassword(); // pdf-lib 2.11 encrypts with AES-256 by default
    expect((await analyze(locked, 'wrong')).problem).toBe('wrongPassword');
    const info = await analyze(locked, 'open-sesame');
    expect(info.problem).toBeNull();
    expect(info.pages).toBe(2);
    expect(info.losses).toContain('openPassword'); // not 'restrictions': the file needed its password
    const copy = await PDFDocument.load(info.decrypted!);
    expect(copy.isEncrypted).toBe(false);
    // No trace of the encryption may survive, not even a dangling pointer that
    // a later save writes back into the trailer, and the title must stay.
    expect(Buffer.from(info.decrypted!).toString('latin1')).not.toContain('/Encrypt');
    expect(copy.getTitle()).toBe('Locked report');
    const edited = await api.compose([{ id: 'm', bytes: F.ab(info.decrypted!) }], [{ sourceId: 'm', index: 0, rotate: 90 }, { sourceId: 'm', index: 1, rotate: 0 }], 'm');
    expect(Buffer.from(edited).toString('latin1')).not.toContain('/Encrypt');
    expect((await PDFDocument.load(edited)).getTitle()).toBe('Locked report');
    // The owner password opens it too, as in every reader.
    expect((await analyze(locked, 'owner-secret')).problem).toBeNull();
  });

  it('turns away certificate (public-key) security with its own reason', async () => {
    expect((await analyze(await F.certificateLocked())).problem).toBe('certificate');
  });

  it('opens an owner-password-only file and hands back a decrypted copy', async () => {
    const info = await analyze(await F.ownerOnly());
    expect(info.problem).toBeNull();
    expect(info.pages).toBe(2);
    expect(info.losses).toContain('restrictions');
    expect(info.decrypted).toBeInstanceOf(Uint8Array);
    // The copy opens with no password and is no longer encrypted.
    const reopened = await PDFDocument.load(info.decrypted!);
    expect(reopened.isEncrypted).toBe(false);
    expect(reopened.getPageCount()).toBe(2);
    expect(Buffer.from(info.decrypted!).toString('latin1')).not.toContain('/Encrypt');
  });
});

describe('analyze: what an export would drop', () => {
  const lossesOf = async (doc: PDFDocument) => (await analyze(await F.save(doc))).losses;

  it('detects form fields', async () => expect(await lossesOf(await F.withForm())).toContain('forms'));
  it('detects bookmarks', async () => expect(await lossesOf(await F.withBookmarks())).toContain('bookmarks'));
  it('detects embedded files', async () => expect(await lossesOf(await F.withAttachment())).toContain('attachments'));
  it('detects file-attachment annotations', async () =>
    expect(await lossesOf(await F.withFileAttachmentAnnot())).toContain('attachments'));
  it('detects page labels', async () => expect(await lossesOf(await F.withPageLabels())).toContain('pageLabels'));
  it('detects tags', async () => expect(await lossesOf(await F.tagged())).toContain('tags'));
  it('does not call MarkInfo << /Marked false >> without a structure tree "tagged"', async () =>
    expect(await lossesOf(await F.tagged(false, false))).not.toContain('tags'));
  it('detects PDF/A by output intent', async () => expect(await lossesOf(await F.pdfA('outputIntents'))).toContain('pdfa'));
  it('detects PDF/A by compressed XMP metadata', async () => expect(await lossesOf(await F.pdfA('xmp'))).toContain('pdfa'));
  it('detects internal links by /Dest', async () => expect(await lossesOf(await F.withLink('dest'))).toContain('internalLinks'));
  it('detects internal links by GoTo action', async () => expect(await lossesOf(await F.withLink('goto'))).toContain('internalLinks'));
  it('ignores web links', async () => expect(await lossesOf(await F.withLink('uri'))).not.toContain('internalLinks'));

  it('reports what a restricted form would lose, after decrypting it', async () => {
    const info = await analyze(await F.ownerOnly(await F.withForm()));
    expect(info.losses).toEqual(expect.arrayContaining(['restrictions', 'forms']));
  });
});

describe('hasPdfHeader', () => {
  it('finds the header after leading junk within 1024 bytes', () => {
    const bytes = new Uint8Array(600);
    bytes.set(new TextEncoder().encode('%PDF-1.4'), 500);
    expect(hasPdfHeader(bytes)).toBe(true);
  });
  it('rejects a header that starts after byte 1024', () => {
    const bytes = new Uint8Array(1200);
    bytes.set(new TextEncoder().encode('%PDF-1.4'), 1100);
    expect(hasPdfHeader(bytes)).toBe(false);
  });
});
