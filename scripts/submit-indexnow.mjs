// Submits every URL in the LIVE sitemap to IndexNow (api.indexnow.org), which
// fans out to all participating engines — Bing (also powers DuckDuckGo, Yahoo,
// Ecosia), Naver, Seznam, Yandex, and others. Google does NOT consume IndexNow;
// Google discovery comes from Search Console + the sitemap (see docs/SEO_RUNBOOK.md).
//
// The key file (public/9f4eaeecb6eeccc62b9ba01ece1212f0.txt) is already deployed,
// which is how the endpoint verifies we own the host. Submitting the same URLs
// repeatedly is allowed; run this after every deploy that adds or changes pages:
//
//     npm run indexnow
//
// Reads the LIVE sitemap (not dist/) so we only ever submit URLs that are
// actually being served.
const HOST = 'doc-lab.net';
const KEY = '9f4eaeecb6eeccc62b9ba01ece1212f0';
const SITEMAP = `https://${HOST}/sitemap-0.xml`;

const res = await fetch(SITEMAP);
if (!res.ok) {
  console.error(`[indexnow] failed to fetch ${SITEMAP}: HTTP ${res.status}`);
  process.exit(1);
}
const xml = await res.text();
const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (urls.length === 0) {
  console.error('[indexnow] sitemap parsed to 0 URLs — aborting.');
  process.exit(1);
}
console.log(`[indexnow] submitting ${urls.length} URLs from the live sitemap…`);

const submit = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({
    host: HOST,
    key: KEY,
    keyLocation: `https://${HOST}/${KEY}.txt`,
    urlList: urls,
  }),
});

// 200 = OK, 202 = accepted (key validation pending) — both are success.
if (submit.status === 200 || submit.status === 202) {
  console.log(`[indexnow] HTTP ${submit.status} — accepted. Engines will crawl on their own schedule.`);
} else {
  const body = await submit.text().catch(() => '');
  console.error(`[indexnow] HTTP ${submit.status} — ${body || 'submission rejected'}`);
  process.exit(1);
}
