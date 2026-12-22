/**
 * Small formatters for numbers, lists, dice, coins, distances, and game time.
 *
 * Everything here is pure and has no knowledge of bxapi. The clock arithmetic follows osrlib's `GameClock`:
 * a round is 10 seconds, a turn is 60 rounds (10 minutes), and a day is 144 turns (8,640 rounds, 24 hours).
 */

export const SECONDS_PER_ROUND = 10;
export const ROUNDS_PER_TURN = 60;
export const TURNS_PER_DAY = 144;
export const ROUNDS_PER_DAY = ROUNDS_PER_TURN * TURNS_PER_DAY;

/**
 * A name in the possessive: `Tinks's`, `Goblin 2's`, or `the goblins'` for a plural that ends in "s". Every
 * singular name takes "'s", whatever its last letter.
 *
 * @param name - The name.
 * @param plural - Whether the name is a plural, such as a group of several monsters.
 */
export function possessive(name: string, plural = false): string {
  return plural && /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

/** Return the string with its first letter in upper case. */
export function capitalizeFirst(text: string): string {
  return text.length === 0 ? text : text.charAt(0).toUpperCase() + text.slice(1);
}

/** Return the string with its first letter in lower case. */
export function lowerFirst(text: string): string {
  return text.length === 0 ? text : text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * A name as it reads in the middle of a sentence. A leading "The" is an article, so it reads "the", and the rest
 * of the name keeps its capitals: `The priory on Corvane's Holm` gives `the priory on Corvane's Holm`, and
 * `The Barrow` gives `the Barrow`. Every other name is returned as written.
 *
 * This is the one rule for names with a leading article, for dungeons, areas, towns, and adventure titles. At
 * the start of a sentence, use the name as written.
 *
 * ```ts
 * `Set out for ${nameInSentence('The priory on Corvane\'s Holm')}?`; // "Set out for the priory on Corvane's Holm?"
 * ```
 */
export function nameInSentence(name: string): string {
  return name.replace(/^the\s+/i, 'the ');
}

/** Words that end the head of a place name, such as the `of` in `Chapel of Saint Corvane`. */
const PLACE_LINKS = new Set(['of', 'on', 'in', 'at', 'under', 'by', 'beyond', 'below', 'above', 'to']);

/**
 * A place's name as it reads in the middle of a sentence after a word such as "enters". The name's head is its
 * words before a linking word such as "of" or "under". Three kinds of name:
 *
 * - **Its own article:** a leading "The" reads "the", as in {@link nameInSentence}: `The priory on Corvane's
 *   Holm` gives `the priory on Corvane's Holm`, and `The Kingsway` gives `the Kingsway`.
 * - **A proper name:** a head of two or more words whose last word is capitalized takes no article: `Crookback
 *   Bridge`, `Hollin Ferry`.
 * - **A common noun:** anything else takes "the". Its first word reads in lower case unless another word of the
 *   head is capitalized: `Guardroom` gives `the guardroom`, `Chapel of Saint Corvane` gives `the chapel of Saint
 *   Corvane`, `Captain's loft` gives `the captain's loft`, and `Drain Folk warren` gives `the Drain Folk warren`.
 *
 * A one-word proper name, such as a dungeon called `Blackmoor`, reads as a common noun, because nothing in the
 * word tells the two apart. Write it with "The", or name it in two words.
 */
export function placeInSentence(name: string): string {
  const trimmed = name.trim();
  if (/^the\s/i.test(trimmed)) return nameInSentence(trimmed);
  const words = trimmed.split(/\s+/);
  const link = words.findIndex((word, index) => index > 0 && PLACE_LINKS.has(word.toLowerCase()));
  const head = link < 0 ? words : words.slice(0, link);
  const capital = (word: string) => /^\p{Lu}/u.test(word);
  const last = head[head.length - 1] ?? '';
  if (head.length >= 2 && capital(last)) return trimmed;
  const otherCapitals = head.slice(1).some(capital);
  return `the ${otherCapitals ? trimmed : lowerFirst(trimmed)}`;
}

const LEADING_AREA_KEY = /^\d+[a-zA-Z]?[.):]\s+(?=\S)/;
const TRAILING_AREA_KEY = /(?<=\S)\s+\(\d+[a-zA-Z]?\)$/;

/**
 * An area's name without the key number that a printed adventure puts beside it: `4. Old kitchen` gives `Old
 * kitchen`, `11a. Crypt` gives `Crypt`, and `Guard post (5)` gives `Guard post`. The number means something only
 * beside the printed map, so a sentence leaves it out. A name that is only a key, such as `12.`, comes back as
 * written.
 */
export function stripAreaKey(name: string): string {
  return name.trim().replace(LEADING_AREA_KEY, '').replace(TRAILING_AREA_KEY, '');
}

/**
 * An area's name as it reads after a word such as "enters", with its key number left out:
 * `4. Old kitchen` gives `the old kitchen`, and `11a. Drain Folk warren` gives `the Drain Folk warren`. The rest
 * follows {@link placeInSentence}.
 */
export function areaPlace(name: string): string {
  return onlyAreaKey(name) ?? placeInSentence(stripAreaKey(name));
}

/**
 * A level's label, where it leads a label or stands alone: the name the author gave it, as written, or `Level {n}`
 * when it has none. `The Pan Halls` gives `The Pan Halls`, and an unnamed level 1 gives `Level 1`. A name that is
 * empty or only whitespace counts as none.
 *
 * @param name - The level's name, such as `ExploredLevelView.name`. Empty, `null`, or `undefined` means none.
 * @param number - The level's 1-based number.
 */
export function levelLabel(name: string | null | undefined, number: number): string {
  const trimmed = name?.trim() ?? '';
  return trimmed === '' ? `Level ${number}` : trimmed;
}

/**
 * A level's name as it reads inside a sentence: the name as the author wrote it, with only a leading "The" lowered
 * (see {@link nameInSentence}), or `level {n}` when it has none. `The Pan Halls` gives `the Pan Halls`, `Catacombs`
 * gives `Catacombs`, and an unnamed level 2 gives `level 2`. Unlike a dungeon's or a room's name, a level's name
 * gains no article, so an author who wants "the" writes it.
 *
 * @param name - The level's name. Empty, `null`, or `undefined` means none.
 * @param number - The level's 1-based number.
 */
export function levelInSentence(name: string | null | undefined, number: number): string {
  const trimmed = name?.trim() ?? '';
  return trimmed === '' ? `level ${number}` : nameInSentence(trimmed);
}

/**
 * Whether a level's name is its dungeon's name, so a label or a sentence that joins the two names the place once:
 * "The party enters the Old Saltworks.", not "the Old Saltworks in the Old Saltworks". The names are compared
 * without regard to capitals, the spaces around them, or a leading "The". A level with no name, or a dungeon with
 * none, never matches.
 *
 * @param levelName - The level's name. Empty, `null`, or `undefined` means none.
 * @param dungeonName - The dungeon's name. Empty, `null`, or `undefined` means none.
 */
export function levelIsDungeon(
  levelName: string | null | undefined,
  dungeonName: string | null | undefined,
): boolean {
  const key = (name: string | null | undefined) =>
    (name ?? '')
      .trim()
      .replace(/^the\s+/i, '')
      .toLowerCase();
  const level = key(levelName);
  return level !== '' && level === key(dungeonName);
}

/** A rolled room's name that is only its key, such as `4` or `1-2`. */
const ROOM_KEY_NAME = /^\d+(?:-\d+)*$/;

/**
 * A room's name as the interface shows it: a rolled room named only by its key, such as `4` or `1-2`, reads
 * `Room 4` or `Room 1-2`, as a proper name. Any other name, including one with a number in it such as
 * `Guard post 4`, comes back as written.
 */
export function roomName(name: string): string {
  const trimmed = name.trim();
  return ROOM_KEY_NAME.test(trimmed) ? `Room ${trimmed}` : name;
}

/**
 * A room's name where its key label leads it, as in the referee's Key: `null` when the name is the label itself,
 * so the label stands alone rather than `4 Room 4`, and otherwise {@link roomName}: `Room 1-2` after the label `2`,
 * or `Warden's office` after `5`.
 *
 * @param label - The key label shown before the name, such as `4`.
 * @param name - The room's name as the adventure states it.
 */
export function roomNameAfterKey(label: string, name: string): string | null {
  return name.trim() === label.trim() ? null : roomName(name);
}

/**
 * A name that is only a key, such as `12.`, `4a`, or `(5)`, as it reads inside a sentence: as written, without the period
 * that would double the sentence's own. A rolled room's key, such as `4` or `1-4`, reads `Room 4` or `Room 1-4` (see
 * {@link roomName}), and so does that name itself. Any other name gives `null`.
 */
export function onlyAreaKey(name: string): string | null {
  const trimmed = name.trim();
  if (ROOM_KEY_NAME.test(trimmed)) return roomName(trimmed);
  if (/^Room \d+(?:-\d+)*$/.test(trimmed)) return trimmed;
  // A rolled key with a letter, such as `1-4a`, reads as `room 1-4a` (strings W-24).
  if (/^\d+-\d+[a-z]?$/.test(trimmed)) return `room ${trimmed}`;
  return /^(?:\(\d+[a-zA-Z]?\)|\d+[a-zA-Z]?[.):]?)$/.test(trimmed) ? trimmed.replace(/\.$/, '') : null;
}

