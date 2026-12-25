---
title: "How to Redact a PDF Properly (Why a Black Box Isn't Enough)"
description: "Most failed redactions are black boxes drawn over text that is still there. How real redaction works, what hidden data to remove, and how to check it."
tool: "/redact-pdf/"
toolLabel: "Redact a PDF"
readMins: 5
pubDate: 2026-12-18
---
Redacting a PDF means removing information so that nobody who gets the file can read it: a name in a witness statement, an account number on a statement, a salary in a contract. It sounds simple, and that is exactly why it goes wrong so often. Court filings, government reports and company documents have all been published with redactions that anyone could undo in seconds, because the black boxes were drawn on top of text that was still in the file. This guide explains what proper redaction involves and how to do it without uploading the document anywhere.

## Why a black box on top doesn't work

A PDF page is built in layers. The text is stored as characters with positions, and a black rectangle drawn over it is just one more shape on top. A reader shows the rectangle, but the characters underneath are untouched. Select the area and copy, use the reader's search, or run the file through any text extraction tool, and the "hidden" words come straight back.

The same is true of the common shortcuts:

- **Highlighting in black** in a PDF reader adds an annotation over the text. The text stays.
- **Covering text with a shape or image** in an editor only stacks something on top.
- **Changing the text colour to white** hides it from the eye but not from search or copy.
- **Cropping the page** sets the edges a reader shows. What is outside them stays in the file, and anyone can uncrop it.

Real redaction has to remove the information itself, not hide it.

## What real redaction does

There are two ways to remove content for good. The first is to edit the page's drawing instructions: delete the characters under the box, and erase the part of any picture beneath it. This keeps the rest of the page as sharp text, but it is hard to get completely right, because text, pictures and drawings can be stored in many ways.

The second is to rebuild the page as a picture: draw the page exactly as it looks, paint the boxes in, and replace the page with that picture. Nothing from the old page survives, because there is no old page any more, only pixels, and the painted-over pixels are simply black. The cost is that the page is no longer text. OCR (optical character recognition) solves that: it reads the rest of the page back so it can still be searched and copied, without the redacted words, because those are now black pixels.

[DocLab's Redact PDF](/redact-pdf/) uses the second method, with OCR, because it is the one that can be proven: whatever was under a mark is gone, and so is anything hidden elsewhere on that page, such as white text, form values or comments.

## Don't forget the hidden data

A redacted page is only half the job. PDFs carry information that no page shows:

- **Document properties**: the title, author and subject, which often name the person or the matter.
- **XMP metadata**: a second copy of the properties, and sometimes the history of the file.
- **Attachments**: files embedded in the PDF, which can include the unredacted original.
- **Photos**: a photo can hold the place where it was taken, the time, the camera and its owner's name.
- **Leftovers**: many programs only take a deleted page off the list of pages. Its text, its pictures and the answers typed on it can still be in the file.
- **Form fields**: values typed into a form, stored apart from what the page shows.
- **Comments and scripts**: notes, replies and small programs that travel with the file.
- **Bookmarks**: their titles can repeat exactly what you removed.

DocLab removes the properties, metadata, attachments, scripts, leftovers and the hidden notes in photos from every redacted file, along with the form fields and comments on redacted pages. On the other pages, comments stay, with the names of the people who wrote them: [Remove PDF Metadata](/remove-pdf-metadata/) takes those names off, and shows what else a file says. Bookmarks are kept so the document stays easy to navigate. Words you searched for are blacked out in their titles; read the rest before you share. [Another guide](/guides/what-pdf-metadata-says-about-you/) explains hidden data in more detail.

## How to redact a PDF in your browser

1. Open [Redact PDF](/redact-pdf/) and drop your file onto the page. It opens in your browser; nothing is uploaded.
2. Drag a box over anything you want to hide: text, a signature, a photo.
3. To hide every mention of something, type it in **Find words** and click **Mark every match**. Every place it appears is marked on every page, also in form answers, typed comments and stamps. Redacting takes it out where no mark can go, too: in the text of a note, the address behind a link or the title of a bookmark.
4. Leave **Keep the rest of each page searchable** on, and pick the language of the text.
5. Click **Redact marked pages**. Check the pages, then download.

## Check before you share

Before DocLab shows the redacted pages, it checks its own work: it makes sure that every mark is black, that nothing can be read under it, and that a phrase you marked with **Find words**, with all its marks kept, can't be read on any page. If either check fails, it changes nothing and tells you where the problem is.

It is still worth a final look yourself. Open the downloaded file, search for the names and numbers you removed, and try selecting the black boxes. In a properly redacted file, the search finds nothing and there is nothing to select.

## Why it matters where the file goes

The documents people redact are, by definition, the sensitive ones. An online redaction service that uploads the file sees the unredacted version, along with everything you meant to hide. DocLab never sees your file at all: the page is redrawn, painted and read back inside your own browser, and the result goes straight to your downloads.
