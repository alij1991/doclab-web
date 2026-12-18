// Per-tool landing-page content (SEO). Authored unique copy per task so the
// pages are not near-duplicates. Rendered by ToolLanding.astro, which also
// derives the JSON-LD (WebApplication + BreadcrumbList + FAQPage) from this.
export interface Step { name: string; text: string }
export interface Faq { q: string; a: string }
export interface RelatedLink { href: string; label: string }
export interface ToolContent {
  name: string;
  slug: string;
  wide: boolean; // full-width editor shell vs. a normal centered tool
  title: string;
  description: string;
  h1: string;
  lead: string;
  steps: Step[];
  why: string[];
  privacy: string;
  faqs: Faq[];
  related: RelatedLink[];
}

const REL = {
  merge: { href: '/merge-pdf/', label: 'Merge several PDFs into one' },
  split: { href: '/split-pdf/', label: 'Split a PDF by page range' },
  rotate: { href: '/rotate-pdf/', label: 'Rotate PDF pages' },
  delete: { href: '/delete-pages/', label: 'Delete pages from a PDF' },
  extract: { href: '/extract-pages/', label: 'Extract pages to a new PDF' },
  images: { href: '/jpg-to-pdf/', label: 'Convert JPG / PNG images to PDF' },
  topng: { href: '/pdf-to-jpg/', label: 'Convert PDF pages to JPG / PNG' },
  pdftopng: { href: '/pdf-to-png/', label: 'Convert PDF pages to PNG' },
  watermark: { href: '/watermark-pdf/', label: 'Add a watermark to a PDF' },
  pagenumbers: { href: '/add-page-numbers/', label: 'Add page numbers to a PDF' },
  sign: { href: '/sign-pdf/', label: 'Sign a PDF' },
  edit: { href: '/edit-pdf/', label: 'Open the full PDF editor' },
  unlock: { href: '/unlock-pdf/', label: 'Remove a password from a PDF' },
  protect: { href: '/protect-pdf/', label: 'Protect a PDF with a password' },
  fillform: { href: '/fill-pdf-form/', label: 'Fill in a PDF form' },
  totext: { href: '/pdf-to-text/', label: 'Convert a PDF to text' },
  headerfooter: { href: '/add-header-footer/', label: 'Add a header or footer to a PDF' },
  bates: { href: '/bates-numbering/', label: 'Add Bates numbers to a PDF' },
  compress: { href: '/compress-pdf/', label: 'Compress a PDF to make it smaller' },
  crop: { href: '/crop-pdf/', label: 'Crop the pages of a PDF' },
  compare: { href: '/compare-pdf/', label: 'Compare two PDFs' },
  ocr: { href: '/ocr-pdf/', label: 'Make a scanned PDF searchable (OCR)' },
  redact: { href: '/redact-pdf/', label: 'Redact a PDF: black out text for good' },
} satisfies Record<string, RelatedLink>;

