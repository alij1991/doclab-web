# Translating DocLab

The home page and every tool are in English, Spanish and Brazilian Portuguese. The Spanish and the Portuguese were
translated from the English with AI, and every translated page says so. If you speak one of them, your corrections are
very welcome. You don't need to know how to program.

The guides, the privacy policy and the other long pages are in English only.

## Correct a translation

The simplest way: [open an issue](https://github.com/alij1991/doclab-web/issues) that says which page, what it says
now, and what it should say.

To change the words yourself, find the sentence in this folder (`es` or `pt-br`), edit it and send a pull request. The
words are in these files, the same ones for every language:

| File | What it holds |
| --- | --- |
| `common.json` | What several tools say: opening and saving files, passwords, page ranges, errors |
| `merge.json`, `split.json`, `compare.json`, `images.json` | The tools with a page of their own |
| `editor.json` | The editor and its panels: sign, crop, redact, OCR and the rest |
| `tools.json` | The text around each tool: title, steps, questions and answers |
| `site.json` | The home page, the menu, the footer, and what all tool pages share |

## Rules that keep a translation working

- **Keep `{names}` and `<tags>` as they are.** `{n}` becomes a number, `{name}` a file's name, `<a>…</a>` a link. Move
  them to where your sentence needs them.
- **Numbers.** Where a sentence depends on a number, it has a form for each plural your language has:
  `{ "one": "{n} página", "other": "{n} páginas" }`. In Brazilian Portuguese "one" is also used for zero.
- **Buttons.** The text around a tool names its buttons. When you change a button's label, change it there too.
- **Promise no more than the English does.** "No quota" does not mean files of any size: the device's memory sets a
  limit. A link to a page that is only in English says so.
- **File names** (`names` in `common.json`) use only the letters a to z, digits and hyphens.
- **`{page}`, `{pages}` and `{date}`** in the header and footer tool are codes the visitor types. They are the same in
  every language.
- **Lengths.** A page's title has at most 66 characters and its description at most 160, or search engines cut them.

The tests check these rules as far as a test can. The wording is up to you.

## When the English changes

A test fails for every language until someone has looked at the translation again, so a corrected claim can't stay wrong
in Spanish. Update the translation, then record that it was checked:

    npm run translated es

`checked.json` is that record. Don't edit it by hand.

## Add a language

1. Add it to `languages.ts`: its code, its names, and an address for each page.
2. Copy the `en` folder to one named after the code, and translate all of it.
3. Run `npm run translated` with the code, then `npm run check`. It points to the two tests that need words in the new
   language.
4. Run `npm test` and `npm run build`.

The pages, the language menu, the links search engines read, the installed app and offline use follow from that. A
language written from right to left needs work on the layout first.

## Words we use

| English | Spanish | Brazilian Portuguese |
| --- | --- | --- |
| merge, split | unir, dividir | juntar, dividir |
| rotate, crop | rotar, recortar | girar, recortar |
| delete, extract | eliminar, extraer | excluir, extrair |
| redact, black out | censurar, tachar | tarjar, cobrir |
| sign, signature | firmar, firma | assinar, assinatura |
| watermark | marca de agua | marca-d'água |
| header, footer | encabezado, pie de página | cabeçalho, rodapé |
| fill in a form, field | rellenar un formulario, campo | preencher um formulário, campo |
| flatten | aplanar | achatar |
| annotate, highlight | anotar, resaltar | anotar, destacar |
| compress: light, recommended, strong | comprimir: ligera, recomendada, fuerte | comprimir: leve, recomendada, forte |
| scan, scanned | escaneo, escaneado | digitalização, digitalizado |
| searchable | en el que se puede buscar | pesquisável |
| bookmarks, attachments | marcadores, archivos adjuntos | marcadores, arquivos anexados |
| metadata, properties | metadatos, propiedades | metadados, propriedades |
| hidden data, clean copy | datos ocultos, copia limpia | dados ocultos, cópia limpa |
| hidden notes (in a photo) | notas ocultas | notas ocultas |
| nothing is uploaded | no se sube nada | nada é enviado |
| no quota | sin límite de usos | sem limite de uso |
| open source | código abierto | código aberto |
| you | tú | você |
