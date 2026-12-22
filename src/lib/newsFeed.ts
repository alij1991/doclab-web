// The news page as an Atom feed: a feed reader can tell people when something
// changes, such as a new version of the desktop app, on a site that has no
// server to keep a list of e-mail addresses. Each date on the page is one
// entry, with the page's own text.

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

/** The feed of the news page, from the HTML its Markdown became. */
export function newsFeed(html: string): string {
  const sections = [...html.matchAll(/<h2 id="([^"]+)">([^<]+)<\/h2>([\s\S]*?)(?=<h2 |$)/g)].map(([, id, heading, body]) => ({
    url: `${PAGE}#${id}`,
    title: `What's new in DocLab, ${heading}`,
    updated: feedDate(heading!),
    // A feed reader shows this away from the site, so links need the whole address.
    body: body!.trim().replace(/(href|src)="\//g, `$1="${SITE}/`),
  }));
  if (!sections.length) throw new Error('No dates were found on the news page.');
  const entries = sections.map((s) => `  <entry>
    <title>${escapeXml(s.title)}</title>
    <id>${s.url}</id>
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
  <updated>${sections[0]!.updated}</updated>
${entries.join('\n')}
</feed>
`;
}
