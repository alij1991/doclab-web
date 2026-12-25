// A real job for every tool, for network-check.mjs: the files it is given, the
// steps a visitor takes on its page, and what must be in the file that comes
// out. The files are made here, so the repository holds no test documents.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const PASSWORD = 'only for this test';
/** The name nobody should find in a clean copy. */
const SECRET = 'Rosa Lopez';

/** Draws a picture in `page` (a browser has the canvas Node lacks) and returns its bytes. */
async function picture(page, type, width, height, lines) {
  const url = await page.run((mime, w, h, text) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, w, h);
    if (text.length) {
      c.fillStyle = '#111';
      c.font = `${Math.round(w / 22)}px Arial, "Liberation Sans", sans-serif`;
      text.forEach((line, i) => c.fillText(line, w / 12, h / 8 + (i * w) / 14));
    } else { // detail all over, as in a photo
      for (let y = 0; y < h; y += 6) for (let x = 0; x < w; x += 6) { c.fillStyle = `rgb(${(x * 7 + y) % 256},${(y * 5) % 256},${(x * y) % 256})`; c.fillRect(x, y, 6, 6); }
    }
    return canvas.toDataURL(mime, 0.95);
  }, type, width, height, lines);
  return Buffer.from(url.split(',')[1], 'base64');
}

/** A photo of a signature: dark ink on paper that is not quite white, with a shadow over half of it. */
async function signaturePhoto(page) {
  const url = await page.run(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 700 });
    const c = canvas.getContext('2d');
    const paper = c.createLinearGradient(0, 0, 1200, 0);
    paper.addColorStop(0, '#e4e1da');
    paper.addColorStop(1, '#b9b6ae');
    c.fillStyle = paper;
    c.fillRect(0, 0, 1200, 700);
    c.strokeStyle = '#1b2a6b';
    c.lineWidth = 9;
    c.beginPath();
    c.moveTo(220, 420);
    c.bezierCurveTo(330, 120, 420, 180, 400, 430);
    c.bezierCurveTo(520, 260, 600, 300, 590, 440);
    c.bezierCurveTo(700, 280, 820, 330, 960, 380);
    c.stroke();
    return canvas.toDataURL('image/jpeg', 0.9);
  });
  return Buffer.from(url.split(',')[1], 'base64');
}

/** Makes the documents the jobs use, in `folder`: { name: path }. */
export async function makeSamples(page, folder) {
  const out = {};
  const keep = (name, bytes) => { out[name] = join(folder, name); writeFileSync(out[name], bytes); };
  const letter = async (pages, wording) => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= pages; i++) {
      const p = doc.addPage([612, 792]);
      p.drawText(`Agreement with Ana Silva, page ${i}`, { x: 72, y: 700, size: 18, font });
      p.drawText(wording, { x: 72, y: 660, size: 14, font });
    }
    return doc;
  };
  keep('letter.pdf', await (await letter(3, 'The price is 4711 dollars.')).save());
  keep('second.pdf', await (await letter(1, 'An extra page.')).save());
  keep('changed.pdf', await (await letter(3, 'The price is 5822 dollars.')).save());

  const form = await letter(1, 'Please fill in your name.');
  form.getForm().createTextField('full_name').addToPage(form.getPage(0), { x: 72, y: 600, width: 220, height: 24 });
  keep('form.pdf', await form.save());

  const locked = await letter(1, 'Behind a password.');
  locked.encrypt({ userPassword: PASSWORD, ownerPassword: PASSWORD });
  keep('locked.pdf', await locked.save());

  const photo = await picture(page, 'image/jpeg', 1600, 1200, []);
  keep('photo.jpg', photo);
  keep('drawing.png', await picture(page, 'image/png', 600, 400, ['A drawing']));
  keep('signature.jpg', await signaturePhoto(page));
  const heavy = await PDFDocument.create(); // four times the detail the page can show
  heavy.addPage([612, 792]).drawImage(await heavy.embedJpg(photo), { x: 72, y: 500, width: 200, height: 150 });
  keep('heavy.pdf', await heavy.save());
  const scan = await PDFDocument.create(); // a page that is only a picture of words
  scan.addPage([612, 792]).drawImage(await scan.embedJpg(await picture(page, 'image/jpeg', 1700, 2200, ['Invoice for Ana Silva', 'Paid in full on Monday'])), { x: 0, y: 0, width: 612, height: 792 });
  keep('scan.pdf', await scan.save());

  const telling = await letter(1, 'A photo and a comment.'); // it says who made it, in three places
  telling.setAuthor(SECRET);
  const words = Buffer.from(`Taken by ${SECRET}`);
  const noted = Buffer.concat([photo.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, words.length + 2]), words, photo.subarray(2)]);
  telling.getPage(0).drawImage(await telling.embedJpg(noted), { x: 72, y: 400, width: 200, height: 150 });
  const comment = { Type: 'Annot', Subtype: 'Text', Rect: [300, 600, 320, 620], T: PDFString.of(SECRET), Contents: PDFString.of('Please check.') };
  telling.getPage(0).node.set(PDFName.of('Annots'), telling.context.obj([telling.context.register(telling.context.obj(comment))]));
  keep('telling.pdf', await telling.save());
  return out;
}

