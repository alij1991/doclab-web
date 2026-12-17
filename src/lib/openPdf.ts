import { giveCopy, pdfApi } from './pdfClient';
import { askPassword } from './passwordDialog';
import type { PdfInfo } from './pdfOps';

/**
 * Check a file before a tool uses it, asking for its password when it needs
 * one, as many times as the visitor wants to try. A cancelled prompt comes
 * back as problem "password" with `cancelled: true`. Browser-only.
 */
export async function analyzeWithPassword(buf: ArrayBuffer, name: string, keepAs?: string): Promise<PdfInfo & { cancelled?: boolean }> {
  let info = await pdfApi().analyze(giveCopy(buf), keepAs);
  while (info.problem === 'password' || info.problem === 'wrongPassword') {
    const password = await askPassword(name, info.problem === 'wrongPassword');
    if (password === null) return { ...info, problem: 'password', cancelled: true };
    info = await pdfApi().analyze(giveCopy(buf), keepAs, password);
  }
  return info;
}

/** What to say after the visitor closed the password prompt without opening the file. */
export const stillLocked = (name: string, then = 'Choose it again when you have the password.') => `“${name}” is still locked. ${then}`;