export const TOOLS: Record<string, ToolContent> = {
  merge: {
    name: 'Merge PDF',
    slug: '/merge-pdf/',
    wide: false,
    title: 'Merge PDF Free — No Upload, In Your Browser | DocLab',
    description:
      'Combine PDF files into one online, free and private. Reorder, then download — it all runs in your browser, nothing is uploaded. No account, no limits.',
    h1: 'Merge PDF',
    lead: `Merge PDF lets you combine several PDF files into one document, in whatever order you set, without uploading anything. Add your files, arrange them top to bottom, and download the joined PDF — the whole merge runs locally in your browser, so your documents never leave your device.`,
    steps: [
      { name: 'Add your PDFs', text: 'Drop two or more PDF files onto the page or use Choose PDF files; each one is read in your browser and shown with its page count.' },
      { name: 'Set the order', text: "Use the up and down arrows to arrange the files top to bottom — that's the exact order their pages appear in the final document — and remove any you don't want." },
      { name: 'Merge and download', text: 'Click Merge & download and the combined file saves to your device, ready to open or share.' },
    ],
    why: [
      '100% in-browser — files never uploaded',
      'Free with no account or sign-up',
      'No file count, size, or page limits',
      'Reorder files before merging, page counts shown',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
      'Open source and verifiable',
    ],
    privacy: `Merging happens entirely inside your own browser tab — there is no upload step and no server that ever receives your PDFs. When you add files, they're read into memory locally, combined by code running on your machine, and handed straight back as a download; nothing is stored or transmitted. A strict Content Security Policy adds a second layer by stopping the page from connecting to other websites, and because the work is local, the tool keeps running even after you go offline once the page has loaded. The whole site is open source, so anyone can read exactly how it handles your files. For confidential contracts, statements, or records, that means you can merge without uploading and without trusting a third party with your data.`,
    faqs: [
      { q: 'Are my files uploaded when I merge them?', a: 'No. The merge runs entirely in your browser using a local Web Worker, so your PDFs are never sent to a server or stored anywhere — they stay on your device the whole time.' },
      { q: 'Is it free, and do I need an account?', a: "Yes, it's completely free with no account, sign-up, email, or watermark. Just open the page, add your PDFs, and download the merged file." },
      { q: 'Is there a limit on how many files or pages I can merge?', a: "There are no built-in limits on file count, file size, or pages. Very large merges are bounded only by your device's available memory, since all the work happens locally." },
      { q: 'Does it work offline and on Mac or mobile?', a: 'Yes. It runs in any modern browser on Windows, Mac, Linux, ChromeOS, and phones or tablets, and once the page has loaded it continues to work without an internet connection.' },
      { q: "Why won't one of my PDFs merge?", a: "A file that needs a password asks for it when you add it; type it, and the file merges like the others, without its password. If you cancel, the file stays in the list as locked, with an Unlock button. Damaged files can't be read: they're flagged with the reason and left out, and saving a fresh copy from a PDF reader that can open the file usually fixes them." },
      { q: 'Does the merged file keep bookmarks and form fields?', a: "No. Every page comes through as it is, along with the first file's title and author, but bookmarks, fillable form fields, attachments and custom page numbering are not kept. Before you merge, the tool names any of these it finds in your files." },
    ],
    related: [REL.split, REL.rotate, REL.delete, REL.edit],
  },

  split: {
    name: 'Split PDF',
    slug: '/split-pdf/',
    wide: false,
    title: 'Split PDF Free — No Upload, In Your Browser | DocLab',
    description:
      'Split a PDF online for free — by page, custom ranges (1-3, 4-8), or fixed chunks. Runs in your browser; nothing is uploaded. No account, no page limits.',
    h1: 'Split PDF',
    lead: `Split a PDF in your browser for free — no upload, no account, no page limits. Carve one document into separate files three ways: each page on its own, by custom page ranges like 1-3, 4-8, 9-, or in fixed chunks of every N pages. One range gives you a single PDF; several come back as a tidy zip.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag a PDF onto the page or click Choose a PDF; it loads instantly and shows the page count without going anywhere.' },
      { name: 'Pick how to split', text: 'Choose each page to its own file, type custom ranges (comma-separated groups such as 1-3, 4-8, 9-), or set a pages-per-file number for even chunks.' },
      { name: 'Split and download', text: 'Hit Split and download — one group saves as a single PDF, several save as a zip of numbered parts, generated right in your browser.' },
    ],
    why: [
      'Three split modes: per page, custom ranges, or every N pages',
      'Open-ended ranges like 8- grab everything to the last page',
      'One range downloads as a single PDF, many as a numbered zip',
      'Files never leave your device — nothing is uploaded',
      'Completely free with no sign-up and no page or file limits',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile browsers',
    ],
    privacy: `Your PDF is split entirely on your own machine. When you drop a file in, it is read into memory and processed by a Web Worker running in your browser — there is no server step and no upload, so the document never travels across the network. Because the work is local, the size of your file is bound only by your device's memory, not an upload cap. The site is open source, and a strict Content Security Policy stops the page from connecting to other websites, so you can check the claim rather than trust it. Once the split files have downloaded, refresh or close the tab and nothing lingers — no copies are kept anywhere but your own downloads folder.`,
    faqs: [
      { q: 'Is my PDF uploaded to a server when I split it?', a: 'No. The split happens locally in a browser Web Worker — your file is read into memory on your device and never sent anywhere. There is no upload and no server processing.' },
      { q: 'Is it free, and do I need an account?', a: 'Yes, it is completely free with no account, sign-up, or watermark. Split as many PDFs as you like.' },
      { q: 'Are there file-size or page limits?', a: "There are no artificial caps. Since everything runs in your browser, the only real limit is your device's available memory, so very large PDFs depend on your machine rather than a server quota." },
      { q: 'Does it work offline, on Mac, or on my phone?', a: 'It runs in any modern browser on Windows, Mac, Linux, ChromeOS, and mobile, and once the page has loaded it keeps working offline since nothing is uploaded.' },
      { q: 'How do the output files come out, and can it split password-protected PDFs?', a: "A single range saves as one PDF; multiple ranges download as a zip of numbered parts. A file that needs a password asks for it when you open it, and the parts you download have no password. Files that only restrict printing or copying open normally." },
    ],
    related: [REL.merge, REL.extract, REL.delete, REL.edit],
  },

  rotate: {
    name: 'Rotate PDF',
    slug: '/rotate-pdf/',
    wide: true,
    title: 'Rotate PDF Free — Save Permanently, No Upload | DocLab',
    description:
      'Rotate PDF pages 90° and save the orientation permanently. Free, private, entirely in your browser — fix sideways or upside-down scans; nothing uploaded.',
    h1: 'Rotate PDF',
    lead: `Rotate PDF pages 90° left or right and save the new orientation for good — perfect for sideways scans or upside-down pages. DocLab runs entirely in your browser, so your file is never uploaded and there's no account, no watermark, and no page or size limits.`,
    steps: [
      { name: 'Open your PDF', text: 'Drop in or pick the PDF and DocLab shows a thumbnail grid of every page so you can spot which ones are turned the wrong way.' },
      { name: 'Turn the pages you need', text: 'Click a page (or select several) and hit Rotate left or Rotate right; each click spins it 90°, so two clicks flips an upside-down page a full 180°.' },
      { name: 'Check the preview', text: 'Watch each thumbnail update live until every page sits upright, then keep rotating any stragglers until the whole document reads correctly.' },
      { name: 'Download the fixed PDF', text: 'Export and your browser saves a new PDF with the rotation baked in — it opens already upright everywhere, no re-rotating on reopen.' },
    ],
    why: [
      'Free with no sign-up',
      'Rotates left or right in 90° steps (two clicks = 180°)',
      'Rotate one page or several at once',
      'Live thumbnails of every page',
      'Rotation is saved permanently into the file',
      'No watermark, no page or size limits',
    ],
    privacy: `Your PDF stays on your device from start to finish. DocLab opens, rotates, and re-saves the file using code that runs inside your own browser tab, so the bytes are never sent to a server and there is nothing to upload, queue, or delete afterward. The rotation work happens locally in a background worker, which is also why it stays fast on big scans. Because no server touches your document, you can rotate confidential contracts, medical records, or ID scans privately, and once the page has loaded it keeps working with your Wi-Fi off. The tool is open source, so anyone can verify these claims by reading the code.`,
    faqs: [
      { q: 'Is it safe — does my PDF get uploaded?', a: 'No upload happens. Rotation runs locally in your browser, so the file never leaves your computer and isn’t stored on any server.' },
      { q: 'Is it free, and do I need an account?', a: "Yes, it's completely free with no account, no email, and no watermark added to your rotated PDF." },
      { q: 'Are there page or file-size limits?', a: 'There are no imposed page or size caps. Very large scans take longer because everything is processed on your own device, but they still work.' },
      { q: 'Does it work offline, on Mac, or on my phone?', a: 'It works in any modern browser on Windows, Mac, Linux, ChromeOS, and mobile, and keeps working offline once the page has finished loading.' },
      { q: 'Does the rotation actually stick when I reopen the file?', a: 'Yes. The chosen angle is written into the saved PDF, so the page opens upright in any viewer instead of reverting to its original sideways orientation.' },
    ],
    related: [REL.edit, REL.merge, REL.delete, REL.topng],
  },

  delete: {
    name: 'Delete PDF Pages',
    slug: '/delete-pages/',
    wide: true,
    title: 'Delete PDF Pages Free — No Upload | DocLab',
    description:
      'Delete pages from a PDF free in your browser — see every page, remove the ones you don’t need, and download. Nothing is uploaded; no account needed.',
    h1: 'Delete PDF Pages',
    lead: `Delete PDF pages free and entirely in your browser, without uploading the file anywhere. Open a PDF, see every page as a thumbnail, click the ones you don't want, and download the trimmed document in seconds. No account, no install, no page or file-size caps.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag a PDF onto the page or pick it from your device, and DocLab renders every page as a thumbnail you can scroll through.' },
      { name: 'Select pages to remove', text: 'Click a page to select it, Shift-click to select a run, or Ctrl/Cmd-click to add more, then click Delete. The pages are removed from the list straight away.' },
      { name: 'Download the trimmed PDF', text: 'Click Download PDF to save a new file with only the pages you kept, in their original order.' },
    ],
    why: [
      '100% free, no sign-up or email',
      'No page count or file-size limits',
      'See every page before you delete it',
      'Original page order and quality preserved',
      'Open source, no watermark added',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `Deleting pages here happens entirely on your own device. The moment you open a PDF, it's read straight into your browser's memory and the page-removal work runs in a local Web Worker — your file is never sent to a server, and there's nothing to upload or wait on. So you can trim a confidential contract, medical scan, or bank statement without anyone else ever receiving it. A strict Content Security Policy also stops the page from connecting to other websites, the whole tool keeps working after the page has loaded even with your connection off, and the code is open source so anyone can verify the claim instead of taking our word for it.`,
    faqs: [
      { q: 'Are my files uploaded when I delete pages?', a: 'No. The PDF is processed locally in your browser and never transmitted anywhere — page removal runs in an on-device Web Worker, so even the pages you delete never touch a server.' },
      { q: 'Is it free, and do I need an account?', a: "Yes, it's completely free with no account, email, or trial. Open the page, drop in your PDF, delete pages, and download — no sign-up step at all." },
      { q: 'Is there a limit on pages or file size?', a: "There are no artificial page-count or file-size caps. Because everything runs locally, the practical ceiling is your device's available memory, so very large or image-heavy PDFs take longer to render and need more memory." },
      { q: 'Does it work offline and on a Mac or phone?', a: 'Yes. Once the page has loaded it keeps working with no connection, and it runs in any modern browser on Windows, Mac, Linux, ChromeOS, iPhone, and Android.' },
      { q: 'Will deleting pages change the quality of the ones I keep?', a: 'No. The pages you keep are copied as they are, with the same resolution, text, and order. The new file does not keep document-level extras such as bookmarks, form fields, or attachments; if your PDF has any, the editor names them as soon as you open it.' },
      { q: 'Is deleting pages a safe way to remove confidential information?', a: 'Not on its own. DocLab cuts the known ways a deleted page can travel along inside the new file (links pointing at it, images it shared with other pages, form fields spanning pages) and tells you if a page could not be checked. But deleting pages is not redaction: anything on the pages you keep, including text hidden under a black box, stays in the file. To remove sensitive content for good, use a true redaction tool and check the result.' },
    ],
    related: [REL.extract, REL.split, REL.rotate, REL.edit],
  },

  extract: {
    name: 'Extract PDF Pages',
    slug: '/extract-pages/',
    wide: true,
    title: 'Extract PDF Pages Free — No Upload | DocLab',
    description:
      'Extract pages from a PDF into a new file, free and in your browser. Pick the pages you want and download — your original is untouched and nothing is uploaded.',
    h1: 'Extract PDF Pages',
    lead: `Extract PDF pages online for free, right in your browser, with nothing ever uploaded. Open a PDF, see a thumbnail of every page, tick the ones you want, and pull them into a brand-new file in their original order. Your original document stays untouched, and the file never leaves your device.`,
    steps: [
      { name: 'Open your PDF', text: "Drop in or choose the PDF you want to pull pages from, and DocLab renders a thumbnail of every page so you can see exactly what you're picking." },
      { name: 'Select the pages to keep', text: "Click pages to select them, Shift-click for a range, Ctrl/Cmd-click to add stray ones, or hit All — the selection count shows how many you've chosen." },
      { name: 'Click Extract', text: 'Press Extract and DocLab copies just those pages, in their original order, into a fresh PDF while leaving your source file completely unchanged.' },
      { name: 'Download the new file', text: 'Save the extracted PDF straight to your device — no watermark, no waiting on an upload, no email required.' },
    ],
    why: [
      'Free with no sign-up, no watermark, and no page or file-size caps',
      'See every page as a thumbnail before you choose — no guessing page numbers',
      'Extracted pages keep their original quality, text, and order',
      'Your source PDF is never modified — extraction makes a separate new file',
      'Files stay on your device; nothing is uploaded to a server',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile browsers',
    ],
    privacy: `DocLab extracts your pages entirely inside your own browser — your PDF is opened, read, and rewritten locally, and not a single byte is sent to a server. There is no upload step and no account to create, so nothing is stored or logged on our end. Because the page work runs in a Web Worker on your machine, it keeps functioning even with your Wi-Fi off once the page has loaded, which makes it genuinely private for confidential contracts, medical records, or financial statements. A strict Content Security Policy also stops the page from connecting to other websites, and the web tools are open source, so you can read the code and confirm the files never leave your device.`,
    faqs: [
      { q: 'Are my files uploaded anywhere?', a: 'No. Every step — reading your PDF, selecting pages, and building the new file — happens locally in your browser, and your document is never transmitted to any server. After the page loads you can even disconnect from the internet and it still works.' },
      { q: 'Is it free, and do I need an account?', a: "Yes, it's completely free with no account, no email, and no sign-up. You won't hit a trial wall, a watermark, or a paywall after a few uses." },
      { q: 'Is there a limit on file size or how many pages I can extract?', a: "There are no artificial page or file-size limits — you can extract a single page or dozens at once. Because the work runs on your own device, very large PDFs are bounded only by your computer's available memory." },
      { q: 'Does it work on a Mac or on my phone?', a: 'Yes. It runs in any modern browser on Windows, Mac, Linux, ChromeOS, iPhone, and Android. On a phone a tap selects one page, so to pull out several pages at once on a touch screen, Split PDF with a page range such as 2-5 is quicker.' },
      { q: 'Will the extracted pages lose quality or change the original?', a: 'No. The selected pages are copied at full fidelity, so text stays selectable and images stay sharp, and they keep their original order. Your source PDF is left exactly as it was — extraction always produces a separate new file. Extracting is not a secure way to separate confidential material, though: in some files, content from pages you left out can travel along inside the new PDF.' },
    ],
    related: [REL.delete, REL.split, REL.merge, REL.edit],
  },

  images: {
    name: 'Images to PDF',
    slug: '/jpg-to-pdf/',
    wide: false,
    title: 'Images to PDF (JPG/PNG) Free — No Upload | DocLab',
    description:
      'Convert JPG and PNG images to one PDF online, free and private. Reorder the pictures, then download — it all runs in your browser; nothing is uploaded.',
    h1: 'Images to PDF',
    lead: `Images to PDF turns your photos or scans (JPG, PNG, WebP, GIF, BMP, and HEIC where your browser can open it) into a single PDF — one image per page, arranged in whatever order you like — and it runs entirely in your browser, so the pictures are never uploaded. It's free, needs no account, and works without sending a single byte to a server.`,
    steps: [
      { name: 'Add your images', text: 'Drag image files onto the page, or click Choose images to pick them from your device. JPG, PNG, WebP, GIF and BMP all work.' },
      { name: 'Put them in order', text: 'Each image becomes one page; use the up and down arrows on any thumbnail to reorder, or the ✕ to drop one you don’t want.' },
      { name: 'Create and download', text: 'Click Create PDF & download and the combined PDF downloads straight to your device.' },
    ],
    why: [
      'Free with no sign-up and no limit on how many images you combine',
      'One image per page, kept in exactly the order you arrange',
      'Reorder or remove any photo before converting — no surprises in the output',
      'Accepts JPG, PNG, WebP, GIF and BMP, and turns phone photos the right way up',
      'Turns photos of paper into clean scans: straightened, with white paper',
      'Nothing is uploaded — your images stay on your own machine',
      'Open source, and works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `Your photos never leave your device. When you drop images here, the page reads them locally and builds the PDF inside your browser using a background Web Worker — there's no upload step, no server that ever sees your pictures, and no copy stored anywhere online. Because all the work happens in the browser, the tool keeps running even if your connection drops, and once the page has loaded you could disconnect entirely and still convert. The code is open source, so anyone can verify there's no hidden upload, and a strict Content Security Policy also stops the page from connecting to other websites. The finished PDF is created right on your computer and saved directly to your downloads.`,
    faqs: [
      { q: 'Are my images uploaded anywhere?', a: 'No. Every image is read and converted locally in your browser by a Web Worker — there is no server upload and no copy is kept online. Your photos stay on your device the entire time.' },
      { q: 'Can it make photos of documents look like scans?', a: 'Yes. Choose Clean up as a scan, in colour, grey or black and white. DocLab finds the page in each photo, straightens it even when the photo was taken at an angle, and evens out shadows so the paper comes out white. Check the result, and use Corners to drag the page corners into place if it picked them wrong. Black and white also makes the PDF much smaller. To make the text searchable afterwards, run the PDF through OCR PDF.' },
      { q: 'Is it free, and do I need an account?', a: "Yes, it's completely free with no account, no email, and no watermark. Just add your images and download the PDF." },
      { q: 'Is there a limit on how many images or how large they can be?', a: "There's no fixed cap on the number of images or file size. Since everything runs in your browser, very large or very high-resolution batches are limited only by your device's memory." },
      { q: 'Does it work offline, on a Mac, or on my phone?', a: 'Yes. It runs in any modern browser on Windows, Mac, Linux, ChromeOS, and mobile, and because nothing is uploaded it keeps working even if you go offline after the page loads.' },
      { q: 'What image formats are supported, and how are pages laid out?', a: 'JPG, PNG, WebP, GIF and BMP work in any modern browser. HEIC photos from an iPhone work where the browser can open them, which today means Safari; elsewhere, save them as JPG first. TIFF is not supported. Each image becomes its own page, in the order you arrange them, and animated GIFs use their first frame.' },
    ],
    related: [REL.topng, REL.merge, REL.edit, REL.split],
  },

  topng: {
    name: 'PDF to JPG',
    slug: '/pdf-to-jpg/',
    wide: true,
    title: 'PDF to JPG / PNG Free — No Upload | DocLab',
    description:
      'Convert PDF to JPG or PNG free in your browser. Each page becomes an image — multi-page files download as a zip. Nothing is uploaded; no account needed.',
    h1: 'PDF to JPG',
    lead: `Convert PDF to JPG (or PNG) right in your browser — open your PDF, hit To images, and download one picture per page, no uploading and no account. Every page renders locally on your own device, so even confidential documents never leave your computer.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag a PDF onto the editor or click Choose a PDF; every page appears as a thumbnail you can preview.' },
      { name: 'Pick format and resolution', text: 'Click the To images tool, then choose JPG or PNG and a Standard or High resolution for the output.' },
      { name: 'Export and download', text: 'Hit Export images: a single page saves as one image file, and multiple pages download together as a .zip.' },
    ],
    why: [
      'Free with no sign-up, no email, and no page or file-count limits',
      'Choose JPG for small photo-like files or PNG for sharp, lossless text',
      'Two sizes: Standard (1,240 px on the long edge) for screens, High (2,000 px) for zooming in',
      'Multi-page PDFs arrive as a tidy zip, named and numbered in page order',
      'Rotate, annotate, or watermark pages first — your edits bake into the images',
      'Open source and works in any modern browser on any OS',
    ],
    privacy: `This converter runs entirely inside your web browser. When you open a PDF, it is read into memory and drawn to images on your own device — there is no server, no upload step, and no copy of your file sitting in someone's cloud. A strict Content Security Policy also stops the page from connecting to other websites, and once the page has loaded the conversion keeps working with the network off. Because the whole tool is open source, anyone can read the code and confirm exactly what it does. That makes it a genuinely private, secure way to turn sensitive contracts, statements, or IDs into JPG or PNG files offline.`,
    faqs: [
      { q: 'Are my files uploaded to a server?', a: 'No. The PDF is opened and rendered to images directly in your browser; nothing is sent to a server, and the tool keeps working even with no internet connection after the page loads.' },
      { q: 'Is it free, and do I need an account?', a: 'Yes, it is completely free with no account, no email, and no watermark on your images. There is nothing to install and no usage cap.' },
      { q: 'Is there a limit on pages or file size?', a: 'There is no fixed page or size limit. Pages are rendered one at a time, but every finished image stays in memory until the zip is built, so a long PDF at High size can run out of memory on a phone or an older computer. If that happens, choose Standard, or split the PDF and convert it in parts.' },
      { q: 'Does it work on Mac, Windows, and mobile?', a: 'Yes. It runs in any modern browser, so Windows, macOS, Linux, ChromeOS, and phones or tablets all work the same way; on mobile the zip just saves to your downloads.' },
      { q: 'Should I choose JPG or PNG, and what does the size setting change?', a: 'Pick PNG for crisp text and lossless quality, or JPG for smaller, photo-style files. The size setting sets the long edge of each image: High is 2,000 pixels, good for zooming in; Standard is 1,240 pixels, good for screens.' },
    ],
    related: [REL.images, REL.edit, REL.split, REL.merge],
  },

  edit: {
    name: 'Edit PDF',
    slug: '/edit-pdf/',
    wide: true,
    title: 'Edit PDF Free — In Your Browser, No Upload | DocLab',
    description:
      'Edit a PDF free in your browser: reorder, rotate, delete, extract pages, annotate, sign, and watermark — then download. Nothing is uploaded; no account.',
    h1: 'Edit PDF',
    lead: `Edit a PDF in your browser without uploading it: open any file, see every page as a thumbnail, then reorder, rotate, delete, duplicate, and extract pages, annotate, sign, fill in forms, add page numbers, a header, footer or watermark, and download, as a PDF, images, text, or a password-protected copy. It is free, needs no account, and your file never leaves your device.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag a PDF onto the page or click Choose a PDF, and your whole document loads as a thumbnail rail with a large editable page view.' },
      { name: 'Make your edits', text: 'Drag thumbnails to reorder, rotate or delete pages, add pages from other PDFs or images, then draw, highlight, type, sign, number pages, or stamp a watermark.' },
      { name: 'Download or extract', text: 'Click Download PDF to save the edited file, Extract to pull selected pages into a new PDF, or To images to export pages as PNG or JPG.' },
    ],
    why: [
      '100% in your browser, nothing uploaded',
      'Free with no account and no page limits',
      'One page for organizing, annotating, signing, and exporting',
      'Drag-and-drop thumbnails with multi-select',
      'Draw, highlight, add text, shapes, and signatures',
      'Fill in forms, add page numbers, headers, footers or watermarks',
      'Save as images or text, or protect with a password',
    ],
    privacy: `This editor runs entirely on your own machine. When you open a PDF, it is read straight into the browser tab and rendered there; nothing is sent to a server, so there is no upload step, no copy stored online, and no account to sign into. Every change, from reordering pages to baking in signatures and watermarks, happens in local memory, and the finished file is written directly to your downloads. A strict Content Security Policy also stops the page from connecting to other websites, the page works offline once it has loaded, and the web tools are open source so anyone can verify the behavior. Your document stays private to you from open to download.`,
    faqs: [
      { q: 'Is it safe, and are my files uploaded anywhere?', a: 'Nothing is uploaded. Your PDF is opened, edited, and saved entirely inside your browser tab, so the file and your annotations and signature never reach a server.' },
      { q: 'Can my annotations be changed later?', a: 'Yes. Drawings, highlights, boxes, lines and text are saved as standard PDF comments, so any PDF reader shows them and can move, change or delete them, and DocLab makes them editable again when you reopen the file. To fix them in place instead, choose Draw them into the page in Annotate before saving. Signatures are always drawn into the page.' },
      { q: 'Is it free, and do I need an account?', a: 'Yes, it is completely free with no account, sign-up, or watermark on your output. There are no usage limits on how many files you edit.' },
      { q: 'Are there file size or page count limits?', a: "There is no fixed limit; editing is bound only by your device's memory since everything runs locally. Very large PDFs take longer to render thumbnails and build the download, and need more memory." },
      { q: 'Does it work offline, on Mac, and on mobile?', a: 'Yes. Once the page has loaded it works offline, and it runs in any modern browser on Windows, Mac, Linux, ChromeOS, and phones, where you can even draw a signature with your finger.' },
      { q: 'Will it keep everything in my PDF exactly as it was?', a: 'Yes, as long as you don\'t delete or duplicate pages. Rotating, reordering, annotating, signing, adding page numbers or a watermark, and adding pages from other files all keep your PDF\'s fillable form fields, bookmarks, attached files, custom page numbering, accessibility tags, and title. Deleting or duplicating pages builds a new file instead, which keeps the pages and their content but not those extras, and links that jump to another page may stop working; the editor tells you the moment that applies. PDF/A status is never kept. A file that needs a password asks for it, and the copy you download has no password unless you add one with Protect.' },
    ],
    related: [REL.merge, REL.split, REL.sign, REL.watermark],
  },

  watermark: {
    name: 'Add Watermark to PDF',
    slug: '/watermark-pdf/',
    wide: true,
    title: 'Add Watermark to PDF Free — No Upload | DocLab',
    description:
      'Add a text watermark to every page of a PDF, free and in your browser. Set the text, size, and opacity, then download. Nothing is uploaded; no account.',
    h1: 'Add Watermark to PDF',
    lead: `Add a watermark to a PDF for free, entirely in your browser. Type the text you want — DRAFT, CONFIDENTIAL, your name — set the size and opacity, and it's stamped diagonally across every page. The file is processed on your device and never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag a PDF onto the page or click Choose a PDF; it loads with a thumbnail of every page.' },
      { name: 'Open the Watermark tool', text: 'Pick Watermark, type your text, and adjust the font size and opacity to taste.' },
      { name: 'Apply and download', text: 'Apply stamps the watermark onto every page, then Download saves the watermarked PDF to your device.' },
    ],
    why: [
      'Free with no account, sign-up, or DocLab watermark of its own',
      'Choose the text, size, and opacity',
      'Applies to every page in one step',
      'Files never leave your device — nothing is uploaded',
      'No page or file-size limits',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `Watermarking runs on your own machine. Your PDF is read into the browser, the watermark text is drawn onto each page locally, and the result is handed back as a download — there is no upload and no server that ever sees the document. A strict Content Security Policy also stops the page from connecting to other websites, and once it has loaded the tool keeps working offline. Because the web tools are open source, you can confirm the watermark is added on-device and nothing is transmitted. That makes it safe for stamping CONFIDENTIAL or DRAFT onto sensitive contracts without handing them to a third party.`,
    faqs: [
      { q: 'Are my files uploaded when I add a watermark?', a: 'No. The watermark is drawn onto your PDF locally in your browser; the file is never sent to a server or stored anywhere.' },
      { q: 'Is it free, and do I need an account?', a: "Yes, it's completely free with no account or sign-up, and no DocLab branding is added — only the watermark text you choose." },
      { q: 'Can I control where the watermark appears?', a: 'You choose the text, size, and opacity; the watermark is placed once on each page, diagonally across the middle. Choosing a different position, or using an image as the watermark, is not available yet.' },
      { q: 'Can the watermark be in any language?', a: 'For now the text can use Latin letters, digits, and common symbols. Other scripts, such as Cyrillic or Chinese, are refused with a message rather than saved as question marks.' },
      { q: 'Does it work offline and on mobile?', a: 'Yes. It runs in any modern browser on Windows, Mac, Linux, ChromeOS, and phones, and keeps working with no connection once the page has loaded.' },
      { q: 'Can the watermark be removed later?', a: 'It is drawn into the page content, so it is not a one-click toggle to remove. Keep your original file if you need an unmarked copy.' },
    ],
    related: [REL.pagenumbers, REL.sign, REL.edit, REL.merge],
  },

  pagenumbers: {
    name: 'Add Page Numbers to PDF',
    slug: '/add-page-numbers/',
    wide: true,
    title: 'Add Page Numbers to PDF Free — No Upload | DocLab',
    description:
      'Add page numbers to a PDF free, right in your browser. Choose the position and starting number, then download. Nothing is uploaded, no account, no limits.',
    h1: 'Add Page Numbers to PDF',
    lead: `Add page numbers to a PDF for free, entirely in your browser. Pick a position — bottom-center, corners, or top — and the numbers are stamped onto every page. Your file is processed on your device and never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose a PDF; every page appears as a thumbnail.' },
      { name: 'Choose a position', text: 'Open the Page numbers tool and pick where the number sits (bottom center, bottom right, top, and so on).' },
      { name: 'Apply and download', text: 'Apply numbers every page, then download the numbered PDF to your device.' },
    ],
    why: [
      'Free with no account or sign-up',
      'Choose corner or center placement',
      'Numbers stamp onto every page in one step',
      'Nothing is uploaded — your file stays on your device',
      'No page or file-size limits',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `Page numbers are added on your own device. The PDF is opened in your browser, the numbers are drawn onto each page locally, and the file is saved straight to your downloads — there is no upload step and no server involvement. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source so you can verify it. Numbering a confidential report or contract here never exposes it to a third party.`,
    faqs: [
      { q: 'Are my files uploaded to add page numbers?', a: 'No. Numbering happens locally in your browser; the PDF is never sent to a server.' },
      { q: 'Is it free, and do I need an account?', a: "Yes — completely free, no account, no sign-up, and no watermark added." },
      { q: 'Can I start numbering from a specific number or page?', a: 'Yes, from a specific number: set "Start at" to the number you want on the first page, and tick "n of N" to show the total as well. Skipping the cover page or using Roman numerals is not available yet.' },
      { q: 'Does it work offline and on a phone?', a: 'Yes. It runs in any modern browser on desktop and mobile, and keeps working without a connection after the page loads.' },
      { q: 'Will the numbers overlap my content?', a: 'They sit in the margin at the position you choose. Pick a corner if your pages are dense near the bottom-center.' },
    ],
    related: [REL.watermark, REL.edit, REL.merge, REL.sign],
  },

  sign: {
    name: 'Sign PDF',
    slug: '/sign-pdf/',
    wide: true,
    title: 'Sign PDF Free — In Your Browser, No Upload | DocLab',
    description:
      'Sign a PDF free in your browser — draw, type, or upload a signature and place it on the page. Nothing is uploaded; your document stays on your device.',
    h1: 'Sign PDF',
    lead: `Sign a PDF for free without uploading it. Draw your signature with a mouse or finger, type it in a handwriting style, or upload an image of it — then place it anywhere on the page, resize it, and download. Everything happens in your browser, so your document never leaves your device.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose the PDF you need to sign; it opens with a large page view.' },
      { name: 'Create your signature', text: 'Open the Sign tool and draw, type, or upload your signature. Drawn and typed signatures get a transparent background, and so does an uploaded PNG that has one; a JPG keeps its own background.' },
      { name: 'Place and resize', text: 'Click the page to drop your signature, then drag it or a corner handle to position and size it. Add it to more pages if needed.' },
      { name: 'Download', text: 'Download the signed PDF with your signature baked in.' },
    ],
    why: [
      'Three ways to sign: draw, type, or upload an image',
      'Move and resize the signature exactly where you want it',
      'Place it on one page or several',
      'Free with no account and no watermark',
      'Nothing is uploaded — your document stays private',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile (sign with your finger)',
    ],
    privacy: `Signing happens entirely in your browser. Your PDF and your signature image are processed on your own device — the signature is drawn onto the page locally and the result is saved straight to your downloads, with no upload and no server ever receiving the file. A strict Content Security Policy also stops the page from connecting to other websites, the tool runs offline once loaded, and the web tools are open source so you can verify that your signed contract or form never leaves your computer. For a legally heavier workflow you may still want a dedicated e-signature service, but for adding your own signature privately, nothing leaves your device.`,
    faqs: [
      { q: 'Is my document uploaded when I sign it?', a: 'No. Your PDF and signature are handled locally in your browser and are never sent to a server.' },
      { q: 'Is it free, and do I need an account?', a: 'Yes, completely free with no account or sign-up, and no watermark on the signed file.' },
      { q: 'How can I create the signature?', a: 'Three ways: draw it with a mouse or finger, type your name in a handwriting font, or upload a PNG or JPG of your signature. Drawn and typed signatures have a transparent background; for an upload, a PNG with a transparent background avoids a white box around it. You can then place and resize it.' },
      { q: 'Is this a legally binding e-signature?', a: 'It adds a visible signature image to the PDF. It is not a certificate-based digital signature; for regulated e-signing with audit trails, use a dedicated e-signature provider.' },
      { q: 'Does it work on a phone?', a: 'Yes — on a touch device you can draw your signature directly with your finger, then place and resize it.' },
    ],
    related: [REL.edit, REL.watermark, REL.pagenumbers, REL.merge],
  },

  pdftopng: {
    name: 'PDF to PNG',
    slug: '/pdf-to-png/',
    wide: true,
    title: 'PDF to PNG Free — No Upload | DocLab',
    description:
      'Convert PDF pages to PNG images free, in your browser. Crisp, lossless PNGs — multi-page files download as a zip. Nothing is uploaded; no account needed.',
    h1: 'PDF to PNG',
    lead: `Convert a PDF to PNG images for free, right in your browser. Open the file, export each page as a sharp, lossless PNG, and a multi-page PDF comes back as a tidy zip. Every page is rendered on your own device, so even sensitive documents never leave your computer.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag a PDF onto the editor or choose one; each page shows as a thumbnail.' },
      { name: 'Choose PNG and a resolution', text: 'Open To images, pick PNG, and select Standard or High resolution.' },
      { name: 'Export and download', text: 'Export: a single page saves as one PNG, and multiple pages download together as a .zip.' },
    ],
    why: [
      'Lossless PNG with crisp text, ideal for documents and graphics',
      'Standard (1,240 px) or High (2,000 px) size',
      'Multi-page PDFs download as a numbered zip',
      'Free with no sign-up and no page limits',
      'Nothing is uploaded — pages render on your device',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `The conversion runs entirely in your browser. When you open a PDF, each page is rendered to a PNG on your own device — there is no server, no upload, and no copy of your file kept anywhere online. A strict Content Security Policy also stops the page from connecting to other websites, and once it has loaded you can convert with the network off. Because the web tools are open source, you can read the code and confirm it. That makes it a private way to turn confidential pages into PNG images offline.`,
    faqs: [
      { q: 'Are my files uploaded to convert to PNG?', a: 'No. Pages are rendered to PNG directly in your browser; nothing is sent to a server, and it works offline after the page loads.' },
      { q: 'Is it free, and do I need an account?', a: 'Yes — free, no account, no email, and no watermark on the images.' },
      { q: 'PNG or JPG — which should I pick?', a: 'PNG is lossless with sharp text, best for documents and graphics; JPG makes smaller, photo-style files. Pages are drawn on a white background, so neither format has transparent areas. Use the PDF to JPG tool if you prefer JPG.' },
      { q: 'How do the images download?', a: 'A single page saves as one PNG; multiple pages download as a zip, numbered in page order.' },
      { q: 'Does it work on Mac and mobile?', a: 'Yes, in any modern browser on Windows, Mac, Linux, ChromeOS, and phones or tablets.' },
    ],
    related: [REL.topng, REL.images, REL.edit, REL.split],
  },

  unlock: {
    name: 'Unlock PDF',
    slug: '/unlock-pdf/',
    wide: true,
    title: 'Unlock PDF Free — Remove a PDF Password, No Upload | DocLab',
    description:
      'Remove the password from a PDF you can open: type it once and download an unlocked copy. Runs in your browser; nothing is uploaded, no account needed.',
    h1: 'Unlock PDF',
    lead: `Unlock a PDF by removing its password, right in your browser. Open the file, type the password that opens it, and download a copy that opens without one. A PDF that opens freely but blocks printing or copying is unlocked the same way. Your file and its password stay on your device.`,
    steps: [
      { name: 'Open the locked PDF', text: 'Drag in or choose the PDF. If it needs a password to open, DocLab asks for it.' },
      { name: 'Type the password', text: 'Type the password that opens the file. It is checked in your browser and never sent anywhere; a wrong one can be tried again.' },
      { name: 'Download the unlocked copy', text: 'Click Download unlocked PDF. The copy opens without a password and has no printing or copying limits.' },
    ],
    why: [
      'Removes open passwords and printing or copying limits',
      'Works with AES-256, AES-128 and older RC4 encryption',
      'Your password never leaves your device',
      'Free with no account and no watermark',
      'You can edit the unlocked file right away, in the same page',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `Unlocking happens entirely in your browser. The locked PDF is read on your own device, the password you type is used there to decrypt it, and the unlocked copy is saved straight to your downloads. Neither the file nor the password is uploaded, logged or stored, and the password box is cleared as soon as it closes. A strict Content Security Policy also stops the page from connecting to other websites, and the code is open source, so you can check how your file and password are handled.`,
    faqs: [
      { q: 'Can DocLab unlock a PDF if I forgot the password?', a: "No. DocLab never guesses or breaks passwords; you need the password that opens the file. Without it, the file's contents stay encrypted. Only unlock files you are allowed to change." },
      { q: 'Is my password sent anywhere?', a: 'No. The password is checked in your browser, on your device, and is never uploaded or saved. The file is unlocked locally, too.' },
      { q: 'What about a PDF that opens but will not let me print or copy?', a: 'That PDF has an owner password that sets limits but no password to open it. DocLab opens it without asking, and the copy you download has no printing or copying limits.' },
      { q: 'Which kinds of protection can it remove?', a: 'Standard PDF passwords with AES-256, AES-128 or RC4 encryption, as Adobe Acrobat, Microsoft Word and most other apps create them. PDFs locked to a digital certificate instead of a password cannot be opened.' },
      { q: 'Is it free, and do I need an account?', a: 'Yes, it is free with no account, no sign-up and no watermark.' },
    ],
    related: [REL.protect, REL.edit, REL.merge, REL.split],
  },

  protect: {
    name: 'Protect PDF',
    slug: '/protect-pdf/',
    wide: true,
    title: 'Protect PDF with a Password Free — No Upload | DocLab',
    description:
      'Add a password to a PDF free, with AES-256 encryption. Optionally block printing or copying. Runs in your browser; nothing is uploaded, no account.',
    h1: 'Protect PDF with a Password',
    lead: `Protect a PDF with a password in your browser. Choose a password, and DocLab encrypts the file with AES-256, the strongest encryption the PDF format defines, so it opens only for people who have the password. Encryption happens on your device; the file and the password are never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose a PDF; you can still rotate, reorder or sign pages before protecting it.' },
      { name: 'Choose a password', text: 'In Protect, type the password twice. You can also ask readers to block printing, copying, or changes.' },
      { name: 'Download the protected PDF', text: 'Click Download protected PDF. The copy asks for the password every time it is opened.' },
    ],
    why: [
      'AES-256 encryption, the strongest the PDF format defines',
      'Optionally ask readers to block printing, copying and changes',
      'Your password and file never leave your device',
      'Free with no account and no watermark',
      'Edit, sign or number the pages first, in the same page',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `The PDF is encrypted on your own device. Your password is used in your browser to lock the file and is then cleared; it is not uploaded, logged or stored anywhere, and neither is the document. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source, so you can check that the file you protect never leaves your computer.`,
    faqs: [
      { q: 'How strong is the protection?', a: 'The file is encrypted with AES-256. Without the password, its contents cannot be read. The weak point is the password itself: short or common passwords can be guessed by programs that try many passwords, so use a long one.' },
      { q: 'What if I forget the password?', a: 'Then nobody can open the file, and DocLab cannot recover the password, because it is never stored anywhere. Keep it somewhere safe, such as a password manager, and keep an unprotected copy of the original if you may need it.' },
      { q: 'Do the printing and copying blocks really work?', a: 'They are requests built into the file. Adobe Reader and most other readers follow them, but some apps ignore them, so they slow casual copying rather than stop it. The password that opens the file is the real protection.' },
      { q: 'Are my file and password uploaded?', a: 'No. Both stay in your browser; the encrypted file is saved straight to your downloads.' },
      { q: 'Will the protected PDF open on other devices?', a: 'Yes. AES-256 is part of the PDF standard and current PDF readers and browsers open it once the password is typed.' },
    ],
    related: [REL.unlock, REL.sign, REL.edit, REL.watermark],
  },

  fillform: {
    name: 'Fill PDF Form',
    slug: '/fill-pdf-form/',
    wide: true,
    title: 'Fill PDF Form Online Free — No Upload | DocLab',
    description:
      'Fill in a PDF form free in your browser: type in fields, tick boxes, pick options, then download or flatten it. Nothing is uploaded; no account needed.',
    h1: 'Fill PDF Form',
    lead: `Fill in a PDF form online without uploading it. Open the form, type straight into its fields on the page, tick checkboxes and choose options, then download the filled PDF. You can also flatten it, so the answers become part of the page. Everything runs in your browser, so your answers stay on your device.`,
    steps: [
      { name: 'Open the PDF form', text: 'Drag in or choose a fillable PDF; its fields are highlighted on the page.' },
      { name: 'Fill in the fields', text: 'Click a field and type, tick checkboxes, and pick options from lists. Tab moves to the next field, and Next fields jumps to the next page that has some.' },
      { name: 'Save, then download', text: 'Click Save entries, or tick Flatten first to make the answers part of the page. Then Download PDF saves the filled form.' },
    ],
    why: [
      'Type straight into the form on the page',
      'Text fields, checkboxes, radio buttons and lists',
      'Optional flattening, so the answers cannot be changed',
      'Sign the form in the same page',
      'Nothing is uploaded — your answers stay private',
      'Free with no account and no watermark',
    ],
    privacy: `Form filling happens entirely in your browser. The PDF is opened on your device, your answers are written into it there, and the filled file is saved straight to your downloads, so tax forms, applications and medical forms never pass through a server. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source so you can check it.`,
    faqs: [
      { q: 'Are my answers uploaded?', a: 'No. The form is filled in your browser, on your device, and saved straight to your downloads. Nothing you type is sent anywhere.' },
      { q: 'What does flattening do?', a: 'It turns the filled fields into ordinary page content. The answers look the same but can no longer be changed, which is useful before you send a finished form. Undo brings the fields back while the file is still open.' },
      { q: 'Why can I not fill in some forms?', a: 'Some forms are made with Adobe XFA (LiveCycle), which only Adobe Acrobat and Adobe Reader can fill; DocLab tells you when a form is one of them. A PDF without fillable fields can still be typed on with Annotate and its Text tool.' },
      { q: 'Does it work out totals and other calculated fields?', a: 'No. DocLab does not run the scripts some forms use for calculations, so a total will not update by itself. The tool warns you when a form has such fields, so you can fill them in yourself.' },
      { q: 'Can I type in any language?', a: 'Not yet. For now, typed text can use Latin letters, digits and common symbols, as in English, French, German or Spanish. DocLab tells you before saving if a character cannot be written.' },
    ],
    related: [REL.sign, REL.edit, REL.protect, REL.merge],
  },

  totext: {
    name: 'PDF to Text',
    slug: '/pdf-to-text/',
    wide: true,
    title: 'PDF to Text Free — Extract Text, No Upload | DocLab',
    description:
      'Convert a PDF to a plain .txt file free: extract the text of every page, or only selected ones, in your browser. Nothing is uploaded; no account.',
    h1: 'PDF to Text',
    lead: `Convert a PDF to text in your browser. Open the file and save the words on its pages as a plain .txt file, ready to search, edit or paste anywhere. Choose all pages or only some, and mark where each page starts if you like. The PDF is read on your device and never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose a PDF; every page appears as a thumbnail.' },
      { name: 'Pick the pages', text: 'Open To text. Keep all pages, or select some thumbnails and tick Only the selected pages.' },
      { name: 'Download the text', text: 'Click Download .txt. The text of each page is saved in page order, separated by a blank line or a page marker.' },
    ],
    why: [
      'Plain .txt that opens in any app',
      'All pages or only the ones you select',
      'Optional markers showing where each page starts',
      'Free with no account and no limits',
      'Nothing is uploaded — the text is read on your device',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `The text is read from the PDF inside your browser. The file is opened on your own device, its words are collected there, and the .txt file is saved straight to your downloads, with no upload, no server and no copy kept anywhere. A strict Content Security Policy also stops the page from connecting to other websites, it works offline once loaded, and the code is open source so you can check it.`,
    faqs: [
      { q: 'Why is the text file empty, or missing some pages?', a: 'Scanned pages are pictures of text, so they contain no text to extract. DocLab tells you how many pages had none. Make the scan searchable with OCR PDF first, then save the text of the searchable copy.' },
      { q: 'Does it keep the layout, tables and pictures?', a: 'No. It saves the words only, line by line in reading order. Columns and tables come out as lines of text, and pictures are left out.' },
      { q: 'Is my PDF uploaded?', a: 'No. The text is extracted in your browser, on your device, and saved straight to your downloads.' },
      { q: 'Can I copy the text instead of downloading it?', a: 'The .txt file opens in Notepad, TextEdit or any editor, where you can copy what you need. You can also select text directly in most PDF readers.' },
      { q: 'Is it free?', a: 'Yes, with no account, no sign-up and no page limits.' },
    ],
    related: [REL.ocr, REL.topng, REL.split, REL.edit],
  },

  headerfooter: {
    name: 'Add Header and Footer to PDF',
    slug: '/add-header-footer/',
    wide: true,
    title: 'Add Header and Footer to PDF Free — No Upload | DocLab',
    description:
      'Add a header or footer to every page of a PDF, with page numbers, page count or date. Free, in your browser; nothing is uploaded, no account needed.',
    h1: 'Add Header and Footer to PDF',
    lead: `Add a header or footer to every page of a PDF in your browser. Type the text, such as a title, "Confidential" or "Page {page} of {pages}", choose left, center or right, and it is stamped on each page. The PDF is processed on your device and never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose a PDF; every page appears as a thumbnail.' },
      { name: 'Type the header or footer', text: 'In Header & footer, type the text and pick left, center or right. {page} becomes the page number, {pages} the last page number and {date} today\'s date.' },
      { name: 'Apply and download', text: 'Click Add to every page, check the result, then Download PDF. Undo removes it if you change your mind.' },
    ],
    why: [
      'Header and footer on every page in one step',
      'Page number, page count and date placeholders',
      'Left, center or right, on rotated pages too',
      'Add Bates numbers at the same time',
      'Nothing is uploaded — your file stays on your device',
      'Free with no account and no watermark',
    ],
    privacy: `Headers and footers are added on your own device. The PDF is opened in your browser, the text is drawn onto each page there, and the result is saved straight to your downloads, with no upload and no server involved. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source so you can check it.`,
    faqs: [
      { q: 'How do I put page numbers in the footer?', a: 'Type something like "Page {page} of {pages}". {page} becomes each page\'s number and {pages} the last page\'s number. Set First page number to start counting from another number.' },
      { q: 'Can I add both a header and a footer?', a: 'Yes. Fill in both, each with its own position, and they are added together. Bates numbers can be added in the same step.' },
      { q: 'Will it cover my content?', a: 'The text sits in the page margin, about 10 mm from the edge. If your pages are full to the edge, pick a corner that is empty. Long text is made smaller to fit the page.' },
      { q: 'Which characters can I use?', a: 'For now, Latin letters, digits and common symbols, as in English, French, German or Spanish. DocLab tells you before stamping if a character cannot be written.' },
      { q: 'Is my file uploaded?', a: 'No. Everything happens in your browser, and the result is saved straight to your downloads.' },
    ],
    related: [REL.bates, REL.pagenumbers, REL.watermark, REL.edit],
  },

  bates: {
    name: 'Bates Numbering',
    slug: '/bates-numbering/',
    wide: true,
    title: 'Bates Numbering PDF Free — No Upload | DocLab',
    description:
      'Add Bates numbers to a PDF free: prefix, start number and zero-padding, stamped on every page. Runs in your browser; nothing is uploaded, no account.',
    h1: 'Bates Numbering for PDF',
    lead: `Add Bates numbers to a PDF in your browser. Choose a prefix, a start number and how many digits, and each page gets its own number, such as SMITH000001, in the corner you pick. Confidential case files are numbered on your device and never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose the PDF to number. To number several files as one set, merge them first with Merge PDF.' },
      { name: 'Set up the numbers', text: 'Bates numbers opens ready to go. Type a prefix, the start number and the number of digits; the panel shows the first and last number.' },
      { name: 'Apply and download', text: 'Click Add to every page, check the stamps, then Download PDF. Undo removes them if something is off.' },
    ],
    why: [
      'Prefix, start number and zero-padding you choose',
      'Any corner, or the middle of the top or bottom',
      'Add a header or footer, such as "Confidential", in the same step',
      'Nothing is uploaded — case files stay on your device',
      'Free with no account, no watermark and no page limits',
      'Works on Windows, Mac, Linux, ChromeOS, and mobile',
    ],
    privacy: `Bates numbers are stamped on your own device. The PDF is opened in your browser, each number is drawn onto its page there, and the numbered file is saved straight to your downloads. Nothing is uploaded, stored or logged, which matters for privileged and confidential documents. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source so you can check it.`,
    faqs: [
      { q: 'What is a Bates number?', a: 'A unique number stamped on every page of a set of documents, usually a prefix plus a zero-padded count, such as SMITH000123. Law firms use them to refer to any page exactly during discovery.' },
      { q: 'How do I continue the numbers from a previous file?', a: 'Set Start at to the number after the last one in the previous file. For example, if it ended at SMITH000250, start the next file at 251 with the same prefix and digits.' },
      { q: 'Can I number several PDFs in one go?', a: 'Merge them into one PDF with Merge PDF first, then number the merged file. Or number each file in turn, continuing from the last number.' },
      { q: 'Are my documents uploaded?', a: 'No. Numbering happens entirely in your browser, and the numbered file is saved straight to your downloads.' },
      { q: 'Can I add a confidentiality notice too?', a: 'Yes. In the same panel, type a header or footer, such as "Confidential", in a different spot than the Bates number.' },
    ],
    related: [REL.headerfooter, REL.pagenumbers, REL.merge, REL.edit],
  },

  compress: {
    name: 'Compress PDF',
    slug: '/compress-pdf/',
    wide: true,
    title: 'Compress PDF Free — Reduce PDF File Size, No Upload | DocLab',
    description:
      'Make a PDF smaller free, in your browser: shrink oversized pictures and remove dead weight, at the level you choose. Nothing is uploaded; no account.',
    h1: 'Compress PDF',
    lead: `Compress a PDF to make it smaller for email, upload forms and sharing. DocLab reduces each picture to the detail the page actually shows, removes data nothing displays, and packs the rest tightly, while text and fonts stay exactly as they were. Choose Light, Recommended or Strong. The file is compressed on your device and never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose a PDF; every page appears as a thumbnail.' },
      { name: 'Choose how much', text: 'In Compress, pick Light to keep pictures sharp, Recommended for a much smaller file that still prints well, or Strong for the smallest file.' },
      { name: 'Download the smaller PDF', text: 'Click Compress and download. DocLab shows the size before and after; if the file is already as small as it can make it, nothing is downloaded.' },
    ],
    why: [
      'Pictures shrink to the detail the page shows, not a fixed size',
      'Text, drawings and fonts are never changed',
      'Three levels, from light to strong',
      'Forms, bookmarks and links stay in place',
      'Nothing is uploaded — your file stays on your device',
      'Free with no account, no watermark and no daily limit',
    ],
    privacy: `Compression runs inside your browser. The PDF is opened on your own device, its pictures are decoded and saved again there with the browser's own image tools, and the smaller file goes straight to your downloads. Nothing is uploaded, so contracts, scans of IDs and medical records stay with you. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source so you can check it.`,
    faqs: [
      { q: 'How much smaller will my PDF get?', a: 'It depends on what fills the file. Scans and photo-heavy files often shrink by half or much more, because their pictures carry more detail than the page can show. Files that are mostly text are usually small already and shrink little, because DocLab does not change fonts. If it cannot make the file smaller, it says so and keeps your original.' },
      { q: 'Will the quality get worse?', a: 'Text, lines and fonts stay exactly the same at every level. Only pictures change: Light keeps them sharp enough for print, Recommended suits screens and office printing, and Strong trades visible picture detail for the smallest file.' },
      { q: 'What exactly does it change?', a: 'Pictures larger than the page needs are reduced and saved again as JPEG. Copies of the same picture are stored once, data only the app that made the file reads (such as Illustrator editing data and page thumbnails) is removed, and the remaining structure is compressed. Black-and-white scans, CMYK and other special pictures are left untouched.' },
      { q: 'Is my file uploaded to compress it?', a: 'No. Compression happens entirely in your browser, on your device, and the smaller file is saved straight to your downloads.' },
      { q: 'Does it keep forms, bookmarks and links?', a: 'Yes. When you compress the file as opened, its form fields, bookmarks, links and attachments stay. A digital signature does not survive any change to a file, so compress before signing rather than after.' },
    ],
    related: [REL.merge, REL.split, REL.edit, REL.topng],
  },

  crop: {
    name: 'Crop PDF',
    slug: '/crop-pdf/',
    wide: true,
    title: 'Crop PDF Pages Free — Trim Margins, No Upload | DocLab',
    description:
      'Crop PDF pages free in your browser: drag a box or type the margins, for one page or all of them. Nothing is uploaded, no account, no watermark.',
    h1: 'Crop PDF',
    lead: `Crop a PDF to trim white margins, cut a scan down to the document, or keep just part of a page. Drag a box over the page or type how much to take off each edge, then crop this page, the pages you select, or every page. Everything happens in your browser, and the file is never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose a PDF; every page appears as a thumbnail.' },
      { name: 'Mark what to keep', text: 'In Crop, drag a box over the page, or type the margins to trim in millimetres or inches. Choose every page, this page, or the selected pages.' },
      { name: 'Crop and download', text: 'Click Crop pages, check the result, then Download PDF. Undo, or Show the whole page again, brings the edges back.' },
    ],
    why: [
      'Drag a box, or type exact margins',
      'Every page, one page, or the pages you select',
      'Works the same on turned and already-cropped pages',
      'Show the whole page again at any time',
      'Nothing is uploaded — your file stays on your device',
      'Free with no account and no watermark',
    ],
    privacy: `Cropping happens on your own device. The PDF is opened in your browser, the new page edges are set there, and the result is saved straight to your downloads, with no upload and no server involved. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source so you can check it.`,
    faqs: [
      { q: 'Does cropping delete the part I cut off?', a: 'No. Cropping sets the edges a reader shows, so the trimmed part is hidden, not deleted, and Show the whole page again brings it back. To remove private information from a file you share, use Redact PDF instead.' },
      { q: 'Can I crop all pages at once?', a: 'Yes. Crop every page is the default: the same margins come off each page. You can also crop only the page that is open, or the pages you select in the thumbnail list.' },
      { q: 'Will cropping make the file smaller?', a: 'Not much, because the trimmed parts stay in the file. To make a PDF smaller, use Compress PDF.' },
      { q: 'Is my file uploaded?', a: 'No. Cropping happens in your browser, and the result is saved straight to your downloads.' },
      { q: 'Can I change the page size instead?', a: 'Cropping makes the page as shown smaller, which most readers and printers treat as the new page size. Adding margins to make a page larger is not possible with this tool.' },
    ],
    related: [REL.rotate, REL.compress, REL.split, REL.edit],
  },

  compare: {
    name: 'Compare PDF',
    slug: '/compare-pdf/',
    wide: true,
    title: 'Compare PDF Files Free — Find Text Differences, No Upload | DocLab',
    description:
      'Compare two PDFs free: every added, removed or changed word, listed and marked on the pages side by side. Runs in your browser; nothing is uploaded.',
    h1: 'Compare PDF Files',
    lead: `Compare two versions of a PDF to see exactly what changed in the text. Choose the original and the changed version, and DocLab lists every added, removed and replaced word with its page, and marks it on the two pages side by side. Both files are compared in your browser and never uploaded, which matters for contracts and other confidential drafts.`,
    steps: [
      { name: 'Choose both files', text: 'Drop or choose the original PDF on the left and the changed version on the right. You can also drop both at once.' },
      { name: 'Go through the changes', text: 'DocLab lists every difference. Previous and Next step through them, showing each one marked on both pages: red for removed or replaced words, green for added ones.' },
      { name: 'Keep a record', text: 'Download the list of changes as a text file, with the page numbers and the old and new words for each one.' },
    ],
    why: [
      'Every added, removed and replaced word, with its page',
      'Changes marked on the two pages side by side',
      'Follows text that moved to another page',
      'A list of changes you can download',
      'Nothing is uploaded — confidential drafts stay on your device',
      'Free with no account and no limits',
    ],
    privacy: `Both PDFs are read and compared inside your browser. The files are opened on your own device, their words are matched there, and nothing is sent to a server, so contracts, offers and policies under negotiation stay private. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source so you can check it.`,
    faqs: [
      { q: 'What does it compare?', a: 'The words of the two files, in reading order. It finds words that were added, removed or replaced, even when the text moved to another page. It does not compare pictures, colours or layout, so a moved picture or a changed font is not reported.' },
      { q: 'Can it compare scanned PDFs?', a: 'Not directly: scans are pictures of text, so they have no words to compare. Make both files searchable with OCR PDF first, then compare the searchable copies.' },
      { q: 'Are my files uploaded?', a: 'No. Both files are compared in your browser, on your device. That is why DocLab is safe for confidential drafts.' },
      { q: 'Does it ignore differences that do not matter?', a: 'It treats curly and straight quotes, different dashes and ligatures such as "ﬁ" as the same, and ignores spacing and line breaks. Every other change to a word, including capital letters and punctuation, is reported.' },
      { q: 'Can I save the result?', a: 'Yes. Download the list of changes saves a plain text file with every change, its pages, and the old and new wording.' },
    ],
    related: [REL.totext, REL.ocr, REL.merge, REL.edit],
  },

  ocr: {
    name: 'OCR PDF',
    slug: '/ocr-pdf/',
    wide: true,
    title: 'OCR PDF Free — Make Scanned PDFs Searchable, No Upload | DocLab',
    description:
      'Make a scanned PDF searchable free: OCR reads the text in your browser and adds it under the page, in 11 languages. Nothing is uploaded; no account.',
    h1: 'OCR PDF: Make a Scanned PDF Searchable',
    lead: `OCR, or optical character recognition, reads the text in a scanned PDF so you can search it, select it and copy it. DocLab reads each scanned page in your browser and lays the text, invisible, over the page, so the pages look exactly the same. It reads 11 languages. Your file is read on your device and never uploaded.`,
    steps: [
      { name: 'Open your scanned PDF', text: 'Drag in or choose a PDF; every page appears as a thumbnail. Turn any sideways pages upright with Rotate first.' },
      { name: 'Choose the language', text: 'In OCR, pick the language the text is written in, and every page or only the selected ones. Pages that already have text are left as they are.' },
      { name: 'Make it searchable', text: 'Click Make searchable and download. DocLab reads each page and saves a copy you can search, select and copy from.' },
    ],
    why: [
      'Text you can search, select and copy, on pages that look the same',
      '11 languages, including Chinese, Japanese, Arabic and Hindi',
      'Pages that already have text are left alone',
      'Works offline after the first use',
      'Nothing is uploaded — scans of IDs and contracts stay on your device',
      'Free with no account, no page limit and no watermark',
    ],
    privacy: `The text is read on your own device. DocLab's text reader, the open-source Tesseract engine, runs inside your browser: the first time you use it, your browser downloads it from this site, about 4 MB plus the language, and keeps a copy for next time. Your PDF itself is never sent anywhere. A strict Content Security Policy stops the page from connecting to other websites, and the code is open source so you can check it.`,
    faqs: [
      { q: 'What does OCR do to my PDF?', a: 'It adds the words it reads as invisible text over each scanned page, exactly where they appear in the picture. The pages look the same, but you can now search, select and copy the text, and tools such as PDF to text and Compare PDF can read it.' },
      { q: 'How accurate is it?', a: 'Clean printed text at a normal size is usually read very well. Blurry or skewed scans, very small print, unusual fonts and text inside photos are read less well, and handwriting is not read. Check important names and numbers against the page.' },
      { q: 'Which languages can it read?', a: 'English, Spanish, French, German, Portuguese, Italian, Russian, Simplified Chinese, Japanese, Arabic and Hindi. Pick the language the page is written in; each one downloads once, 1 to 3 MB.' },
      { q: 'Is my file uploaded?', a: 'No. The text is read in your browser, on your device. Only the text reader and the language are downloaded from this site, never your document.' },
      { q: 'Why does it take a while?', a: 'Reading text is real work: usually a few seconds per page, longer on phones and for crowded pages. On computers with spare processor cores, DocLab reads several pages at once, and you can stop at any time.' },
    ],
    related: [REL.totext, REL.redact, REL.compare, REL.edit],
  },

  redact: {
    name: 'Redact PDF',
    slug: '/redact-pdf/',
    wide: true,
    title: 'Redact PDF Free — Black Out Text for Good, No Upload | DocLab',
    description:
      'Redact a PDF free in your browser: black out names, numbers and pictures for good, by hand or by search. Nothing is uploaded; no account needed.',
    h1: 'Redact PDF',
    lead: `Redact a PDF to black out names, numbers, signatures or pictures so they can't be read, copied or recovered. Drag over what to hide, or find words to mark them on every page. DocLab turns each marked page into a picture with the marks painted in, so nothing stays underneath, and removes the file's hidden data too. Your file is redacted on your device and never uploaded.`,
    steps: [
      { name: 'Open your PDF', text: 'Drag in or choose a PDF; every page appears as a thumbnail.' },
      { name: 'Mark what to hide', text: 'In Redact, drag a box over anything on the page, or type a name or number in Find words and mark every match. Each mark has a ✕ to remove it.' },
      { name: 'Redact and download', text: 'Click Redact marked pages, check the pages, then Download PDF. Undo brings the original back if you change your mind.' },
    ],
    why: [
      'Real redaction: nothing is left under the black boxes',
      'Find words to mark every match at once',
      'Removes hidden data: properties, attachments and scripts',
      'Redacted pages stay searchable, thanks to OCR',
      'Nothing is uploaded — sensitive files stay on your device',
      'Free with no account, no watermark and no limits',
    ],
    privacy: `Redaction happens on your own device. The PDF is opened in your browser, the marked pages are redrawn there with the marks painted in, and the result is saved straight to your downloads. Nothing is uploaded, which matters most for exactly the documents people redact. A strict Content Security Policy also stops the page from connecting to other websites, the tool works offline once loaded, and the code is open source so you can check it.`,
    faqs: [
      { q: 'Is this real redaction, or just a black box on top?', a: 'Real redaction. A black box drawn on top leaves the text underneath, where anyone can copy it out. DocLab replaces each marked page with a picture of itself with the marks painted in, so text, pictures and anything hidden under the marks are gone from the file. Before showing the result, it checks that nothing can still be read under a mark.' },
      { q: 'What happens to the rest of a redacted page?', a: 'It looks the same, but it becomes a picture. With Keep the rest of each page searchable on, DocLab reads its text back with OCR, so you can still search and copy what was not redacted. Pages without marks are not changed.' },
      { q: 'What hidden data does it remove?', a: 'The document properties, such as title and author, its XMP metadata, attachments, scripts, accessibility tags and data private to the app that made it, plus the form fields and comments on redacted pages. Bookmarks stay, so check their titles too.' },
      { q: 'Can I redact every mention of a name?', a: 'Yes. Type it in Find words and click Mark every match to mark it on every page. After redacting, DocLab checks that the name can no longer be read anywhere in the file, and changes nothing if it can. Scanned pages have no text to search: mark them by hand, or make them searchable with OCR PDF first.' },
      { q: 'Is my file uploaded?', a: 'No. Everything happens in your browser, and the redacted file is saved straight to your downloads.' },
    ],
    related: [REL.ocr, REL.protect, REL.crop, REL.edit],
  },
};