// ---------- Reading what a tool saved ----------

const bytesOf = (file) => new Uint8Array(readFileSync(file.path));
const load = (file) => PDFDocument.load(bytesOf(file), { ignoreEncryption: true });
async function textOf(file) {
  const doc = await getDocument({ data: bytesOf(file), verbosity: 0 }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) text += `${(await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str ?? '').join(' ')}\n`;
  await doc.loadingTask.destroy();
  return text;
}
/** Everything a PDF holds, its properties and pictures included, as one text to look through: text written in code (hex) is decoded. */
async function allOf(file) {
  const { context } = await load(file);
  return context.enumerateIndirectObjects().map(([, o]) => (o instanceof PDFRawStream ? `${o.dict} ${o.getContentsString()}` : String(o))).join('\n')
    .replace(/<([\dA-F]+)>/gi, (_, hex) => PDFHexString.of(hex).decodeText());
}
/** Fails, saying what is wrong with the saved file. */
function expect(ok, what) { if (!ok) throw new Error(`the saved file is wrong: ${what}`); }

// ---------- Steps the jobs share ----------

const finished = (p) => p.until('the tool to finish', () => {
  const s = document.getElementById('status');
  if (s.classList.contains('err')) throw new Error(`the tool said: ${s.textContent}`);
  return s.classList.contains('ok');
});
/** Waits for a document to be open: the one called `name`, where another may still be. */
const pagesShown = (p, name = '') => p.until('the pages to show', (called) => {
  const said = document.getElementById('dzMsg');
  if (said.classList.contains('err')) throw new Error(`the tool said: ${said.textContent}`);
  return document.getElementById('fileName').textContent.endsWith(called) && !document.getElementById('workspace').hidden && !document.getElementById('pageWrap').hidden;
}, name);
async function openInEditor(p, path) {
  await p.choose('#fileInput', [path]);
  await pagesShown(p, basename(path));
}
async function download(p) {
  await p.click('#downloadBtn');
  return p.saved();
}
/** Opens `sample`, presses the tool's own button, waits for the result and downloads the document. */
const changed = (sample, apply, before = async () => {}) => async (p, files) => {
  await openInEditor(p, files[sample]);
  await before(p, files);
  await p.click(apply);
  await finished(p);
  return download(p);
};
/** Opens `sample` and presses the button that saves a file of its own. */
const exported = (sample, button, before = async () => {}) => async (p, files) => {
  await openInEditor(p, files[sample]);
  await before(p, files);
  await p.click(button);
  return p.saved();
};
const pictures = (kind, magic) => (file) => {
  const inside = unzipSync(bytesOf(file));
  const names = Object.keys(inside);
  expect(names.length === 3 && names.every((n) => n.endsWith(kind)), `it holds ${names.join(', ')}`);
  expect(names.every((n) => magic.every((byte, i) => inside[n][i] === byte)), `its pictures are not ${kind}`);
};