/**
 * An area's name for the end of a sentence or a detail line, without its key number: `4. Old kitchen` gives `Old
 * kitchen`, and a name that is only a key, such as `12.`, gives `12`, so the sentence's period doesn't double.
 */
export function areaNameInSentence(name: string): string {
  return onlyAreaKey(name) ?? stripAreaKey(name);
}

/**
 * A class name as it reads in the middle of a sentence, such as "a level 3 fighter". The class name's head is its
 * words before a linking word such as "of", as in {@link placeInSentence}. When another word of the head is
 * capitalized, the class name is a proper name and keeps its capitals: `Hollow Knight` stays `Hollow Knight`.
 * Otherwise, only the first word reads in lower case, with each of its hyphenated parts: `Fighter` gives
 * `fighter`, `Magic-User` gives `magic-user`, and `Warlock of Sarn` gives `warlock of Sarn`.
 */
export function classInSentence(name: string): string {
  // The rules' own two-word class isn't a proper name, though its name has two capitals.
  if (name.trim() === 'Normal Human') return 'normal human';
  const words = name.trim().split(/\s+/);
  const link = words.findIndex((word, index) => index > 0 && PLACE_LINKS.has(word.toLowerCase()));
  const head = link < 0 ? words : words.slice(0, link);
  if (head.slice(1).some((word) => /^\p{Lu}/u.test(word))) return words.join(' ');
  const [first = '', ...rest] = words;
  return [first.toLowerCase(), ...rest].join(' ');
}

