---
layout: ../layouts/Prose.astro
title: "Accessibility statement — DocLab"
description: "How accessible DocLab's free PDF tools are: what works with a keyboard and screen readers, the gaps we know of, and how to report a problem."
---

# Accessibility statement

**Last updated:** 2026-12-18

DocLab's web tools aim to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA. This page says what works today, what does not yet, and how to tell us about a problem. We publish the gaps too, because you should know them before you rely on a tool.

## What works

- **Keyboard.** Every tool can be used with the keyboard, apart from drawing by hand (see the gaps below). Buttons, menus, file pickers, tool panels and dialogs are all reachable with Tab, and Escape closes panels and dialogs.
- **The editor's page list** works as a list box. Tab reaches the page that is open; the arrow keys go from page to page; Space selects or deselects a page; Shift with an arrow selects a range; Alt with an arrow moves the page; Delete deletes the selected pages; Ctrl+Z undoes and Ctrl+Y redoes. Selection and moves are announced to screen readers. To go straight to a page, type its number in the box under the page and press Enter.
- **Signatures and typed text without a mouse.** In Sign, "Put it in the middle of this page" places your signature; in Annotate, "Type text in the middle of the page" opens a text field. Then the arrow keys move it (hold Shift to move further) and Delete removes it. With typed text selected, Enter lets you change its words.
- **Merge** files are put in order with each file's arrow buttons as well as by dragging.
- **Redaction without drawing.** In Redact, Find words marks every place a name or number appears, on every page.
- **Crop without drawing.** The margins to trim can be typed.
- **Messages** are announced to screen readers as they appear, and long jobs such as OCR and redaction can be stopped.
- **Touch screens:** buttons are at least 44 pixels tall, and on phones tool options open in view at the bottom of the screen.
- **Motion:** animations are turned off when your device asks for reduced motion.

## Known gaps

- **Drawing needs a pointer.** The pen, box, line and highlight tools, and dragging boxes for crop and redaction, need a mouse, pen or finger. The keyboard routes above cover signatures, text, cropping and redaction.
- **Page previews are pictures.** Screen readers hear the page number, not what is on the page. PDF to text and OCR PDF give you the words.
- **Contrast.** Some borders around fields and buttons are fainter than the 3:1 contrast WCAG asks for, and there is no light theme yet.
- **The PDFs DocLab makes are not tagged** for accessibility, and text added by OCR is not tagged either. Tags a file already has are kept when its pages are not deleted.
- **Language.** The interface is in English only.

## Tell us about a problem

If something on DocLab is hard or impossible to use, please [report it on GitHub](https://github.com/alij1991/doclab-web/issues). Say which page you were on, what you were trying to do, and which browser and assistive technology you use. We read every report.

This statement was prepared in December 2026 by reviewing the site against WCAG 2.2 and testing it with a keyboard. It has not been audited by an outside organisation.