/** By tool (src/i18n/languages.ts): `run` returns the saved file, `check` looks into it. */
export const JOBS = {
  merge: {
    async run(p, files) {
      await p.choose('#fileInput', [files['letter.pdf'], files['second.pdf']]);
      await p.click('#mergeBtn');
      return p.saved();
    },
    async check(file) { expect((await load(file)).getPageCount() === 4, 'it should have 4 pages'); },
  },
  split: {
    async run(p, files) {
      await p.choose('#fileInput', [files['letter.pdf']]);
      await p.until('the page previews', () => document.querySelectorAll('#splitGrid canvas').length === 3);
      await p.click('#runBtn');
      return p.saved();
    },
    check(file) { expect(Object.keys(unzipSync(bytesOf(file))).length === 3, 'it should hold 3 files'); },
  },
  rotate: { run: changedByClick('#rotRBtn'), async check(file) { expect((await load(file)).getPage(0).getRotation().angle === 90, 'its first page should be turned'); } },
  delete: { run: changedByClick('#delBtn'), async check(file) { expect((await load(file)).getPageCount() === 2, 'it should have 2 pages'); } },
  extract: {
    async run(p, files) {
      await openInEditor(p, files['letter.pdf']);
      await p.run(() => { document.querySelectorAll('#rail > *')[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); });
      await p.click('#extractBtn');
      return p.saved();
    },
    async check(file) { expect((await textOf(file)).includes('page 2'), 'page 2 should be in it'); },
  },
  images: {
    async run(p, files) {
      await p.choose('#fileInput', [files['photo.jpg'], files['drawing.png']]);
      await p.click('#runBtn');
      return p.saved();
    },
    async check(file) { expect((await load(file)).getPageCount() === 2, 'it should have 2 pages'); },
  },
  topng: { run: exported('letter.pdf', '#imgApply'), check: pictures('.jpg', [0xff, 0xd8]) },
  pdftopng: { run: exported('letter.pdf', '#imgApply'), check: pictures('.png', [0x89, 0x50]) },
  edit: {
    async run(p, files) {
      await openInEditor(p, files['letter.pdf']);
      await p.choose('#addInput', [files['drawing.png']]);
      await p.until('the added page', () => document.querySelectorAll('#rail > *').length === 4);
      return download(p);
    },
    async check(file) { expect((await load(file)).getPageCount() === 4, 'it should have 4 pages'); },
  },
  watermark: { run: changed('letter.pdf', '#wmApply', (p) => p.type('#wmText', 'COPY 7')), async check(file) { expect((await textOf(file)).includes('COPY 7'), 'the watermark is missing'); } },
  pagenumbers: {
    run: changed('letter.pdf', '#numApply', (p) => p.type('#numFormat', 'withTotal')),
    async check(file) { expect(/3\s*\/\s*3/.test(await textOf(file)), 'the page numbers are missing'); },
  },
  // Letters Helvetica lacks, so the page asks for a font of its own.
  headerfooter: { run: changed('letter.pdf', '#hfApply', (p) => p.type('#hfHead', 'Отчёт')), async check(file) { expect((await textOf(file)).includes('Отчёт'), 'the header is missing'); } },
  bates: { run: changed('letter.pdf', '#hfApply', (p) => p.type('#batesPrefix', 'ABC')), async check(file) { expect((await textOf(file)).includes('ABC000003'), 'the Bates numbers are missing'); } },
  sign: {
    // A typed signature, and then a photo of one.
    run: changed('letter.pdf', '#sigCenter', async (p, files) => {
      await p.click('[data-sigmode="type"]');
      await p.type('#sigText', 'Ana Silva');
      await p.click('#sigCenter');
      await finished(p);
      await p.click('[data-sigmode="upload"]');
      const clear = () => p.run(() => { document.getElementById('status').click(); }); // so the next message is about the next step
      await clear();
      await p.choose('#sigUploadInput', [files['signature.jpg']]);
      await finished(p); // the photo is ready a moment after its box shows
      await p.until('the signature without its paper', () => !document.getElementById('sigCutWrap').hidden);
      await clear();
    }),
    async check(file) {
      const placed = (await load(file)).getPage(0).node.Resources()?.lookup(PDFName.of('XObject')); // pictures of them
      expect(placed?.keys().length === 2, 'it should hold two signatures');
      expect(placed.keys().every((name) => placed.lookup(name).dict.has(PDFName.of('SMask'))), 'a signature is not see-through');
    },
  },
  fillform: {
    run: changed('form.pdf', '#formApply', async (p) => {
      await p.until('the form field', () => document.querySelector('#formLayer input'));
      await p.type('#formLayer input', 'Ana Silva');
    }),
    async check(file) { expect((await load(file)).getForm().getTextField('full_name').getText() === 'Ana Silva', 'the form is not filled in'); },
  },
  crop: { run: changed('letter.pdf', '#cropApply', (p) => p.type('#cropTop', '1')), async check(file) { expect((await load(file)).getPage(0).getCropBox().height < 790, 'its page should be shorter'); } }, // 1 inch or 1 mm, as the visitor's region has it
  redact: {
    run: changed('letter.pdf', '#redApply', async (p) => {
      await p.type('#redFind', '4711');
      await p.click('#redFindBtn');
      await finished(p);
      await p.run(() => { document.getElementById('status').click(); }); // clears the message, so the next one is the result's
    }),
    async check(file) {
      const text = await textOf(file);
      expect(!text.includes('4711'), 'the redacted number can still be read');
      expect(/Agreement/.test(text), 'the rest of the page can no longer be searched');
    },
  },
  metadata: {
    run: exported('telling.pdf', '#hdApply', (p) => p.until('the list of hidden data', () => document.querySelectorAll('#hdKinds input').length === 2)),
    async check(file, files) {
      expect((await allOf({ path: files['telling.pdf'] })).split(SECRET).length === 4, 'the sample should say the name three times');
      const inside = await allOf(file);
      expect(!inside.includes(SECRET), 'it still says who made it');
      expect(inside.includes('Please check.') && /Agreement/.test(await textOf(file)), 'the comment or the page is missing');
    },
  },
  protect: {
    run: exported('letter.pdf', '#pwApply', async (p) => { for (const field of ['#pwNew', '#pwNew2']) await p.type(field, PASSWORD); }),
    async check(file) { expect((await load(file)).isEncrypted, 'it is not protected'); },
  },
  unlock: {
    async run(p, files) {
      await p.choose('#fileInput', [files['locked.pdf']]);
      await p.until('the password prompt', () => document.querySelector('.pw-dialog')?.open);
      await p.type('#pwInput', PASSWORD);
      await p.click('.pw-dialog [data-act="open"]');
      await pagesShown(p);
      return download(p);
    },
    async check(file) {
      expect(!(await load(file)).isEncrypted, 'it is still protected');
      expect((await textOf(file)).includes('Behind a password'), 'its text is missing');
    },
  },
  totext: { run: exported('letter.pdf', '#txtApply'), check(file) { expect(readFileSync(file.path, 'utf8').includes('The price is 4711 dollars.'), 'its text is missing'); } },
  compress: {
    // At a level, and then a scan in black and white for a form that takes 40 KB.
    async run(p, files) {
      const smaller = await exported('heavy.pdf', '#czApply')(p, files);
      const fits = await exported('scan.pdf', '#czApply', async () => {
        await p.click('[name="czLevel"][value="fit"]');
        await p.run(() => { const limit = document.getElementById('czLimit'); limit.value = 'other'; limit.dispatchEvent(new Event('change', { bubbles: true })); });
        await p.type('#czSize', '40');
        await p.click('#czBw');
      })(p, files);
      return { smaller, fits };
    },
    async check({ smaller, fits }, files) {
      expect(bytesOf(smaller).length < readFileSync(files['heavy.pdf']).length / 2, 'it is not much smaller');
      expect(readFileSync(files['scan.pdf']).length > 40_000 && bytesOf(fits).length <= 40_000, 'it is over the limit');
      expect((await allOf(fits)).includes('/CCITTFaxDecode'), 'the scan is not black and white');
    },
  },
  ocr: { run: exported('scan.pdf', '#ocrApply'), async check(file) { expect(/Invoice/.test(await textOf(file)), 'the words of the scan are missing'); } },
  compare: {
    async run(p, files) {
      await p.choose('#inputA', [files['letter.pdf']]);
      await p.choose('#inputB', [files['changed.pdf']]);
      await p.until('the differences', () => !document.getElementById('results').hidden);
      await p.click('#reportBtn');
      return p.saved();
    },
    check(file) { const text = readFileSync(file.path, 'utf8'); expect(text.includes('4711') && text.includes('5822'), 'the changed price is missing'); },
  },
};

/** Opens a letter, presses one button and downloads the document. */
function changedByClick(button) {
  return async (p, files) => {
    await openInEditor(p, files['letter.pdf']);
    await p.click(button);
    return download(p);
  };
}