/**
 * A class name where it leads a label or stands alone: the first letter is a capital, and the rest reads as written.
 * The rules' `Normal Human` is the one exception. It isn't a proper name, so it reads `Normal human`.
 */
export function classInLabel(name: string): string {
  return name.trim() === 'Normal Human' ? 'Normal human' : capitalizeFirst(name);
}

/**
 * A person's level and class inside a sentence: `level 1 fighter`. A normal human has level 0 and reads by the class
 * alone: `normal human`. Pass 0 too for a person whose level the players don't see. Put an article before it with
 * {@link withArticle}.
 *
 * @param level - The level, or 0 for none.
 * @param className - The class name as {@link classInSentence} returns it.
 */
export function classAndLevel(level: number, className: string): string {
  return level > 0 ? `level ${level} ${className}` : className;
}

/** A person's level and class as a label: `Level 3 Fighter`, or `Normal human` for someone with level 0. */
export function classLevelLabel(level: number, className: string): string {
  const name = classInLabel(className);
  return level > 0 ? `Level ${level} ${name}` : name;
}

/** The short form of {@link classLevelLabel}, for a crowded row: `Fighter 3`, or `Normal human`. */
export function classShortLabel(level: number, className: string): string {
  const name = classInLabel(className);
  return level > 0 ? `${name} ${level}` : name;
}

