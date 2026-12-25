# DocLab Web

Free, **100% client-side** PDF tools — a full visual editor plus single-task
tools — running entirely **in your browser**. Nothing is ever uploaded.

### ▶ Live: **https://doc-lab.net**

A companion to the [DocLab desktop app](https://doc-lab.net/desktop/) for Windows, which needs far less memory for
very large files and can replace words. That page says which jobs suit the app and which suit the web tools.

## Tools

- **[Edit PDF](https://doc-lab.net/edit-pdf/)** — the all-in-one editor. The open document fills the window, with the page list and
  the tools beside it:
  - reorder (drag), rotate, **crop**, **redact**, duplicate, delete, extract, with **undo and redo**
  - **Add pages** — merge another PDF or insert images, at the start, the end or after the open page
  - **Annotate** — draw, highlight, text, boxes, lines, saved as standard PDF comments that DocLab and other apps
    can edit again (or drawn into the page); typed text can be changed in place — and **Sign**: draw or type it, or take
    a photo of it on paper, which loses the paper (`src/lib/signInk.ts`); an opt-in "remember this signature on this
    device" keeps it only in the browser
  - **Fill form** — type into a form's fields on the page; optionally flatten
  - **Page numbers**, **header & footer** (with Bates numbering) and **watermark** (once or repeated, in four
    colours and four directions), previewed on the page first, on every page or only the pages you choose
  - Typed text, form answers, watermarks, headers and footers in **Latin, Greek, Cyrillic, Chinese, Japanese and
    Korean**: plain Latin text in Helvetica, the rest in the bundled Noto fonts, embedded with only the characters
    used (`src/lib/scriptFonts.ts`). Arabic, Hebrew, South and South-East Asian scripts and emoji are refused with
    a message for now
  - **Save as** images (PNG/JPG at 96 to 300 dpi, zipped), plain text, a **searchable** copy (OCR, 11 languages),
    a **password-protected** copy (AES-256), or a **compressed** copy: pictures reduced to the detail the page shows, or
    as far as a limit such as 200 KB asks, with scanned pages in black and white if wanted (`src/lib/pdfCompress.ts`,
    `src/lib/faxG4.ts`)
  - **Hidden data** — lists what the file says beside its pages (author, programs, dates, the place and camera in photos,
    names on comments, folders from a computer, attached files, scripts, earlier versions) and saves a copy without it,
    or with a title and author of your own (`src/lib/pdfHidden.ts`)
  - Opens **password-protected** PDFs when you type the password (checked locally, never sent)
- Focused task pages: **Merge**, **Split**, **Rotate**, **Delete pages**, **Extract pages**,
  **Sign**, **Fill form**, **Unlock**, **Protect**, **Header & footer**, **Bates numbering**,
  **Page numbers**, **Watermark**, **Compress**, **Crop**, **OCR**, **Redact**, **Remove metadata**, **Images → PDF**,
  **PDF → JPG / PNG / text**.
- **[Merge PDF](https://doc-lab.net/merge-pdf/)** shows each file's first page, reorders by dragging or with arrows, and
  takes every page or only the pages you type; **[Split PDF](https://doc-lab.net/split-pdf/)** shows every page
  labelled with the file it goes into.
- **[Images to PDF](https://doc-lab.net/jpg-to-pdf/)** — with **scan clean-up** for photos of paper: finds and straightens
  the page (true proportions from the perspective) and whitens it, in colour, grey or black and white; pages in each
  image's shape or on A4 or US Letter paper, with or without a margin.
- **[Compare PDF](https://doc-lab.net/compare-pdf/)** — every added, removed or replaced word between two
  versions, listed and marked on the pages side by side, with a downloadable list of changes.

- **In three languages.** The home page and every tool are in English, [Spanish](https://doc-lab.net/es/) and
  [Brazilian Portuguese](https://doc-lab.net/pt-br/), each page at an address of its own. The translations were made
  with AI, and every translated page says so. Corrections and new languages are welcome and need no programming: see
  [src/i18n/README.md](src/i18n/README.md).
- **Light and dark** themes that follow the device's setting, with contrast checked by a test, and support for
  Windows contrast themes. On phones the editor's tools stay in reach of a thumb, **Select pages** ticks pages
  one by one, two fingers zoom the page, a swipe turns it, and a **Share** button after each download opens the share
  sheet (Save to Files on iPhone).

- **Works offline, tested.** The first visit saves every English page and every file the tools need (about 6 MB); a
  translation's pages, OCR's reader and the Noto fonts are saved on first use. Every build runs the saved copy with
  the network off and fails if anything a tool needs is missing (`scripts/offline-check.mjs`).
- **Checked for leaks in a real browser.** For every change, Chrome uses all 24 tools on real files while every
  request is recorded. The test fails unless each one is a plain GET for one of the site's own files, and unless
  nothing stays in the browser afterwards; then the server is switched off and every tool does its job again
  (`scripts/network-check.mjs`). Every day, the live site is compared with a fresh build of the commit in its footer
  (`scripts/compare-live.mjs`). Visitors find both, and simpler checks, on
  **[doc-lab.net/verify](https://doc-lab.net/verify/)**.
- **Yours to host.** `docker run -d -p 7330:8080 ghcr.io/alij1991/doclab-web` starts a copy at http://localhost:7330.
  The site is only files, so any other web server can hand it out too:
  **[doc-lab.net/self-host](https://doc-lab.net/self-host/)** has the steps, and what the licence allows. For every
  change, the image, nginx and Caddy run with the archive people download (`self-host`, `scripts/pack.mjs`), and Chrome
  uses all 24 tools at an address without HTTPS, as many home networks have (`scripts/self-host-check.mjs`).
- **Honest limits.** Before reading a file, each tool estimates the memory it needs and warns when it is large for
  the device, refusing only where the browser reports a small device exactly. The tested sizes, the device table, the
  fixed limits and what DocLab doesn't do are on **[doc-lab.net/limits](https://doc-lab.net/limits/)**.
- **Save where you choose.** On a computer, Chrome and Edge open the system's Save dialog, and each tool starts in
  the folder it used last; a zip of page images is written into the chosen file page by page. Other browsers
  download the file as before (`src/lib/saveFile.ts`).

## Why this exists
- **Private by design** — every PDF is processed on your device; there is no server and no upload.
- **Cross-platform** — works in any modern browser and installs as an app from there (the desktop app is for Windows).
- **A way to the desktop app** — where a web tool stops and the app goes on, the tool says so, on Windows only
  (`src/lib/appHint.ts`): a file large for the device, two versions with the same words, words already in a PDF. The
  app's numbers are in one place, `src/lib/desktopApp.ts`.

## Stack
- **Astro 7** (static output) — one route per tool.
- **@cantoo/pdf-lib** (MIT) — page operations + stamps, run in a **Web Worker** via Comlink.
- **pdf.js** (Apache-2.0) — page rendering (thumbnail rail + large view), assets served same-origin.
- **fflate** (MIT) — zipping for split / image export, and Flate streams in Compress.
- **diff** (BSD-3-Clause) — word matching for Compare, run in the Web Worker.
- **tesseract.js** (Apache-2.0) with Tesseract's trained models (Apache-2.0) — OCR for OCR PDF and Redact,
  served from this site (`public/ocr`, copied at build) and loaded only when text is read.
- **Cloudflare Workers** static assets — hosting with a strict CSP via `public/_headers`.

The editor's core is `src/components/EditorTool.astro`; each of its tool panels, and the calculations they
share, is a module in `src/lib/editor` with its own tests. `context.ts` there lists everything a panel may use
from the editor.

Everything the site and its tools say is data in `src/i18n`, one folder per language. The scripts carry the English;
a translated page carries its own words, so a language adds nothing to what other visitors download. A test follows
every script's imports and fails if a page lacks a word its script asks for.

Full implementation plan lives in the app repo at `docs/web-tools-plan.md`.

## Develop

    npm install
    npm run dev       # http://localhost:4321
    npm run build     # static output -> dist/  (also copies pdf.js fonts/cmaps and the OCR engine, writes the
                      # service worker and runs the offline check against the build)
    npm run preview   # serve the production build
    npm run check     # astro type-check (kept at 0 errors)
    npm run network-check  # uses every tool of the built site in an installed Chrome, Chromium or Edge, and fails if
                           # anything is sent anywhere (add names, e.g. `-- dist merge sign`, to check only those)
    npm run compare-live   # compares the built site with doc-lab.net, file by file (or with a copy of it: add its
                           # address, e.g. `-- http://localhost:7330`)
    npm run pack      # packs the built site for a server of your own -> release/doclab-web
                      # (then, for the container image: docker build -t doclab-web release/doclab-web)
    npm run self-host-check  # needs Docker: runs that image, nginx and Caddy with the packed site, compares every file,
                             # and uses every tool at an address without HTTPS
    npm run translated es  # records that a translation was checked after its English changed (src/i18n/README.md)
    npm run licenses  # fails on any shipped dependency outside the permissive allow-list (reads npm's own tree),
                      # and on any file in public/fonts not listed in src/lib/fontSources.json with its SHA-256

Everything runs in the browser — there is no backend.

## License
MIT — see [LICENSE](LICENSE). The DocLab desktop app is a separate, proprietary product.

The Noto fonts in `public/fonts` are under the SIL Open Font License 1.1 (their texts are beside them and on
[doc-lab.net/licenses](https://doc-lab.net/licenses/)). That licence is allowed here for font files only, never for code.
