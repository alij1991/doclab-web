// What each browser says about itself, and what DocLab makes of it. The
// strings are the ones the browsers send, with their versions shortened.
import { describe, expect, it } from 'vitest';
import { installWay, isAppleMobile, onMac, onWindows, type InstallWay } from './device';

const WEBKIT = 'AppleWebKit/537.36 (KHTML, like Gecko)';
const APPLE = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const BROWSERS: [name: string, userAgent: string, touchPoints: number, windows: boolean, way: InstallWay][] = [
  ['Chrome on Windows', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/147.0.0.0 Safari/537.36`, 0, true, 'addressBar'],
  ['Edge on Windows with a touch screen', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/147.0.0.0 Safari/537.36 Edg/147.0.0.0`, 10, true, 'addressBar'],
  ['Firefox on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0', 0, true, 'none'],
  ['Safari on a Mac', `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${APPLE} Version/26.1 Safari/605.1.15`, 0, false, 'dock'],
  ['Chrome on a Mac', `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${WEBKIT} Chrome/147.0.0.0 Safari/537.36`, 0, false, 'addressBar'],
  ['Edge on a Mac', `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${WEBKIT} Chrome/147.0.0.0 Safari/537.36 Edg/147.0.0.0`, 0, false, 'addressBar'],
  ['Firefox on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0', 0, false, 'none'],
  ['Safari on iPhone', `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ${APPLE} Version/26.1 Mobile/15E148 Safari/604.1`, 5, false, 'share'],
  ['Chrome on iPhone', `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ${APPLE} CriOS/147.0.0.0 Mobile/15E148 Safari/604.1`, 5, false, 'share'],
  // iPadOS asks for desktop sites, so it says it is a Mac, but a Mac has no touch screen.
  ['Safari on iPad', `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${APPLE} Version/26.1 Safari/605.1.15`, 5, false, 'share'],
  ['Chrome on Android', `Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT} Chrome/147.0.0.0 Mobile Safari/537.36`, 5, false, 'phoneMenu'],
  ['Firefox on Android', 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0', 5, false, 'phoneMenu'],
  ['Samsung Internet', `Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`, 5, false, 'phoneMenu'],
  ['Chrome on Linux', `Mozilla/5.0 (X11; Linux x86_64) ${WEBKIT} Chrome/147.0.0.0 Safari/537.36`, 0, false, 'addressBar'],
  ['Firefox on Linux', 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0', 0, false, 'none'],
  ['Chrome on a Chromebook', `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${WEBKIT} Chrome/147.0.0.0 Safari/537.36`, 10, false, 'addressBar'],
];

describe('the device', () => {
  it.each(BROWSERS)('knows %s', (_, userAgent, maxTouchPoints, windows, way) => {
    const nav = { userAgent, maxTouchPoints };
    expect(onWindows(nav)).toBe(windows);
    expect(installWay(nav)).toBe(way);
  });

  it('tells an iPad from a Mac by its touch screen', () => {
    const userAgent = BROWSERS.find(([name]) => name === 'Safari on a Mac')![1];
    expect([onMac({ userAgent, maxTouchPoints: 0 }), isAppleMobile({ userAgent, maxTouchPoints: 0 })]).toEqual([true, false]);
    expect([onMac({ userAgent, maxTouchPoints: 5 }), isAppleMobile({ userAgent, maxTouchPoints: 5 })]).toEqual([false, true]);
  });

  it('believes the browser when it names the system itself', () => {
    expect(onWindows({ userAgent: '', maxTouchPoints: 0, userAgentData: { platform: 'Windows' } })).toBe(true);
    expect(onWindows({ userAgent: '', maxTouchPoints: 0, userAgentData: { platform: 'macOS' } })).toBe(false);
  });
});
