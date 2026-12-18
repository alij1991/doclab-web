---
title: "How to Make a Scanned PDF Searchable with Free OCR (No Upload)"
description: "Why scanned PDFs can't be searched, how OCR adds a hidden text layer that keeps the page looking the same, and how to do it free in your browser."
tool: "/ocr-pdf/"
toolLabel: "Make a PDF searchable"
readMins: 5
pubDate: 2026-12-18
---
You scan a contract, a receipt or an old letter to PDF, and later try to find a word in it. The search comes back empty, and you can't select or copy a single line. That is because a scanned PDF is a photograph of the paper: it shows text, but it contains none. OCR, short for optical character recognition, fixes that by reading the text in the picture and adding it to the file. This guide explains how that works, what to expect from it, and how to do it in your browser without uploading the scan.

## Why a scanned PDF has no text

A PDF made by a word processor stores the text as characters, along with the font and the position of each one. That is what search, copy and screen readers use. A scanner or a phone camera does something different: it takes a picture of the page and wraps it in a PDF. Every letter you see is just a pattern of pixels. To a computer, the page holds no more text than a holiday photo.

## What OCR adds to the page

OCR looks at the picture, finds the lines of text, and works out which letters the shapes are. The good kind of OCR for PDFs then does something subtle: it writes the words it read into the page as invisible text, each one placed exactly over its picture.

The result looks exactly like the scan, because the visible page is still the picture. But search now finds words, highlighting a sentence selects the right characters, copy gives you the text, and tools such as [PDF to text](/pdf-to-text/) or [Compare PDF](/compare-pdf/) can read the file. This is why it is often called a searchable PDF.

## How to make a scanned PDF searchable in your browser

1. Open [OCR PDF](/ocr-pdf/) and drop your scanned PDF onto the page. It opens in your browser; nothing is uploaded.
2. If any pages are sideways, select them and use **Rotate** first: OCR reads upright text.
3. Pick the language the text is written in. DocLab reads English, Spanish, French, German, Portuguese, Italian, Russian, Simplified Chinese, Japanese, Arabic and Hindi.
4. Click **Make searchable and download**.

The first time, your browser downloads the text reader, about 4 MB, and the language, 1 to 3 MB. It keeps them, so the next time OCR starts straight away, even offline. Pages that already have text are left as they are, so a file that is half scanned and half typed only has its scanned pages read.

## How accurate is it?

On a clean scan of printed text, OCR is very accurate. What helps most:

- **Resolution.** 300 dpi is the sweet spot for scanning documents. DocLab reads every page at 300 dpi whatever the scan was made at, but it can't add detail a blurry scan never had.
- **Straight, upright pages.** Small tilts are fine; sideways or upside-down pages are not.
- **Contrast.** Dark text on light paper reads best. Faded print, coloured backgrounds and shadows from a phone camera make it harder.
- **Ordinary type.** Body text in common fonts reads best. Very small print, decorative fonts and text inside photos read less well.

Handwriting is not read. And like any OCR, it can misread a character now and then, so check names, amounts and account numbers against the page before you rely on them.

## Why reading it in the browser matters

Most OCR websites upload your scan, read it on their servers and send the result back. Scans tend to be the documents people would least like to share: IDs, bank statements, medical letters, signed contracts. DocLab's OCR runs inside your browser with the open-source Tesseract engine. Your PDF never leaves your device; only the text reader itself is downloaded, from DocLab's own site.

Once the text is in, you can do more with the file: [compress it](/compress-pdf/) for email, [redact](/redact-pdf/) a name or number for good, or save its text with [PDF to text](/pdf-to-text/).