/** Turn an ID or enum value such as `magic_user` or `jade-idol` into plain words such as `magic user`. */
export function prettifyId(value: string): string {
  return value.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const IRREGULAR_PLURALS: Record<string, string> = {
  thief: 'thieves',
  wolf: 'wolves',
  dwarf: 'dwarves',
  elf: 'elves',
  halfling: 'halflings',
  man: 'men',
  woman: 'women',
  child: 'children',
  ox: 'oxen',
  mouse: 'mice',
  louse: 'lice',
  goose: 'geese',
  tooth: 'teeth',
  foot: 'feet',
  cyclops: 'cyclopes',
  djinni: 'djinn',
  swine: 'swine',
  'magic-user': 'magic-users',
};

/**
 * Regular English plural of a noun or noun phrase. A phrase such as `flask of oil` pluralizes its head noun, and
 * a phrase with a trailing bonus such as `sword +1` pluralizes the noun before it: `swords +1`.
 */
export function pluralize(noun: string): string {
  const preposition = / (?:of|with|from|for|in|on) /.exec(noun);
  if (preposition && preposition.index > 0)
    return `${pluralize(noun.slice(0, preposition.index))}${noun.slice(preposition.index)}`;
  const bonus = /^(.*[A-Za-z])(\s+[+-]\d.*)$/.exec(noun);
  if (bonus?.[1] !== undefined && bonus[2] !== undefined) return `${pluralize(bonus[1])}${bonus[2]}`;
  const lastWord = /[A-Za-z-]+$/.exec(noun)?.[0] ?? noun;
  const irregular = IRREGULAR_PLURALS[lastWord.toLowerCase()];
  if (irregular)
    return `${noun.slice(0, noun.length - lastWord.length)}${/^[A-Z]/.test(lastWord) ? capitalizeFirst(irregular) : irregular}`;
  if (/(s|x|z|ch|sh)$/i.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  if (/(?:[^f]fe|[lr]f)$/i.test(noun) && !/(roof|chef|belief)$/i.test(noun)) {
    return noun.replace(/fe$/i, 'ves').replace(/f$/i, 'ves');
  }
  return `${noun}s`;
}

const IRREGULAR_SINGULARS: Record<string, string> = Object.fromEntries(
  Object.entries(IRREGULAR_PLURALS).map(([singular, plural]) => [plural, singular]),
);

/**
 * Singular of an English plural noun, the reverse of `pluralize` for the nouns that game names use: `torches`
 * gives `torch`, `spikes` gives `spike`, and `rations` gives `ration`. A word that isn't a plural comes back
 * unchanged.
 */
export function singularize(noun: string): string {
  const lastWord = /[A-Za-z-]+$/.exec(noun)?.[0];
  if (lastWord === undefined) return noun;
  const head = noun.slice(0, noun.length - lastWord.length);
  const lower = lastWord.toLowerCase();
  const irregular = IRREGULAR_SINGULARS[lower];
  if (irregular) return `${head}${irregular}`;
  if (/(?:ss|us|is)$/.test(lower) || !lower.endsWith('s')) return noun;
  if (/[^aeiou]ies$/.test(lower)) return `${head}${lastWord.slice(0, -3)}y`;
  if (/(?:ches|shes|xes|zes|sses)$/.test(lower)) return `${head}${lastWord.slice(0, -2)}`;
  if (/(?:ives|lves|rves)$/.test(lower))
    return `${head}${lastWord.slice(0, -3)}${lower.endsWith('ives') ? 'fe' : 'f'}`;
  return `${head}${lastWord.slice(0, -1)}`;
}

/** Return `1 torch` or `3 torches`. Pass `plural` for an irregular plural such as `wolves`. */
export function count(n: number, singular: string, plural?: string): string {
  return `${formatInteger(n)} ${n === 1 ? singular : (plural ?? pluralize(singular))}`;
}

/** Format an integer with thousands separators, such as `1,500`. */
export function formatInteger(n: number): string {
  return Math.trunc(n).toLocaleString('en-US');
}

/** Return the ordinal of a whole number: `1st`, `2nd`, `3rd`, `4th`, `11th`, `21st`. */
export function ordinal(n: number): string {
  const abs = Math.abs(Math.trunc(n));
  const lastTwo = abs % 100;
  const suffix =
    lastTwo >= 11 && lastTwo <= 13
      ? 'th'
      : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[abs % 10] ?? 'th');
  return `${Math.trunc(n)}${suffix}`;
}

/** Join items into an English list: `a`, `a and b`, `a, b, and c`. Pass `or` for a choice. */
export function joinList(items: readonly string[], conjunction: 'and' | 'or' = 'and'): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} ${conjunction} ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, ${conjunction} ${items[items.length - 1]}`;
}

/** Return `a` or `an` for the noun phrase that follows. */
export function indefiniteArticle(phrase: string): 'a' | 'an' {
  const word = phrase.trim().toLowerCase();
  if (/^(uni|use|usu|uri|ute|eu|one)/.test(word)) return 'a';
  if (/^(hour|honest|heir)/.test(word)) return 'an';
  return /^[aeiou]/.test(word) ? 'an' : 'a';
}

/** Prefix a noun phrase with `a` or `an`. */
export function withArticle(phrase: string): string {
  return `${indefiniteArticle(phrase)} ${phrase}`;
}

/** Format a modifier with its sign, for people to read: `+2`, `−1` with a true minus sign, `+0`. */
export function signed(n: number): string {
  return n < 0 ? `−${Math.abs(n)}` : `+${n}`;
}

/** Format a distance in feet. `short` gives the B/X notation `30'`. */
export function formatFeet(feet: number, style: 'long' | 'short' = 'long'): string {
  return style === 'short'
    ? `${formatInteger(feet)}'`
    : `${formatInteger(feet)} ${Math.abs(feet) === 1 ? 'foot' : 'feet'}`;
}

