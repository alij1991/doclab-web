// The password prompt for protected PDFs: a native <dialog> (focus stays
// inside it, Escape cancels). The password goes to the PDF engine in this
// tab and nowhere else; the field is emptied as soon as it closes.
import { password as en } from '../i18n/en/common.json';
import { section } from '../i18n/text';

const t = section('password', en);

let dialog: HTMLDialogElement | null = null;

function build(): HTMLDialogElement {
  const d = document.createElement('dialog');
  d.className = 'pw-dialog';
  d.setAttribute('aria-labelledby', 'pwTitle');
  d.setAttribute('aria-describedby', 'pwText');
  d.innerHTML = `
    <h2 id="pwTitle"></h2>
    <p id="pwText"></p>
    <p id="pwError" class="pw-error" role="alert" hidden></p>
    <label for="pwInput"></label>
    <input id="pwInput" type="password" class="text-input" autocomplete="off" spellcheck="false" />
    <div class="pw-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-act="cancel"></button>
      <button type="button" class="btn btn-primary btn-sm" data-act="open"></button>
    </div>`;
  const say = (selector: string, text: string) => { d.querySelector(selector)!.textContent = text; };
  say('#pwTitle', t('title'));
  say('label', t('label'));
  say('[data-act="cancel"]', t('cancel'));
  say('[data-act="open"]', t('open'));
  document.body.appendChild(d);
  return d;
}

/** Ask for a file's password. Resolves with what was typed, or null if cancelled. */
export function askPassword(fileName: string, retry: boolean): Promise<string | null> {
  dialog ??= build();
  const d = dialog;
  d.querySelector('#pwText')!.textContent = t('text', { name: fileName });
  const err = d.querySelector<HTMLElement>('#pwError')!;
  err.textContent = retry ? t('wrong') : '';
  err.hidden = !retry;
  const input = d.querySelector<HTMLInputElement>('#pwInput')!;
  input.value = '';
  return new Promise((resolve) => {
    const finish = (value: string | null) => {
      d.removeEventListener('click', onClick);
      input.removeEventListener('keydown', onKey);
      d.removeEventListener('cancel', onCancel);
      d.close();
      input.value = '';
      resolve(value);
    };
    const onClick = (e: Event) => {
      const act = (e.target as Element).closest('[data-act]')?.getAttribute('data-act');
      if (act === 'open') finish(input.value);
      else if (act === 'cancel') finish(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(input.value); }
    };
    const onCancel = (e: Event) => { e.preventDefault(); finish(null); };
    d.addEventListener('click', onClick);
    input.addEventListener('keydown', onKey);
    d.addEventListener('cancel', onCancel);
    d.showModal();
    input.focus();
  });
}
