---
title: "How to Password Protect a PDF for Free (No Upload)"
description: "Add a password to a PDF free, on any computer or phone: what it protects and what it doesn't, how to choose and share it, and why some apps refuse the file."
tool: "/protect-pdf/"
toolLabel: "Protect a PDF"
readMins: 4
pubDate: 2026-12-24
---
A password is the simplest way to make sure that only the right person can read a PDF: a payslip, a medical letter, a contract with bank details in it. The file can then travel by email or lie in a shared folder, and whoever comes across it sees nothing without the password. This guide shows how to add one for free without handing the file to a website first, how to choose a password that holds, and what to do when someone says the right password doesn't work.

## Add a password, step by step

1. Open [Protect PDF](/protect-pdf/) and drop your file onto the page. It opens in your browser; nothing is uploaded.
2. Type a password twice. **Show password** lets you check what you typed.
3. If you like, tick what PDF readers should block: printing, copying, or changes. More on that below.
4. Click **Protect**, then **Download protected PDF**. The new file's name ends in "-protected", and your original stays as it was.
5. Open the new file once and type the password, before you send it or delete anything.

This works in any modern browser on Windows, Mac, Linux and ChromeOS, and on a phone.

## What the password protects, and what it doesn't

**The contents are encrypted.** The text, the pictures and even the title are scrambled with AES-256, the strongest encryption in the PDF standard. Without the password there is nothing to read, whichever program is used.

**A few things still show.** Anyone who has the file can see its name and its size, and with a little technical knowledge how many pages it has. So keep the secret out of the file name: "dismissal-letter-j-smith.pdf" already says too much.

**Blocking printing and copying is only a request.** Adobe Reader and most other programs follow it, and some ignore it. Anyone who can read a page can also take a photo of it. Use those boxes to prevent accidents, and the password to keep people out.

**The reader is free to pass it on.** Someone who knows the password can save a copy without one. Give it only to people who may have the contents.

## Choose a password that holds

A website locks you out after a few wrong tries. A file can't do that: whoever has it can let a program guess for weeks. That is why length matters more than odd characters.

- **Good:** four or five words that have nothing to do with each other. They are easy to type on a phone and easy to read out.
- **Bad:** a name, a date of birth, the invoice number, or a short word with a "1" at the end. Programs try those first.

Save the password in your password manager. DocLab can't recover it, because it never keeps it, and nobody else can open the file without it either. Keep an unprotected original somewhere safe as well.

**Don't send the password along with the file.** An email that holds both protects against nobody who can read that email. Say the password on the phone, or send it as a text message.

## When the right password is refused

Check the capital letters first: "Harbour" and "harbour" are two different passwords.

If that isn't it, the program is the likely reason. Chrome, Edge, Firefox and Adobe Reader open files with AES-256. Some small PDF viewers for Windows don't: they rely on a part of Windows that doesn't know this encryption, and it turns down the right password as if it were wrong. Ask the person to open the file in their browser instead.

## Other free ways that upload nothing

- **On a Mac:** open the file in Preview, choose **File**, then **Export**, then **Permissions**, and tick **Require Password To Open Document**.
- **On an iPhone:** Apple's Preview app has **Lock** among its actions. It changes the file itself, so duplicate the file first.
- **From Word on Windows:** when you save as PDF, open **Options** and tick **Encrypt the document with a password**.

What these have in common with DocLab is that the file stays with you. A website that adds the password on its server has to receive the unprotected document first, which is the very thing you wanted to keep private.

To go the other way, see [how to remove a password from a PDF](/guides/remove-password-from-pdf/).
