import { describe, expect, it } from 'vitest';
import { findQuery, findTerms, foldForMatch, foldText, matchesEveryTerm } from '../lib/match';

describe('the find matcher', () => {
  it('folds case and accents, whether a letter and its accent are one character or two', () => {
    expect(foldForMatch('Brûlé')).toBe('brule');
    expect(foldForMatch('Brûlé')).toBe('brule');
  });

  it('matches a page only when every term occurs somewhere in it', () => {
    const page = 'Édouard sells chalk at the Café Brûlé.';
    expect(matchesEveryTerm(page, ['edouard', 'BRULE'])).toBe(true);
    expect(matchesEveryTerm(page, ['chalk', 'salt'])).toBe(false);
    expect(matchesEveryTerm(page, ['  '])).toBe(false);
  });

  it('gives each match as a range of the original text', () => {
    const text = 'Le Café brûlé';
    expect(findTerms(text, ['cafe', 'brul']).map(({ start, end }) => text.slice(start, end))).toEqual([
      'Café',
      'brûl',
    ]);
  });

  it('finds a whole search string, ignoring case and accents, as the feed does', () => {
    const text = 'The Café and the cafe';
    expect(findQuery(text, 'CAFE').map(({ start, end }) => text.slice(start, end))).toEqual(['Café', 'cafe']);
    expect(findQuery(text, 'café and')).toHaveLength(1);
  });

  it('splits a term on whitespace, so a term that crosses a line still matches word by word', () => {
    expect(matchesEveryTerm('The red\ndoor', ['red door'])).toBe(true);
    expect(findTerms('The red\ndoor', ['red door'])).toEqual([
      { start: 4, end: 7 },
      { start: 8, end: 12 },
    ]);
  });

  it('matches a straight apostrophe or quotation mark to a curly one, and marks the right letters', () => {
    const text = 'The Warden’s “cell” and the warden\'s "key"';
    expect(foldForMatch('Warden’s “cell”')).toBe('warden\'s "cell"');
    expect(foldText(text).folded).toHaveLength(text.length);
    expect(findTerms(text, ["warden's"]).map(({ start, end }) => text.slice(start, end))).toEqual([
      'Warden’s',
      "warden's",
    ]);
    expect(findTerms(text, ['“key”']).map(({ start, end }) => text.slice(start, end))).toEqual(['"key"']);
    expect(findTerms(text, ['"cell"']).map(({ start, end }) => text.slice(start, end))).toEqual(['“cell”']);
    expect(matchesEveryTerm('Warden’s cell', ["warden's"])).toBe(true);
    expect(findQuery(text, "warden's")).toHaveLength(2);
  });

  it('matches a text folded once in advance as it matches the text', () => {
    const text = 'Le Café brûlé';
    const once = foldText(text);
    expect(findTerms(once, ['brul'])).toEqual(findTerms(text, ['brul']));
    expect(findQuery(once, 'cafe')).toEqual(findQuery(text, 'cafe'));
  });
});
