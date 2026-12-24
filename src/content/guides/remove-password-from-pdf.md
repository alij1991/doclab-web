---
title: "How to Remove a Password from a PDF (When You Know It)"
description: "Tired of typing the same password? Save a copy of your PDF that opens without one, lift printing and copying blocks, and see what to do if you forgot it."
tool: "/unlock-pdf/"
toolLabel: "Unlock a PDF"
readMins: 4
pubDate: 2026-12-24
---
Banks, payroll offices and clinics often send PDFs with a password. That makes sense while the file travels, and gets tiresome once it lies in your own folder: it asks every time, your computer's search can't look inside, and in a few years you may no longer know what the password was. If you know it today, you can save a copy that opens without one. This guide shows how, and what to do when the password is refused or forgotten.

## Two kinds of password

**One that opens the file.** The contents are encrypted, and nobody can read them without it. You need this password to remove it.

**One that only sets rules.** The file opens for everyone, but your PDF reader greys out printing, copying or changes. Nothing is hidden from you here. The rules are a note inside the file that asks the program to say no.

DocLab removes both. For the second kind it doesn't even ask, because there is nothing to type before the file opens.

## Remove it, step by step

1. Open [Unlock PDF](/unlock-pdf/) and drop the file onto the page. It opens in your browser: neither the file nor the password is sent anywhere.
2. If DocLab says **This PDF is locked**, type the password and click **Open**.
3. Click **Download unlocked PDF**. The copy's name ends in "-unlocked", and the locked file stays as it was.

The copy keeps what the original had. In our test, form fields, bookmarks, an attached file, page labels and the tags for screen readers were all still there. That is the difference from a common trick, printing the file to a new PDF, which usually loses all of these.

## When the password is refused

- **Capital letters count.** Check that Caps Lock is off.
- **Type it by hand.** Copied from an email, a password can bring a space along at either end.
- **Read the message it came with again.** Many senders use a rule, such as your date of birth or the last digits of your account number, in one fixed form: 05031984 is not the same as 5.3.84.
- **It may not be a password at all.** Some companies lock files to a digital certificate on one computer. DocLab tells you when that is so, and can't open such a file.

## When you've forgotten it

DocLab never guesses passwords, so it can't help here. For a well-chosen password nobody can: the encryption has no back door, and all a program can do is try one password after another. Ask the sender for it, or for a new copy. That is nearly always the quickest way.

Be careful with websites that promise to open any PDF without its password. They can keep that promise only for the second kind described above, or when the password was a very weak one. And they need to receive your file to try.

## Before you remove it

- **Check that you may.** The rules on a document that someone else wrote can have a reason, such as a licence or a contract.
- **Think about where the copy will live.** Anyone who gets at it can read it. A computer that locks when you leave it is a good place, a shared folder isn't.
- **Keep the original if it carries a digital signature.** Saving any change to a PDF breaks a certificate signature, so the unlocked copy can no longer prove who signed.

Would you rather have a password of your own choice? Unlock the file first, then [add a new password](/guides/password-protect-a-pdf/).
