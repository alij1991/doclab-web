// The names DocLab gives the files it makes: "report-split.pdf", or
// "informe-dividido.pdf" on a Spanish page. The visitor can change them in
// the Save dialog.
import { names as en } from '../i18n/en/common.json';
import { section } from '../i18n/text';

/** A file's name without its extension; the extension is added by the tool that saves it. */
export const fileNameFor = section('names', en);
