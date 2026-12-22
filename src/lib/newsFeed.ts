// The news page as an Atom feed: a feed reader can tell people when something
// changes, such as a new version of the desktop app, on a site that has no
// server to keep a list of e-mail addresses. Each item on the page is one entry,
// named by its date and first sentence: a reader shows only entries it has not
// seen, so news added later on the same day must be an entry of its own.

const SITE = 'https://doc-lab.net';
const PAGE = `${SITE}/changelog/`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "22 December 2026" as a feed writes it; a month on its own counts as its last day. */
export function feedDate(heading: string): string {
  const [, day, month, year] = heading.match(/^(?:(\d{1,2}) )?([A-Z][a-z]+) (\d{4})$/) ?? [];
  const m = MONTHS.indexOf(month ?? '');
  if (m < 0) throw new Error(`The news page has a heading that is not a date: "${heading}"`);
  const date = day ? new Date(Date.UTC(Number(year), m, Number(day))) : new Date(Date.UTC(Number(year), m + 1, 0));
  return date.toISOString().replace('.000', '');
}

/** An item's first sentence, without its links and bold type. Still HTML: "&" stays "&#x26;". */
const firstSentence = (item: string) => {
  const text = item.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return text.match(/^.*?[.!?](?= |$)/)?.[0] ?? text;
};
const slug = (text: string) => text.toLowerCase().replace(/&[^;]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The feed of the news page, from the HTML its Markdown became. */
export function newsFeed(html: string): string {
  const items = [...html.matchAll(/<h2 id="([^"]+)">([^<]+)<\/h2>([\s\S]*?)(?=<h2 |$)/g)].flatMap(([, day, heading, body]) => {
    const updated = feedDate(heading!);
    const found = [...body!.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]!.trim());
    if (!found.length) throw new Error(`The news page has nothing under "${heading}".`);
    return found.map((item) => ({
      url: `${PAGE}#${day}`,
      id: `${PAGE}#${day}/${slug(firstSentence(item))}`,
      title: firstSentence(item),
      updated,
      // A feed reader shows this away from the site, so links need the whole address.
      body: `<p>${item.replace(/(href|src)="\//g, `$1="${SITE}/`)}</p>`,
    }));
  });
  if (!items.length) throw new Error('No dates were found on the news page.');
  const twice = items.find((a, i) => items.findIndex((b) => b.id === a.id) !== i);
  if (twice) throw new Error(`Two items of one day on the news page start with the same sentence: "${twice.title}"`);
  const entries = items.map((s) => `  <entry>
    <title type="html">${escapeXml(s.title)}</title>
    <id>${s.id}</id>
    <link rel="alternate" type="text/html" href="${s.url}"/>
    <updated>${s.updated}</updated>
    <content type="html">${escapeXml(s.body)}</content>
  </entry>`);
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">
  <title>What's new in DocLab</title>
  <subtitle>Changes to the free PDF tools on doc-lab.net, and new versions of the desktop app.</subtitle>
  <id>${PAGE}</id>
  <link rel="alternate" type="text/html" href="${PAGE}"/>
  <link rel="self" type="application/atom+xml" href="${SITE}/feed.xml"/>
  <icon>${SITE}/icon-192.png</icon>
  <author><name>DocLab</name></author>
  <updated>${items[0]!.updated}</updated>
${entries.join('\n')}
</feed>
`;
}
