// Tests read the bundled fonts from disk; the site fetches the same files from /fonts/.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setFontSource } from '../lib/embedFonts';

setFontSource(async (file) => new Uint8Array(await readFile(join(process.cwd(), 'public', 'fonts', file))));