/** Normalise a dice expression such as `2D6 + 1` to `2d6+1`. Return the input trimmed when it doesn't parse. */
export function formatDice(expression: string): string {
  const compact = expression.replace(/\s+/g, '').toLowerCase();
  return /^\d*d\d+([+-]\d+)?(x\d+)?$/.test(compact) ? compact : expression.trim();
}

/** Describe the arithmetic of a roll: `2d6+1: 4 + 5, +1 = 10`. */
export function formatDiceTotal(expression: string, rolls: readonly number[], total: number): string {
  const dice = rolls.length === 0 ? '' : rolls.join(' + ');
  const modifier = /([+-]\d+)(?:x\d+)?$/.exec(formatDice(expression));
  const modifierText = modifier ? `, ${modifier[1]}` : '';
  return `${formatDice(expression)}: ${dice}${modifierText} = ${total}`;
}

export type Coins = { pp?: number; gp?: number; ep?: number; sp?: number; cp?: number };

const COIN_ORDER = ['pp', 'gp', 'ep', 'sp', 'cp'] as const;
const COIN_NAMES: Record<(typeof COIN_ORDER)[number], [string, string]> = {
  pp: ['platinum piece', 'platinum pieces'],
  gp: ['gold piece', 'gold pieces'],
  ep: ['electrum piece', 'electrum pieces'],
  sp: ['silver piece', 'silver pieces'],
  cp: ['copper piece', 'copper pieces'],
};

