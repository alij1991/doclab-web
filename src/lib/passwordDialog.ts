// The password prompt for protected PDFs: a native <dialog> (focus stays
// inside it, Escape cancels). The password goes to the PDF engine in this
// tab and nowhere else; the field is emptied as soon as it closes.

let dialog: HTMLDialogElement | null = null;

function build(): HTMLDialogElement {
  const d = document.createElement('dialog');
  d.className = 'pw-dialog';
  d.setAttribute('aria-labelledby', 'pwTitle');
  d.setAttribute('aria-describedby', 'pwText');
  d.innerHTML = `
    <h2 id="pwTitle">This PDF is locked</h2>
    <p id="pwText"></p>
    <p id="pwError" class="pw-error" role="alert" hidden></p>
    <label for="pwInput">Password</label>
    <input id="pwInput" type="password" class="text-input" autocomplete="off" spellcheck="false" />
    <div class="pw-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button>
      <button type="button" class="btn btn-primary btn-sm" data-act="open">Open</button>
    </div>`;
  document.body.appendChild(d);
  return d;
}

/** Ask for a file's password. Resolves with what was typed, or null if cancelled. */
export function askPassword(fileName: string, retry: boolean): Promise<string | null> {
  dialog ??= build();
  const d = dialog;
  d.querySelector('#pwText')!.textContent = `“${fileName}” needs a password to open. It is checked here, in your browser, and never sent anywhere.`;
  const err = d.querySelector<HTMLElement>('#pwError')!;
  err.textContent = retry ? "That password didn't open it. Passwords are case-sensitive." : '';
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
