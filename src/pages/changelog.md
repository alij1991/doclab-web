---
layout: ../layouts/Prose.astro
title: "What's new in DocLab: web tools and desktop app"
description: "New tools and improvements on doc-lab.net, newest first: OCR, redaction, compression, comparison, forms, passwords, offline use and more languages."
---

# What's new

Changes to the free tools on doc-lab.net, and new versions of the [desktop app](/desktop/), newest first. Every change
to the tools is also in the [public code](https://github.com/alij1991/doclab-web/commits/main), line by line.

To hear about changes, add the address of [this page's feed](/feed.xml) to a feed reader.

## 25 December 2026

- **Compress to the size a form allows.** [Compress PDF](/compress-pdf/) has a new choice, **To fit a limit**: pick
  100 KB, 200 KB, 1 MB or a size of your own, and DocLab makes the file fit with as little loss as it can. It warns you
  when small print may have become hard to read. When the limit can't be reached, it says how small the file can get and
  saves nothing.
- **Scans in black and white.** Compress PDF can turn scanned pages black and white, as an office scanner does. Printed
  text stays sharp, and the pages take about a third of the space. The pages that [Images to PDF](/jpg-to-pdf/) makes
  black and white are now half as large as before.
- **Your own signature, from a photo.** Sign on white paper, take a photo, and choose it in [Sign PDF](/sign-pdf/). Only
  the ink goes onto your document, without the paper, its shadows or its lines. A signature you put on every page is now
  stored once, so the file hardly grows.
- **Dark headings and coloured boxes.** When a photo of a page had a dark heading or a coloured box, scan clean-up could
  leave blotches on it, and white words there could disappear. Both now look as they do on paper.
- **Two guides.** A new one shows [how to get a PDF under 100 KB, 200 KB or 1 MB](/guides/compress-pdf-to-a-size-limit/),
  with the limits of common forms. The one on [signing a PDF](/guides/sign-pdf-online-free/) now covers the iPhone,
  Android, the Mac, Windows and the Chromebook.
- **Redact PDF left some things behind.** We tried [Redact PDF](/redact-pdf/) on many more kinds of files. Some still held
  what had been redacted, where no page shows it: pictures from a redacted page, when the program that made the PDF keeps
  one list of pictures for all pages, answers that a form adds up, descriptions of pictures, or a file pinned to a page.
  Someone who searched through the file could have found them. All of this is gone from the file now. If you shared a PDF
  that you redacted with DocLab, redact the original again and replace it.
- **Redact finds a name in more places.** **Find words** now marks it in form answers, typed comments, stamps and buttons
  too. Redacting takes it out where no mark can go: in the text of a note, the address behind a link or the title of a
  bookmark. And before DocLab shows you the result, it looks whether every mark is really black.
- **The wrong page, in some damaged files.** When a PDF lacked a label that each page should have, DocLab could count the
  pages differently from what it showed you, and a tool changed the page next to the one you picked, Redact PDF included.
  Now every tool changes the page you see.
- **See what a PDF gives away.** [Remove PDF Metadata](/remove-pdf-metadata/) lists what a file says beside its pages:
  its author, the programs and dates, where its photos were taken, the names on comments, folders from a computer, even
  a deleted page that is still inside. Remove it all, or write your own title and author, and download a clean copy whose
  pages look the same. In the editor it is called **Hidden data**.
- **Photos gave away where they were taken.** A phone or camera can write notes into a JPG photo: the place, the time, the
  camera, sometimes a name. Until now, these notes stayed in the PDF when you used the photo in
  [Images to PDF](/jpg-to-pdf/) without scan clean-up, or added it in the editor. [Redact PDF](/redact-pdf/) left them in
  the photos on pages you hadn't marked. DocLab never got to see them, but anyone you sent the PDF to could read them. All
  of these now take the notes out, and so does [Compress PDF](/compress-pdf/). If it matters for a PDF you made before,
  clean it with Remove PDF Metadata.
- **A new guide** explains [what a PDF says about you](/guides/what-pdf-metadata-says-about-you/), and why printing it to a
  new PDF doesn't help.

## 24 December 2026

- **Your document comes first.** A PDF you open in the editor now takes most of the window, large enough to read. Before,
  it sat small in the middle. The same goes for the tools that work in the editor, such as [Sign PDF](/sign-pdf/) and
  [Redact PDF](/redact-pdf/). The tools stand beside the page, or in a row under it on a phone, and a tool's options open
  in the same place: **All tools** takes you back. Scroll, swipe or press Page Down to go on to the next page. **Whole
  page** fits the page into the window, and **Pages** shows or hides the page list.
- **Long documents.** PDFs with hundreds of pages, and forms with thousands of fields, now open and save several times
  faster. On our computer, a manual of 1,800 pages opens in one second instead of five, and is compressed in one second
  instead of 15. Large scans gain little, because their pictures take most of the time.
- **Five new guides.** How to [add a password](/guides/password-protect-a-pdf/) or
  [remove one](/guides/remove-password-from-pdf/), [fill in a form](/guides/fill-out-a-pdf-form/),
  [compare two files](/guides/compare-two-pdf-files/), and [turn photos of paper into a clean
  PDF](/guides/photos-of-documents-to-pdf/).
- **Photos of paper.** With a shadow over the page or a lamp on one side, scan clean-up could cut off part of the page.
  It now follows the page's edges, even where the paper is as dark as the table.
- **Forms filled in elsewhere.** When another program had filled in a form, its answers could go missing as you split,
  merged or flattened the file. They now stay.
- **Choices in forms.** Yes and No boxes that share a name, and lists that show one word but store another, now save what
  you chose. A few words in a box for several lines are no longer drawn far too large.
- **Hidden parts of a form.** When you flattened a form or took pages out of it, text in hidden boxes could show up on
  the page, and a password box showed the password. An answer you had changed or deleted could stay inside the file, out
  of sight. All of this is fixed. If it matters for a file you made on 24 December or earlier, make it again from the
  original.
- **Hidden layers.** Maps and drawings can have layers that are switched off. When you merged or split such a file, or
  deleted a page, all of them showed in the new file. They now stay hidden. Here too, make older files again from the
  original if it matters.
- **Pictures and fonts.** In some files, taking pages out lost a picture or changed the font of the text. Both now stay
  as they were.

## 23 December 2026

- **Host DocLab yourself.** All the web tools now also come as [a Docker image and a download](/self-host/), for a home
  network, an office or a product of your own. The licence allows all of that.

## 22 December 2026

- **The desktop app, as it is.** [Its page](/desktop/) now says which jobs suit the Windows app, which suit the web
  tools, and what goes wrong in version 0.1.1. If you redacted a file with the app, redact the original again with
  [Redact PDF](/redact-pdf/): the app can leave text under the box.
- **Get the app, on any device.** On a phone, a tablet, a Mac or Linux, the button at the top of each page now installs
  DocLab as an app, or shows you how.
- **When a tool reaches its limit** on Windows, it says so if the desktop app can do the job.
- **A feed of this page** for feed readers, which will also announce a Mac version of the app.
- **Check it yourself.** [A new page](/verify/) shows how to check that DocLab never sends your files anywhere. From
  now on, a real browser also uses every tool before each release, in a test that fails if anything is sent.
- **Spanish and Brazilian Portuguese.** The home page and all 23 tools are now [en español](/es/) and
  [em português](/pt-br/).
- **OCR and download managers.** A download manager on your computer could take over the file OCR needs to read a
  language, and leave OCR waiting for it. The files now have names that such programs leave alone.
- **What DocLab doesn't do.** The [limits page](/limits/) now lists it, so you know before you start.
- A long typed signature is no longer cut off.

## 21 December 2026

- **More alphabets.** Text you type into a PDF can be in Greek, Cyrillic, Chinese, Japanese or Korean, as well as Latin
  letters: comments, form answers, watermarks, headers and footers.
- **Save where you want.** Chrome and Edge on a computer ask where to save each file, starting in the folder you used
  last.
- **Offline use, tested.** Every time the site is built, a test uses the saved copy with the network off. The bottom of
  the page says when DocLab is saved on your device.
- **Big files.** DocLab estimates the memory a file needs before it reads it, and warns you when that is a lot for your
  device. The [sizes we tested](/limits/) are public.

## 20 December 2026

- **A light theme** that follows your device, with stronger contrast in both themes.
- **Phones and tablets.** The editor's toolbar stays in reach, two fingers zoom the page, and Select pages ticks pages
  one by one. After a download, Share hands the file to another app.

## 19 December 2026

- **[Merge](/merge-pdf/)** shows the first page of each file, and takes only the pages you choose.
- **[Split](/split-pdf/)** shows every page, labelled with the file it goes into.
- **Editor.** Redo, changing text you already placed, and adding pages at the start, at the end or in between.
- **Sign** can remember your signature on your device, if you ask it to.

## 18 December 2026

- **Five new tools:** [Compress](/compress-pdf/), [Crop](/crop-pdf/), [Compare](/compare-pdf/), [OCR](/ocr-pdf/) and
  [Redact](/redact-pdf/).
- **Scans from photos.** [Images to PDF](/jpg-to-pdf/) finds the page in a photo of paper, straightens it and whitens
  it.
- **Comments other apps can edit.** Drawings, highlights and text are saved as standard PDF comments, and you can change
  them later.
- **Previews and options** for page numbers, watermarks, headers and footers, and four resolutions for page images.
- **Keyboard.** The whole page list works with the arrow keys, and signatures and text can be placed without a mouse.
- **Install DocLab** as an app, where the browser offers it. A notice tells you when a new version is ready.

## 17 December 2026

- **Six new tools:** [Unlock](/unlock-pdf/), [Protect](/protect-pdf/), [Fill form](/fill-pdf-form/),
  [PDF to text](/pdf-to-text/), [Header and footer](/add-header-footer/) and [Bates numbering](/bates-numbering/).
- **Works offline** after your first visit.
- **Edits keep more of your file:** its forms, bookmarks, attachments and links stay, unless you delete or duplicate
  pages.
- **Scanned pages** that used to show blank now appear, and more kinds of pictures can go into a PDF.
- **Corrected claims.** We checked what this site says about its tools against what they do, and corrected what was
  wrong or promised too much.

## June 2026

- **The first version,** from 13 June: merge, split, rotate, delete and extract pages, and images to PDF.
- **The [editor](/edit-pdf/)** followed a few days later, with page previews, comments, signatures, page numbers,
  watermarks and page images, and then the first [guides](/guides/).
