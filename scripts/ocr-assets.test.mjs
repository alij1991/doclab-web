// The OCR engine is served from this site: every language the tool offers must
// have its model installed and copied, and the service worker must keep the
// OCR files across deploys that leave them unchanged.
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CORE_FILES, ocrLanguageCodes } from './copy-ocr-assets.mjs';
import { buildServiceWorker, folderVersion, precacheUrlFor } from './build-sw.mjs';
import { OCR_LANGUAGES } from '../src/lib/ocrLanguages.ts';

const NM = join(process.cwd(), 'node_modules');

describe('OCR files', () => {
  it('offers exactly the languages installed as @tesseract.js-data packages', () => {
    expect([...OCR_LANGUAGES.map((l) => l.code)].sort()).toEqual(ocrLanguageCodes());
  });

  it('finds every file it copies', () => {
    expect(existsSync(join(NM, 'tesseract.js', 'dist', 'worker.min.js'))).toBe(true);
    for (const f of CORE_FILES) expect(existsSync(join(NM, 'tesseract.js-core', f)), f).toBe(true);
    for (const code of ocrLanguageCodes()) {
      expect(existsSync(join(NM, '@tesseract.js-data', code, '4.0.0_best_int', `${code}.traineddata.gz`)), code).toBe(true);
    }
  });

  it('answers at the names the files had before, for pages from an earlier version', () => {
    const lines = readFileSync('public/_redirects', 'utf8').split(/\r?\n/);
    for (const code of ['ara', 'chi_sim', 'deu', 'eng', 'fra', 'hin', 'ita', 'jpn', 'por', 'rus', 'spa']) {
      expect(lines).toContain(`/ocr/lang/${code}.traineddata.gz  /ocr/lang/${code}.traineddata  301`);
    }
  });

  it('reads language codes from the dependencies only', () => {
    const pkg = { dependencies: { '@tesseract.js-data/fra': '1', '@tesseract.js-data/eng': '1', 'tesseract.js': '7' }, devDependencies: { '@tesseract.js-data/deu': '1' } };
    expect(ocrLanguageCodes(pkg)).toEqual(['eng', 'fra']);
  });
});

describe('service worker and OCR', () => {
  it('never precaches the OCR files', () => {
    expect(precacheUrlFor('ocr/worker.min.js')).toBeNull();
    expect(precacheUrlFor('ocr/lang/eng.traineddata')).toBeNull();
  });

  it('names the OCR cache after the files, so it survives deploys that leave them alone', () => {
    const dist = mkdtempSync(join(tmpdir(), 'doclab-sw-'));
    try {
      writeFileSync(join(dist, 'index.html'), '<!doctype html>');
      expect(folderVersion(dist, 'ocr')).toBe('none');
      mkdirSync(join(dist, 'ocr', 'lang'), { recursive: true });
      writeFileSync(join(dist, 'ocr', 'worker.min.js'), 'worker');
      writeFileSync(join(dist, 'ocr', 'lang', 'eng.traineddata'), 'model');
      const first = folderVersion(dist, 'ocr');
      writeFileSync(join(dist, 'index.html'), '<!doctype html><p>a new deploy');
      expect(folderVersion(dist, 'ocr')).toBe(first);
      writeFileSync(join(dist, 'ocr', 'lang', 'eng.traineddata'), 'a newer model');
      expect(folderVersion(dist, 'ocr')).not.toBe(first);

      const { ocr } = buildServiceWorker(dist);
      const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
      expect(sw).toContain(`const OCR = 'doclab-ocr-${ocr}'`);
      expect(sw).toContain("url.pathname.startsWith('/ocr/')) event.respondWith(onDemand(req, OCR))");
      expect(sw).toContain('k !== OCR'); // not deleted when a new version activates
      // A visitor who clicks Reload on the update notice can switch to the new version at once.
      expect(sw).toContain("if (type === 'skipWaiting') self.skipWaiting()");
      const onInstall = sw.match(/addEventListener\('install'[^]*?\}\);/)?.[0] ?? '';
      expect(onInstall).toContain('cache.addAll');
      expect(onInstall).not.toContain('skipWaiting'); // never by surprise when it installs
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe('service worker and fonts', () => {
  it('saves each font the first time text needs it, in a cache named after the fonts', () => {
    expect(precacheUrlFor('fonts/NotoSansSC-Regular.otf')).toBeNull();
    const dist = mkdtempSync(join(tmpdir(), 'doclab-sw-'));
    try {
      writeFileSync(join(dist, 'index.html'), '<!doctype html>');
      mkdirSync(join(dist, 'fonts'));
      writeFileSync(join(dist, 'fonts', 'NotoSans-Regular.ttf'), 'font');
      const { fonts, ocr } = buildServiceWorker(dist);
      expect(ocr).toBe('none');
      expect(fonts).toBe(folderVersion(dist, 'fonts'));
      const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
      expect(sw).toContain(`const FONTS = 'doclab-fonts-${fonts}'`);
      expect(sw).toContain("url.pathname.startsWith('/fonts/')) event.respondWith(onDemand(req, FONTS))");
      expect(sw).toContain('k !== FONTS');
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
