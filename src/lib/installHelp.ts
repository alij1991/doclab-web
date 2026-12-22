// How to install DocLab as an app, for this browser: what "Get the app" shows
// where the browser gives the page no way to install it directly (iPhone and
// iPad, Safari on a Mac, Firefox, and Chrome or Edge when it is installed
// already). A native <dialog>, so focus stays inside it and Escape closes it.
// Loaded only when the button is used (Base.astro).
import { installHelp as en } from '../i18n/en/site.json';
import { section } from '../i18n/text';
import { installWay, onMac } from './device';

const t = section('installHelp', en);

let dialog: HTMLDialogElement | null = null;

function build(): HTMLDialogElement {
  const d = document.createElement('dialog');
  d.className = 'pw-dialog';
  d.setAttribute('aria-labelledby', 'installTitle');
  d.setAttribute('aria-describedby', 'installHow');
  const title = document.createElement('h2');
  title.id = 'installTitle';
  title.textContent = t('title');
  const paragraph = (text: string, link?: { text: string; href: string }) => {
    const p = document.createElement('p');
    p.textContent = text;
    if (link) {
      const a = document.createElement('a');
      a.href = link.href;
      // A new tab, so a file that is open stays open. The page is in English.
      a.target = '_blank';
      a.rel = 'noopener';
      a.hreflang = 'en';
      a.textContent = link.text;
      p.append(' ', a);
    }
    return p;
  };
  const how = paragraph(t(installWay()));
  how.id = 'installHow';
  how.className = 'pw-main';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn btn-primary btn-sm';
  close.textContent = t('close');
  close.autofocus = true; // not the link, which comes first
  close.addEventListener('click', () => d.close());
  const actions = document.createElement('div');
  actions.className = 'pw-actions';
  actions.append(close);
  d.append(
    title,
    paragraph(t('what')),
    how,
    onMac() ? paragraph(t('mac'), { text: t('news'), href: '/changelog/' }) : paragraph(t('windows'), { text: t('about'), href: '/desktop/' }),
    actions,
  );
  // A click beside the dialog closes it too: there is nothing in it to lose.
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  return d;
}

export function showInstallHelp(): void {
  dialog ??= build();
  if (!dialog.open) dialog.showModal();
}
