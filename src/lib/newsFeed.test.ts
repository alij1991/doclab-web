// The feed is made from the news page's own HTML, so a heading that is no date
// would break it: these hold the page and the feed together.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { feedDate, newsFeed } from './newsFeed';

const PAGE = `
<h1 id="whats-new">What's new</h1>
<p>Newest first.</p>
<h2 id="22-december-2026">22 December 2026</h2>
<ul><li><strong>Tom &#x26; Jerry's tool.</strong> See <a href="/verify/">how</a>, or <a href="https://example.org/x">elsewhere</a>.</li>
<li><strong>Version 0.2</strong> of the app
is out. Get it.</li></ul>
<h2 id="june-2026">June 2026</h2>
<ul><li>The first version.</li></ul>
`;

describe('the news feed', () => {
  it('dates each entry, and counts a month on its own as its last day', () => {
    expect(feedDate('22 December 2026')).toBe('2026-12-22T00:00:00Z');
    expect(feedDate('1 March 2027')).toBe('2027-03-01T00:00:00Z');
    expect(feedDate('June 2026')).toBe('2026-06-30T00:00:00Z');
    expect(() => feedDate('Coming soon')).toThrow(/not a date/);
  });

  it('has one entry for each item, newest first, named by its first sentence', () => {
    const feed = newsFeed(PAGE);
    expect([...feed.matchAll(/<title type="html">([^<]+)<\/title>/g)].map((m) => m[1])).toEqual(["Tom &amp;#x26; Jerry's tool.", 'Version 0.2 of the app is out.', 'The first version.']);
    expect([...feed.matchAll(/<updated>([^<]+)<\/updated>/g)].map((m) => m[1])).toEqual(['2026-12-22T00:00:00Z', '2026-12-22T00:00:00Z', '2026-12-22T00:00:00Z', '2026-06-30T00:00:00Z']);
    expect(feed).toContain('<id>https://doc-lab.net/changelog/#22-december-2026/version-0-2-of-the-app-is-out</id>');
    expect(feed).not.toContain('Newest first');
  });

  it('keeps the entries a reader has seen as they were when news is added to the same day', () => {
    const entries = (html: string) => newsFeed(html).match(/<entry>[\s\S]*?<\/entry>/g)!;
    const later = entries(PAGE.replace('<ul><li><strong>Tom', '<ul><li>Added later.</li>\n<li><strong>Tom'));
    expect(later).toHaveLength(entries(PAGE).length + 1);
    expect(later.slice(1)).toEqual(entries(PAGE));
    expect(() => newsFeed(PAGE.replace('<li>The first version.</li>', '<li>The first version.</li><li>The first version.</li>'))).toThrow(/same sentence/);
  });

  it('gives links their whole address, and escapes the text once more for the feed', () => {
    const feed = newsFeed(PAGE);
    expect(feed).toContain('&lt;a href=&quot;https://doc-lab.net/verify/&quot;&gt;how&lt;/a&gt;');
    expect(feed).toContain('&lt;a href=&quot;https://example.org/x&quot;&gt;');
    expect(feed).toContain('Tom &amp;#x26; Jerry');
  });

  it('can date every heading of the page, in order', () => {
    const page = readFileSync(join(import.meta.dirname, '../pages/changelog.md'), 'utf8');
    const dates = [...page.matchAll(/^## (.+?)\r?$/gm)].map((m) => feedDate(m[1]!));
    expect(dates.length).toBeGreaterThan(5);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});
