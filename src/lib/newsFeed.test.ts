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
<ul><li><strong>Tom &#x26; Jerry's tool.</strong> See <a href="/verify/">how</a>, or <a href="https://example.org/x">elsewhere</a>.</li></ul>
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

  it('has one entry for each date, newest first, with the text of the page', () => {
    const feed = newsFeed(PAGE);
    expect([...feed.matchAll(/<title>([^<]+)<\/title>/g)].map((m) => m[1])).toEqual(["What's new in DocLab", "What's new in DocLab, 22 December 2026", "What's new in DocLab, June 2026"]);
    expect([...feed.matchAll(/<updated>([^<]+)<\/updated>/g)].map((m) => m[1])).toEqual(['2026-12-22T00:00:00Z', '2026-12-22T00:00:00Z', '2026-06-30T00:00:00Z']);
    expect(feed).toContain('<id>https://doc-lab.net/changelog/#22-december-2026</id>');
    expect(feed).not.toContain('Newest first');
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
