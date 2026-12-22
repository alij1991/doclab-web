// Looking up the words a tool shows: plural forms, placeholders, the fallback
// to English, and numbers written the page's way.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decimal, fill, joinList, number, numberLocale, section, translatedTag, translatedWords, useWords } from './text';

afterEach(() => { useWords(null); vi.unstubAllGlobals(); });

describe('fill', () => {
  const pages = { one: '{n} page', other: '{n} pages' };

  it('chooses the plural form by the rules of the language', () => {
    expect([0, 1, 2].map((n) => fill(pages, { n }, 'en'))).toEqual(['0 pages', '1 page', '2 pages']);
    // Brazilian Portuguese counts zero as singular; Spanish has a form for whole millions, which falls back to "other".
    const portuguese = { one: '{n} página', other: '{n} páginas' };
    expect([0, 1, 2].map((n) => fill(portuguese, { n }, 'pt-BR'))).toEqual(['0 página', '1 página', '2 páginas']);
    expect(fill({ one: '{n} página', other: '{n} páginas' }, { n: 1_000_000 }, 'es')).toBe('1000000 páginas');
  });

  it('fills placeholders once, so a file name that looks like one stays as it is', () => {
    expect(fill('Opened “{name}”, {n} times', { name: '{n}.pdf', n: 3 }, 'en')).toBe('Opened “{n}.pdf”, 3 times');
    expect(fill('Page {page} of {pages}', undefined, 'en')).toBe('Page {page} of {pages}'); // a header's codes, shown as they are
    expect(fill('{unknown} stays', { n: 1 }, 'en')).toBe('{unknown} stays');
  });
});

describe('section', () => {
  const english = { hello: 'Hello, {name}', pages: { one: '{n} page', other: '{n} pages' } };

  it('uses the page\'s words, and English for a word they lack', () => {
    const t = section('greetings', english);
    expect(t('hello', { name: 'Ana' })).toBe('Hello, Ana');
    useWords({ tag: 'es', sections: { greetings: { hello: 'Hola, {name}' } } });
    expect(t('hello', { name: 'Ana' })).toBe('Hola, Ana');
    expect(t('pages', { n: 1 })).toBe('1 page');
    useWords({ tag: 'pt-BR', sections: {} });
    // English words keep English rules, whatever the page's language says about zero.
    expect(t('pages', { n: 0 })).toBe('0 pages');
  });

  it('reads the words from the page once, when the first of them is needed', () => {
    const block = (words: unknown) => ({ textContent: JSON.stringify(words) });
    const find = vi.fn(() => [block({ notices: { later: 'Más tarde' } }), block({ greetings: { hello: 'Hola, {name}' } })]);
    vi.stubGlobal('document', { documentElement: { lang: 'es' }, querySelectorAll: find });
    const t = section('greetings', english);
    expect(find).not.toHaveBeenCalled();
    expect([t('hello', { name: 'Ana' }), t('hello', { name: 'Leo' })]).toEqual(['Hola, Ana', 'Hola, Leo']);
    expect(find).toHaveBeenCalledTimes(1);
    expect(translatedWords()).toEqual({ tag: 'es', sections: { notices: { later: 'Más tarde' }, greetings: { hello: 'Hola, {name}' } } });
  });

  it('has no words to hand to the PDF worker on an English page', () => {
    vi.stubGlobal('document', { documentElement: { lang: 'en' }, querySelectorAll: () => [] });
    expect([translatedWords(), translatedTag()]).toEqual([null, undefined]);
  });
});

describe('numbers and lists', () => {
  it('leaves English pages to the browser, and decimals with a point', () => {
    expect(numberLocale()).toBeUndefined();
    expect(decimal(4.25, 1)).toBe((4.25).toFixed(1));
    expect(number(12)).toBe('12');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c');
  });

  it('writes numbers as the visitor\'s own variety of the page\'s language does', () => {
    useWords({ tag: 'es', sections: {} });
    vi.stubGlobal('navigator', { languages: ['en-US', 'es-MX', 'es'] });
    expect([decimal(4.2, 1), number(12345)]).toEqual(['4.2', '12,345']);
    vi.stubGlobal('navigator', { languages: ['es-AR'] });
    expect([decimal(4.2, 1), number(12345)]).toEqual(['4,2', '12.345']);
    // A browser in another language reading a translated page: the page's language decides.
    vi.stubGlobal('navigator', { languages: ['de-DE'] });
    useWords({ tag: 'pt-BR', sections: {} });
    expect([decimal(4.2, 1), number(12345)]).toEqual(['4,2', '12.345']);
  });

  it('joins lists with the language\'s own word for "and"', () => {
    useWords({ tag: 'es', sections: {} });
    expect([joinList(['marcadores', 'enlaces']), joinList(['campos', 'imágenes'])]).toEqual(['marcadores y enlaces', 'campos e imágenes']);
    useWords({ tag: 'pt-BR', sections: {} });
    expect(joinList(['a', 'b', 'c'])).toBe('a, b e c');
  });
});