/** Name one coin denomination: `gp` becomes `gold pieces` (or `gold piece` when `amount` is 1). */
export function coinName(denomination: string, amount = 2): string {
  const names = COIN_NAMES[denomination as keyof typeof COIN_NAMES];
  if (!names) return denomination;
  return amount === 1 ? names[0] : names[1];
}

/** Format a purse or a coin quantity, highest denomination first. Short style gives `25 gp, 10 sp`. */
export function formatCoins(coins: Coins, style: 'short' | 'long' = 'short'): string {
  const parts: string[] = [];
  for (const denomination of COIN_ORDER) {
    const amount = coins[denomination] ?? 0;
    if (amount === 0) continue;
    parts.push(
      style === 'short'
        ? `${formatInteger(amount)} ${denomination}`
        : `${formatInteger(amount)} ${coinName(denomination, amount)}`,
    );
  }
  return parts.length === 0 ? (style === 'short' ? '0 gp' : 'no coins') : parts.join(', ');
}

/**
 * The coins of a purse or an event as list items, highest denomination first, each with its full name:
 * `{ gp: 3, sp: 4 }` gives `['3 gold pieces', '4 silver pieces']`. Coins of no denomination give an empty list.
 * Join the items with other goods through `joinList`, so a list reads `a rope, 3 gold pieces, and 4 silver pieces`.
 */
export function coinParts(coins: Coins): string[] {
  return COIN_ORDER.flatMap((denomination) => {
    const amount = coins[denomination] ?? 0;
    return amount === 0 ? [] : [`${formatInteger(amount)} ${coinName(denomination, amount)}`];
  });
}

/**
 * Describe coins in a sentence, highest denomination first: `39 copper pieces`, `3 gold pieces and 4 silver
 * pieces`, or `no coins`.
 */
export function coinsPhrase(coins: Coins): string {
  const parts = coinParts(coins);
  return parts.length === 0 ? 'no coins' : joinList(parts);
}

/** Format a value in gold pieces: `120 gp`. */
export function formatGold(gp: number): string {
  return `${formatInteger(gp)} gp`;
}

/**
 * Describe an amount in copper pieces, highest coin first, in gold, silver, and copper pieces: `2 gp and 5 sp`, `1 gp,
 * 3 sp, and 5 cp`, or `nothing`. bxapi gives a wage and a debt in copper pieces.
 */
export function formatCopper(cp: number): string {
  const parts = [
    [Math.floor(cp / 100), 'gp'],
    [Math.floor((cp % 100) / 10), 'sp'],
    [cp % 10, 'cp'],
  ] as const;
  return (
    joinList(parts.flatMap(([n, coin]) => (n === 0 ? [] : [`${formatInteger(n)} ${coin}`]))) || 'nothing'
  );
}

/**
 * An amount in copper pieces for a column of numbers or a sum. It reads as {@link formatCopper} does, but `0` is
 * `0 gp`.
 */
export function formatCopperSum(cp: number): string {
  return cp === 0 ? '0 gp' : formatCopper(cp);
}

/** A daily wage in copper pieces: `1 gp a day`, or `no wage` for 0. Capitalize it where it leads a label. */
export function wagePhrase(cpPerDay: number): string {
  return cpPerDay === 0 ? 'no wage' : `${formatCopper(cpPerDay)} a day`;
}

/**
 * The short form of {@link sharePhrase}, for a label, a badge, or a crowded line: `half share`, `30% share`, or
 * `no share`. Capitalize it where it leads a label.
 */
export function shareShort(percent: number): string {
  if (percent === 0) return 'no share';
  if (percent === 50) return 'half share';
  if (percent === 100) return 'full share';
  return `${percent}% share`;
}

/** A retainer's share of treasure, as a percentage of a player character's: `a half share of treasure`. */
export function sharePhrase(percent: number): string {
  if (percent === 0) return 'no share of treasure';
  if (percent === 50) return 'a half share of treasure';
  if (percent === 100) return 'a full share of treasure';
  return `${percent}% of a full share of treasure`;
}

