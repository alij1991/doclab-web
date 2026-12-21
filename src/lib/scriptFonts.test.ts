import { describe, expect, it } from 'vitest';
import { cjkOrder, familyFor, textProblem, unwritableChars } from './scriptFonts';

describe('which font writes a text', () => {
  it('keeps Windows-1252 text in Helvetica, accents and smart quotes included', () => {
    expect(familyFor('Signed, A. Writer')).toBe('helvetica');
    expect(familyFor('Brouillon – “privé” 5 €')).toBe('helvetica');
    expect(familyFor('cafe\u0301')).toBe('helvetica'); // é typed as e + accent: composed first
  });
  it('writes the rest of Latin, Greek and Cyrillic in Noto Sans', () => {
    for (const t of ['Привет, мир', 'Ελληνικά', 'Tiếng Việt', 'Łódź', 'Ӂ']) expect(familyFor(t), t).toBe('noto');
  });
  it('picks a CJK font by the text’s own script, then the visitor’s language', () => {
    expect(familyFor('안녕하세요')).toBe('kr');
    expect(familyFor('こんにちは')).toBe('jp');
    expect(familyFor('你好')).toBe('sc');
    expect(familyFor('你好', ['zh-TW'])).toBe('tc');
    expect(familyFor('你好', ['zh-HK', 'en'])).toBe('tc');
    expect(familyFor('東京', ['ja-JP'])).toBe('jp');
    expect(familyFor('東京', ['ko'])).toBe('kr');
  });
  it('writes basic Latin and Cyrillic with CJK in the same CJK font', () => {
    expect(familyFor('Hello 東京 123')).toBe('sc');
    expect(familyFor('Привет 東京')).toBe('sc');
  });
  it('has no one font for some mixes, and none for scripts it lacks', () => {
    expect(familyFor('Łódź 東京')).toBeNull();
    expect(familyFor('مرحبا')).toBeNull();
    expect(familyFor('שלום')).toBeNull();
    expect(familyFor('नमस्ते')).toBeNull();
    expect(familyFor('ok 😀')).toBeNull();
  });
  it('tries Korean alone for hangul, Japanese first for kana, and Simplified Chinese before the rest', () => {
    expect(cjkOrder('한국 漢字')).toEqual(['kr']);
    expect(cjkOrder('ひらがな')).toEqual(['jp', 'sc', 'tc', 'kr']);
    expect(cjkOrder('漢字', ['zh-Hant-TW'])).toEqual(['tc', 'sc', 'jp', 'kr']);
    expect(cjkOrder('漢字')).toEqual(['sc', 'tc', 'jp', 'kr']);
  });
});

describe('symbols only the CJK fonts have', () => {
  it('are written in a CJK font, alone or with other text', () => {
    for (const t of ['→', '①', '★', '１２３', '。', 'Step → 2']) {
      expect(familyFor(t), t).toBe('sc');
      expect(textProblem(t, []), t).toBeNull();
    }
  });
});

describe('what the page says about text it cannot write', () => {
  it('nothing, for text a font has', () => {
    expect(textProblem('Привет', [])).toBeNull();
    expect(textProblem('日本語の文字です', [])).toBeNull();
  });
  it('names the characters, invisible ones by code, and says what is supported', () => {
    expect(unwritableChars('مرحبا ok')).toEqual(['م', 'ر', 'ح', 'ب', 'ا']);
    expect(textProblem('مرحبا', [])).toMatch(/^DocLab can't write these characters into a PDF yet: م ر ح ب ا\. It writes Latin, Greek, Cyrillic, Chinese, Japanese and Korean/);
    expect(textProblem('a\tb', [])).toContain('U+0009');
    expect(textProblem('😀', [])).toMatch(/this character into a PDF yet: 😀\./);
    expect(textProblem('אבגדהוזחטי', [])).toMatch(/: א ב ג ד ה ו and 4 more\./);
  });
  it('asks for a mix no one font has to be split', () => {
    expect(textProblem('Łódź 東京', [])).toMatch(/mix of scripts/);
  });
});
