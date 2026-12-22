// The web app manifest of each translation: the English one
// (public/manifest.webmanifest) with the words and the start page of the
// language. The id stays the same, so it is one app however it is installed.
import type { APIRoute } from 'astro';
import english from '../../../public/manifest.webmanifest?raw';
import { TRANSLATIONS, homePath, languageFor, type LangCode } from '../../i18n/languages';
import { siteWords } from '../../i18n/pages';

export const getStaticPaths = () => TRANSLATIONS.map(({ code }) => ({ params: { lang: code } }));

export const GET: APIRoute = ({ params }) => {
  const lang = params.lang as LangCode;
  const t = siteWords(lang, 'app');
  const manifest = {
    ...(JSON.parse(english) as object),
    id: '/',
    lang: languageFor(lang).tag,
    name: t('name'),
    description: t('description'),
    start_url: homePath(lang),
  };
  return new Response(JSON.stringify(manifest, null, 2), { headers: { 'Content-Type': 'application/manifest+json' } });
};
