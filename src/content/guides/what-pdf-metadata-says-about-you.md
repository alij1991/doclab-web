---
title: "PDF Metadata: What It Says About You and How to Remove It"
description: "A PDF can name you, its programs and the place a photo was taken. How to see this metadata with programs you already have, and how to send a clean copy."
tool: "/remove-pdf-metadata/"
toolLabel: "See and clean a PDF"
readMins: 5
pubDate: 2026-12-25
---
You send a PDF to a landlord, a customer or a newspaper, and you have read its pages twice. The file says more than its pages do. It can name you as the author, tell when you made it and with which program, and, if there is a photo in it, where you were standing when you took it. This is called metadata, and reading it takes no skill: a few clicks in Chrome show the first part of it.

Often that is harmless. It matters when you complain without giving your name, when an offer started as a copy of another customer's offer, or when you publish a file for everyone.

## What can be inside

- **Your name.** Word and many other programs write the name from your account into the file as its author.
- **The title.** It often comes from the older document that a file was based on. Chrome shows it at the top of the window in place of the file's name, so "Draft for the other customer" can be the first thing people read.
- **Dates and programs.** When the file was made and last changed, often with the time zone, and the name and version of the program.
- **Where a photo was taken.** A phone can save the place in every photo, with the time and the model of the phone. Some cameras add their serial number and the owner's name. All of this can go into the PDF with the photo.
- **Names on comments,** with the date and time of each one.
- **Folders on your computer,** such as C:\Users\Anna\Divorce\letter.docx, in links and in descriptions of pictures.
- **Earlier versions and leftovers.** Some programs add their changes at the end and leave the old content where it was. A page that was taken out can still be in the file, with its pictures and the answers typed on it.
- **Attached files,** and parts of a page that were cropped off or switched off.

Professionals forget this too. In 2021, two researchers at Inria in France looked at 39,664 PDFs that 75 security agencies had published. [Their study](https://arxiv.org/abs/2103.02707) found an author's name in a third of the files and folders from somebody's computer in 1,814. Only 7 of the agencies cleaned any of their files.

## See what a file says

Programs you already have show the properties, which are the title, the author, the programs and the dates:

| Program | Where to look |
|---|---|
| Chrome | The three dots in the bar above the PDF, then **Document properties** |
| Firefox | The double arrow at the right end of the bar above the PDF, then **Document Properties** |
| Adobe Acrobat Reader | Press Ctrl+D, or Cmd+D on a Mac |
| Preview on a Mac | The **Info** button in the toolbar |

That is only part of it. We made a PDF with a bit of everything from the list above. Chrome's **Document properties** showed the title, the author and the dates, and nothing about the photo's place, the names on the comments, the folders or the attached files.

[Remove PDF Metadata](/remove-pdf-metadata/) lists all of these. Open the file and read; nothing is changed by looking.

## Send a clean copy

1. Open [Remove PDF Metadata](/remove-pdf-metadata/) and drop your PDF onto the page. It is read in your browser and never uploaded.
2. Look through **Properties**, and below them everything else that was found, each with a box.
3. Untick what should stay in the file. Attached files and scripts are unticked at first, because some invoices and forms need them.
4. If the file should have a title or an author, choose **Change them** and type your own. A PDF for the public should have a title, because screen readers read it out.
5. Click **Download clean copy**. DocLab checks the copy before it saves it. Your own file stays as it was.

The pages look the same, and pictures are not compressed again. Bookmarks, form fields and links to websites keep working. A digital signature does not survive, because any change to a file breaks it.

If you pay for Adobe Acrobat Pro, its **Sanitize document** does the same kind of job. The free Reader can't.

## Printing to PDF doesn't clean a file

A common tip is to print the file to a new PDF. That drops the old properties and writes new ones, and those can say more than before. We tried it on Windows 11:

- **Microsoft Print to PDF** wrote the full name of the Windows account into the file as its author. A photo that we printed from a small test program still had its place, its camera and the serial number in it.
- **Save as PDF in Chrome** wrote the title of the page, the time, the version of the browser, and that it runs on Windows.

So look at the new file as well, before you send it.

## Put less in to begin with

- **Word on Windows:** choose **File**, **Info**, **Check for Issues**, **Inspect Document**, and remove the document properties and personal information it finds. Do this in a copy. Or leave the properties out of the PDF: when you save as PDF, open **Options** and untick **Document properties**.
- **Photos on an iPhone:** when you share a photo, tap **Options** at the top and turn off **Location**. To stop saving places at all, go to **Settings**, **Privacy & Security**, **Location Services**, **Camera**, and choose **Never**.
- **Photos on Android:** the camera app's settings have a switch for the location. Its name differs from phone to phone.

## What a clean copy can't hide

- **What the pages show.** A name in the text, a face, or a street sign in a photo stays. Use [Redact PDF](/redact-pdf/) for that, and read [how to redact properly](/guides/how-to-redact-a-pdf-properly/) first.
- **Cropped parts and switched-off layers.** They stay in the copy, and the list tells you when a file has any. Redact PDF takes them out of each page you mark.
- **The file's name.** You send it along, so read it once more.
- **How you send it.** An email says who it is from.
- **Marks made to tell copies apart.** Someone who hands out a secret paper can change a word or a space in each copy, to find out later who passed it on. No tool can promise to find those.

## And DocLab itself?

DocLab signs its work like other programs do: a file you edit here says "DocLab Web" and the date of the change. A clean copy says neither.

Until 25 December 2026, DocLab also left the place, the camera and the names in JPG photos that you put into a PDF, unless you used scan clean-up. That is fixed. If it matters for a file you made before, clean it with the tool above.
