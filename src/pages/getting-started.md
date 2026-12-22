---
layout: ../layouts/Prose.astro
title: "Getting Started with DocLab (Desktop App)"
description: "A quick guide to opening, annotating, organizing, and saving PDFs in the DocLab desktop app — everything runs on your device."
---

# Getting Started with the DocLab Desktop App

**Last updated:** 2026-12-22, for version 0.1.1

This guide covers the **Windows desktop app**, free on the
[Microsoft Store](https://apps.microsoft.com/detail/9MV6R84RVKCZ?cid=doclab-web-guide). (For quick edits with no
install, use the [free web tools](/edit-pdf/); [the app's page](/desktop/) says which one suits which job.)
Everything happens on your device — nothing is uploaded.

**Before you start:** when version 0.1.1 saves a file, it removes the file's bookmarks, form fields and links between
pages. Save with **Save As** and keep your original. The app's page lists all the
[known problems](/desktop/#known-problems).

## 1. Open a PDF

- Click **Pick PDF…** on the welcome screen, **or**
- **Drag a PDF** anywhere onto the window.
- Drop **two or more** files to combine them, or drop **images** to turn them into a searchable PDF.

Recently-opened files appear on the welcome screen and under **File → Open Recent**.

## 2. Find your way around

- **Top menus** group everything: *File, Edit, View, Page, Annotate, Help*.
- **Bottom toolbar** keeps your most-used actions a click away.
- **Command palette** — press **Ctrl / Cmd + K** and type to run any action instantly.
- **All shortcuts** — press **Ctrl + /** for the full list.

## 3. Annotate

Open the **Annotate** menu (or use the toolbar) and pick a tool:

- **Markup** — Highlight, Underline, Strikethrough, Squiggly. Drag across text and it snaps neatly to the words.
- **Notes & text** — Sticky notes, text boxes, and callouts.
- **Draw** — Rectangle, oval, line, arrow, and free-hand ink, in your own colors and stroke width.

Click an annotation to move, resize, recolor, or delete it. **Ctrl + Z** undoes anything.

To replace words that are already in the PDF, press **Ctrl + H** (Find & Replace). It covers the old words with white
and writes the new ones on top, in black. The old words stay in the file, so don't use it to hide anything.

## 4. Organize pages

From the **Page** menu (or the Pages sidebar):

- **Arrange** — rotate, delete, insert, duplicate, or extract pages.
- **Stamp** — add watermarks or headers & footers. This version saves them in solid black.
- **Layout** — crop or resize.

Drag thumbnails in the Pages sidebar to reorder.

## 5. Make a scan searchable (OCR)

Got a scanned PDF or an image? **Page → Recognize Text (OCR)** — or the
**Image → PDF** action on the welcome screen — adds a searchable text layer so you
can **Ctrl + F**, select, and copy. It reads English with the text recognition
built into Windows: no setup, no internet. For other languages, use
[OCR PDF](/ocr-pdf/) on the web.

## 6. Remove private details

For now, use [Redact PDF](/redact-pdf/) on the web for this. The app has a Redact
tool in the **Annotate** menu, but in version 0.1.1 it can leave text in the file
under the box: text inside graphics, comments, links and form fields.

## 7. Save

- **Ctrl + S** saves; **Save As** writes a copy.
- Saves are **atomic**: if your computer is interrupted mid-save, your original file is left untouched.

## Handy extras

- **Tabs** — open several PDFs at once. **Ctrl + T** for a new tab, **Ctrl + 1…9** to jump between them.
- **Combine** — *File → Combine PDFs* (or drop multiple files) merges them into one.
- **Compare** — *File → Compare* shows two PDFs side by side and marks where their pages look different. To list the
  words that changed, use [Compare PDF](/compare-pdf/) on the web.

---

Need a hand? **[File an issue](https://github.com/alij1991/doclab-website/issues)** or use **Help → Report an Issue** inside the app.
