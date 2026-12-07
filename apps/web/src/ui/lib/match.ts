// Finding words in an author's text. The adventure module's find, the Key tab's find, and `Prose`'s marks use one
// matcher, so a page that matches always shows a mark, and the counter counts what the reader sees.

/** A match in a text, from `start` up to but not including `end`, in UTF-16 code units of the original text. */
export interface TextMatch {
  start: number;
  end: number;
}

const COMBINING_MARKS = /\p{M}/gu;

/**
 * Curly and other typographic apostrophes and quotation marks, each folded to its straight form, so a term typed with
 * a straight apostrophe finds "Warden’s".
 */
const STRAIGHT_QUOTES: Readonly<Record<string, string>> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201a': "'",
  '\u201b': "'",
  '\u2032': "'",
  '\u02bc': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u201e': '"',
  '\u201f': '"',
  '\u2033': '"',
};

/** One character lowercased, without its accents, and with a curly quotation mark made straight. */
function foldCharacter(character: string): string {
  return (STRAIGHT_QUOTES[character] ?? character)
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_MARKS, '');
}

/**
 * Lowercases a text, strips its accents, and straightens its quotation marks, so "Édouard" and "edouard" compare
 * equal, and so do "Warden’s" and "warden's". It folds one character at a
 * time, so the folded text lines up with the marks that `findTerms` returns.
 */
export function foldForMatch(text: string): string {
  return foldText(text).folded;
}

/**
 * A text folded for matching, with the place in the original that each folded code unit came from. Fold a long
 * text once with `foldText` and pass the result to `findTerms` or `findQuery` on every keystroke.
 */
export interface FoldedText {
  readonly text: string;
  readonly folded: string;
  readonly starts: readonly number[];
  readonly ends: readonly number[];
}

/**
 * Folds a text for matching. A character that folds to nothing, such as a combining accent, joins the character
 * before it, so a mark never splits a letter from its accent.
 */
export function foldText(text: string): FoldedText {
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  for (const character of text) {
    const next = index + character.length;
    const piece = foldCharacter(character);
    if (piece === '') {
      for (let i = ends.length - 1; i >= 0 && ends[i] === index; i -= 1) ends[i] = next;
    } else {
      for (let i = 0; i < piece.length; i += 1) {
        starts.push(index);
        ends.push(next);
      }
      folded += piece;
    }
    index = next;
  }
  return { text, folded, starts, ends };
}

function folded(text: string | FoldedText): FoldedText {
  return typeof text === 'string' ? foldText(text) : text;
}

/** Every place where a folded needle occurs in the folded text, without overlaps, as ranges of the original text. */
function occurrences(map: FoldedText, needle: string): TextMatch[] {
  const found: TextMatch[] = [];
  if (needle === '') return found;
  let at = map.folded.indexOf(needle);
  while (at !== -1) {
    const start = map.starts[at];
    const end = map.ends[at + needle.length - 1];
    if (start !== undefined && end !== undefined) found.push({ start, end });
    at = map.folded.indexOf(needle, at + needle.length);
  }
  return found;
}

/** Sorts ranges and joins the ones that overlap into one. */
function merge(ranges: TextMatch[]): TextMatch[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextMatch[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.start < last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/**
 * The words of a find, folded, with empty ones left out. A term with a space or a line break in it becomes its
 * words, because `Prose` marks one line at a time and a term that crossed a line could match without a mark.
 */
function foldTerms(terms: readonly string[]): string[] {
  return terms
    .flatMap((term) => term.split(/\s+/))
    .map((word) => foldForMatch(word))
    .filter((word) => word !== '');
}

/**
 * Where each term occurs in a text, anywhere in a word, ignoring case and accents. Terms that overlap make one
 * range. This is the find of the adventure module and the Key tab.
 */
export function findTerms(text: string | FoldedText, terms: readonly string[]): TextMatch[] {
  const words = foldTerms(terms);
  if (words.length === 0) return [];
  const map = folded(text);
  return merge(words.flatMap((word) => occurrences(map, word)));
}

/** Whether every term occurs somewhere in a text, by the rule `findTerms` marks with. No terms match nothing. */
export function matchesEveryTerm(text: string | FoldedText, terms: readonly string[]): boolean {
  const words = foldTerms(terms);
  if (words.length === 0) return false;
  const haystack = folded(text).folded;
  return words.every((word) => haystack.includes(word));
}

/**
 * Where a whole query occurs in a text, ignoring case and accents. This is the feed's search, which lists an entry
 * by the same rule, so every entry it lists shows a mark.
 */
export function findQuery(text: string | FoldedText, query: string): TextMatch[] {
  return occurrences(folded(text), foldForMatch(query.trim()));
}