/** What a retainer works for: `1 gp a day and a half share of treasure`. */
export function termsPhrase(wageCpPerDay: number, sharePercent: number): string {
  return `${wagePhrase(wageCpPerDay)} and ${sharePhrase(sharePercent)}`;
}

/** Describe a span of real time in words: `30 minutes`, `1 hour 20 minutes`, `10 seconds`. */
export function formatRealTime(totalSeconds: number): string {
  const seconds = Math.round(totalSeconds);
  const parts: string[] = [];
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (days > 0) parts.push(count(days, 'day'));
  if (hours > 0) parts.push(count(hours, 'hour'));
  if (minutes > 0) parts.push(count(minutes, 'minute'));
  if (rest > 0 || parts.length === 0) parts.push(count(rest, 'second'));
  return parts.slice(0, 2).join(' ');
}

export type TimeUnitName = 'round' | 'turn' | 'day';

/** Convert an amount in one game time unit to rounds. */
export function toRounds(amount: number, unit: TimeUnitName): number {
  if (unit === 'round') return amount;
  if (unit === 'turn') return amount * ROUNDS_PER_TURN;
  return amount * ROUNDS_PER_DAY;
}

/**
 * Describe a duration given in rounds, using the largest game units that fit: `3 turns (30 minutes)`,
 * `1 round (10 seconds)`, `2 days`, `1 turn and 5 rounds (10 minutes 50 seconds)`.
 */
export function formatDurationRounds(rounds: number): string {
  const total = Math.max(0, Math.round(rounds));
  const days = Math.floor(total / ROUNDS_PER_DAY);
  const turns = Math.floor((total % ROUNDS_PER_DAY) / ROUNDS_PER_TURN);
  const restRounds = total % ROUNDS_PER_TURN;
  const parts: string[] = [];
  if (days > 0) parts.push(count(days, 'day'));
  if (turns > 0) parts.push(count(turns, 'turn'));
  if (restRounds > 0 || parts.length === 0) parts.push(count(restRounds, 'round'));
  const text = joinList(parts);
  if (days > 0) return text;
  return `${text} (${formatRealTime(total * SECONDS_PER_ROUND)})`;
}

/** Describe `n` units of game time: `formatDuration(3, 'turn')` gives `3 turns (30 minutes)`. */
export function formatDuration(amount: number, unit: TimeUnitName): string {
  if (unit === 'day') return count(amount, 'day');
  return formatDurationRounds(toRounds(amount, unit));
}

export interface GameClockOptions {
  /** Include seconds, as in `Day 2, 10:40:20`. */
  seconds?: boolean;
  /**
   * The hour of the day at which the game clock read zero, from [`clockStartHour`][clockStartHour]. With an hour, the
   * clock reads the time of day and the calendar day, which changes at midnight. `null` or absent reads the elapsed
   * time since the game began, for a record from before osrlib stated the hour.
   */
  startHour?: number | null;
}

/** Rounds in one hour of game time: six turns. */
const ROUNDS_PER_HOUR = ROUNDS_PER_TURN * 6;

/**
 * The hour of the day at which a game's clock read zero, worked back from one moment of the game: the player view's
 * `hour` and its `clock_rounds`. osrlib states the hour as the adventure's start hour plus the whole hours the clock
 * has run, wrapped at 24, so this returns the adventure's start hour exactly. It is time arithmetic, not a rule.
 *
 * @param hour - The hour of the day at that moment (0 to 23), or `null` on a view from before osrlib 2.19.0.
 * @param clockRounds - The game clock at that moment, in rounds.
 * @returns The start hour (0 to 23), or `null` when `hour` is `null` or absent.
 */
export function clockStartHour(hour: number | null | undefined, clockRounds: number): number | null {
  if (hour === null || hour === undefined) return null;
  const hours = Math.floor(Math.max(0, clockRounds) / ROUNDS_PER_HOUR);
  return (((hour - hours) % 24) + 24) % 24;
}

