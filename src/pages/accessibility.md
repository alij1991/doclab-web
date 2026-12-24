---
layout: ../layouts/Prose.astro
title: "Accessibility statement — DocLab"
description: "How accessible DocLab's free PDF tools are: what works with a keyboard and screen readers, the gaps we know of, and how to report a problem."
---

# Accessibility statement

**Last updated:** 2026-12-24

DocLab's web tools aim to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA. This page says what works today, what does not yet, and how to tell us about a problem. We publish the gaps too, because you should know them before you rely on a tool.

## What works

- **Keyboard.** Every tool can be used with the keyboard, apart from drawing by hand (see the gaps below). Buttons, menus, file pickers, tool panels and dialogs are all reachable with Tab, and Escape closes panels and dialogs.
- **The editor's page list** works as a list box. Tab reaches the page that is open; the arrow keys go from page to page; Space selects or deselects a page; Shift with an arrow selects a range; Alt with an arrow moves the page; Delete deletes the selected pages; Ctrl+Z undoes and Ctrl+Y redoes. Selection and moves are announced to screen readers. To go straight to a page, type its number in the page box and press Enter.
- **Reading in the editor.** Page Down, Page Up, Space and the arrow keys scroll the open page, and at its end go on to the next one. Home and End open the first and the last page.
- **Signatures and typed text without a mouse.** In Sign, "Put it in the middle of this page" places your signature; in Annotate, "Type text in the middle of the page" opens a text field. Then the arrow keys move it (hold Shift to move further) and Delete removes it. With typed text selected, Enter lets you change its words.
- **Merge** files are put in order with each file's arrow buttons as well as by dragging.
- **Redaction without drawing.** In Redact, Find words marks every place a name or number appears, on every page.
- **Crop without drawing.** The margins to trim can be typed.
- **Messages** are announced to screen readers as they appear, and long jobs such as OCR and redaction can be stopped.
- **Light or dark.** DocLab follows your device's setting. In both, text has a contrast of at least 4.5:1, and the edges of fields, focus rings and selection marks at least 3:1. A test checks these colours whenever the site changes.
- **Windows contrast themes.** With a contrast theme on, DocLab uses the theme's colours, and shows the open page, the selected pages, the chosen tool and keyboard focus with outlines in them. What is drawn over a page, such as redaction marks and form fields, keeps its own colours, and so do the colour swatches.
- **Touch screens:** everything that takes a tap, links included, is at least 44 pixels tall. On phones the editor's tools are in a row at the bottom of the screen, and a tool's options open in the same place. Select pages puts a box on every page, and a tap ticks or unticks it. Two fingers zoom the page; the − and + buttons do the same with one. A swipe to the side turns the page, and so do the arrow buttons beside its number.
- **Motion:** animations are turned off when your device asks for reduced motion.

## Known gaps

- **Drawing needs a pointer.** The pen, box, line and highlight tools, and dragging boxes for crop and redaction, need a mouse, pen or finger. The keyboard routes above cover signatures, text, cropping and redaction.
- **Page previews are pictures.** Screen readers hear the page number, not what is on the page. PDF to text and OCR PDF give you the words.
- **The PDFs DocLab makes are not tagged** for accessibility, and text added by OCR is not tagged either. Tags a file already has are kept when its pages are not deleted.
- **Language.** The home page and the tools are in English, Spanish and Brazilian Portuguese. The Spanish and Portuguese were translated with AI and can contain mistakes. This statement, the guides and the other long pages are in English only.

## Tell us about a problem

If something on DocLab is hard or impossible to use, please [report it on GitHub](https://github.com/alij1991/doclab-web/issues). Say which page you were on, what you were trying to do, and which browser and assistive technology you use. We read every report.

This statement was prepared in December 2026 by reviewing the site against WCAG 2.2, testing it with a keyboard and checking its colours with the test described above. It has not been audited by an outside organisation.
