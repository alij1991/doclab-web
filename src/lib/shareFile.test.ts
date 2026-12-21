import { describe, expect, it } from 'vitest';
import { canShareFile, isAppleMobile, shareLabel } from './shareFile';

const pdf = new File([new Uint8Array([37, 80, 68, 70])], 'a.pdf', { type: 'application/pdf' });
const zip = new File([new Uint8Array([80, 75])], 'pages.zip', { type: 'application/zip' });

function nav(over: Partial<{ userAgent: string; maxTouchPoints: number; canShare: (d?: ShareData) => boolean; share: () => Promise<void> }> = {}) {
  return {
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
    maxTouchPoints: 5,
    // Like Chrome: PDFs, images and text, but not zips.
    canShare: (d?: ShareData) => !!d?.files?.every((f) => f.type !== 'application/zip'),
    share: async () => {},
    ...over,
  };
}

describe('sharing a saved file', () => {
  it('is offered on a touch screen that can share the file', () => {
    expect(canShareFile(pdf, nav(), true)).toBe(true);
  });

  it('is not offered on a computer, which saves to its downloads folder', () => {
    expect(canShareFile(pdf, nav(), false)).toBe(false);
  });

  it('is not offered for a file the browser will not share, such as a zip', () => {
    expect(canShareFile(zip, nav(), true)).toBe(false);
  });

  it('is not offered where the browser has no share sheet, or its check fails', () => {
    expect(canShareFile(pdf, nav({ canShare: undefined }), true)).toBe(false);
    expect(canShareFile(pdf, nav({ share: undefined }), true)).toBe(false);
    expect(canShareFile(pdf, nav({ canShare: () => { throw new TypeError('bad'); } }), true)).toBe(false);
  });

  it('says Save to Files on iPhone and iPad, where sharing is how a file is saved there', () => {
    const iphone = nav({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1' });
    // iPadOS asks for desktop sites, so it says it is a Mac, but a Mac has no touch screen.
    const ipad = nav({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15', maxTouchPoints: 5 });
    const mac = nav({ userAgent: ipad.userAgent, maxTouchPoints: 0 });
    expect(isAppleMobile(iphone)).toBe(true);
    expect(isAppleMobile(ipad)).toBe(true);
    expect(isAppleMobile(mac)).toBe(false);
    expect(shareLabel(iphone)).toBe('Save to Files or share');
    expect(shareLabel(nav())).toBe('Share');
  });
});