/**
 * The hour of the day at a moment of a game, as osrlib states it: the start hour plus the whole hours the clock has
 * run, wrapped at 24. The inverse of {@link clockStartHour}. It is time arithmetic, not a rule.
 *
 * @param startHour - The hour of the day at which the game's clock read zero (0 to 23).
 * @param clockRounds - The game clock at the moment, in rounds.
 * @returns The hour (0 to 23).
 */
export function clockHour(startHour: number, clockRounds: number): number {
  return (startHour + Math.floor(Math.max(0, clockRounds) / ROUNDS_PER_HOUR)) % 24;
}

/**
 * Format the game clock as `Day 2, 10:40`. Without `startHour`, day 1 begins at round 0 and the clock reads the
 * time elapsed since the game began. With it, the clock reads the time of day, and the day changes at midnight, so a
 * game that starts at 08:00 reads `Day 2, 00:00` sixteen hours in. Each day is 8,640 rounds.
 */
export function formatGameClock(clockRounds: number, options: GameClockOptions = {}): string {
  const offsetRounds = Math.round(((options.startHour ?? 0) * 3600) / SECONDS_PER_ROUND);
  const total = Math.max(0, Math.round(clockRounds)) + offsetRounds;
  const day = Math.floor(total / ROUNDS_PER_DAY) + 1;
  const secondsIntoDay = (total % ROUNDS_PER_DAY) * SECONDS_PER_ROUND;
  const hours = Math.floor(secondsIntoDay / 3600);
  const minutes = Math.floor((secondsIntoDay % 3600) / 60);
  const seconds = secondsIntoDay % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  const clock = `${two(hours)}:${two(minutes)}`;
  return `Day ${day}, ${options.seconds ? `${clock}:${two(seconds)}` : clock}`;
}

/**
 * The game time elapsed at a clock reading, in at most two units with the largest first: `2 days 3 hours`,
 * `1 hour 20 minutes`, `40 minutes`. A zero unit is left out, so a whole day reads `3 days`.
 *
 * @param clockRounds - The game clock, in rounds.
 * @returns The duration, or `null` under one minute.
 */
export function formatElapsed(clockRounds: number): string | null {
  const totalMinutes = Math.floor((Math.max(0, Math.round(clockRounds)) * SECONDS_PER_ROUND) / 60);
  if (totalMinutes < 1) return null;
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const units: Array<[number, string]> =
    days > 0
      ? [
          [days, 'day'],
          [hours, 'hour'],
        ]
      : [
          [hours, 'hour'],
          [minutes, 'minute'],
        ];
  return units
    .filter(([amount]) => amount > 0)
    .map(([amount, unit]) => `${amount} ${amount === 1 ? unit : `${unit}s`}`)
    .join(' ');
}

/**
 * The elapsed time at a clock reading as a phrase for the middle of a sentence: `8 hours in`, or `at the start`
 * under one minute. For a record with no start hour, whose clock can't read the time of day.
 */
export function formatElapsedIn(clockRounds: number): string {
  const elapsed = formatElapsed(clockRounds);
  return elapsed === null ? 'at the start' : `${elapsed} in`;
}

/**
 * A clock reading shown on its own: the time of day, such as `Day 2, 10:40`, with a start hour, and otherwise the
 * elapsed time, such as `8 hours in` or `At the start`.
 */
export function formatClockReading(clockRounds: number, options: GameClockOptions = {}): string {
  if (options.startHour !== null && options.startHour !== undefined)
    return formatGameClock(clockRounds, options);
  const text = formatElapsedIn(clockRounds);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Whole turns that have passed at a clock reading, as osrlib's `GameClock.turns` counts them. */
export function clockTurns(clockRounds: number): number {
  return Math.floor(clockRounds / ROUNDS_PER_TURN);
}

/** Whole days that have passed at a clock reading, as osrlib's `GameClock.days` counts them. */
export function clockDays(clockRounds: number): number {
  return Math.floor(clockRounds / ROUNDS_PER_DAY);
}
