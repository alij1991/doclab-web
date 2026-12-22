// What the PDF engine says when it can't do something, shared by the modules
// that make up the engine. These messages reach the visitor: in the worker
// they are thrown as errors, and the page shows an error's message.
import { engine as en } from '../i18n/en/common.json';
import { section } from '../i18n/text';

export const engineText = section('engine', en);
