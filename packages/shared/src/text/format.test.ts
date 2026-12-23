import { describe, expect, it } from 'vitest';
import codes from './data/codes.json' with { type: 'json' };
import {
  abilityLabel,
  areaNameInSentence,
  areaPlace,
  alignmentLabel,
  battleActionLabel,
  battleMoveLabel,
  classLabel,
  clockDays,
  clockHour,
  clockStartHour,
  clockTurns,
  coinLabel,
  conditionGained,
  conditionLabel,
  count,
  directionLabel,
  doorStateFromEdge,
  doorStateLabel,
  facingLabel,
  formatCoins,
  formatDice,
  formatDiceTotal,
  formatDuration,
  formatDurationRounds,
  formatFeet,
  formatClockReading,
  roomName,
  roomNameAfterKey,
  formatElapsed,
  formatElapsedIn,
  formatGameClock,
  formatInteger,
  healingServiceLabel,
  itemTypeLabel,
  joinList,
  languageLabel,
  levelInSentence,
  levelIsDungeon,
  levelLabel,
  ordinal,
  pluralize,
  saveLabel,
  sessionModeDescription,
  sessionModeLabel,
  signed,
  stanceLabel,
  timeUnitLabel,
  toRounds,
  withArticle,
  CONDITION_VALUES,
  SESSION_MODE_VALUES,
} from './index';

describe('number and list formatters', () => {
  it.each([
    [1, '1st'],
    [2, '2nd'],
    [3, '3rd'],
    [4, '4th'],
    [11, '11th'],
    [12, '12th'],
    [13, '13th'],
    [21, '21st'],
    [22, '22nd'],
    [101, '101st'],
    [111, '111th'],
  ])('ordinal(%i)', (n, expected) => {
    expect(ordinal(n)).toBe(expected);
  });

  it('joins lists with and', () => {
    expect(joinList([])).toBe('');
    expect(joinList(['a'])).toBe('a');
    expect(joinList(['a', 'b'])).toBe('a and b');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b, and c');
    expect(joinList(['a', 'b', 'c'], 'or')).toBe('a, b, or c');
  });

  it('pluralizes regular and irregular nouns', () => {
    expect(pluralize('torch')).toBe('torches');
    expect(pluralize('goblin')).toBe('goblins');
    expect(pluralize('wolf')).toBe('wolves');
    expect(pluralize('thief')).toBe('thieves');
    expect(pluralize('dwarf')).toBe('dwarves');
    expect(pluralize('ghoul')).toBe('ghouls');
    expect(pluralize('flask of oil')).toBe('flasks of oil');
    expect(pluralize('berry')).toBe('berries');
    expect(pluralize('key')).toBe('keys');
    expect(count(1, 'torch')).toBe('1 torch');
    expect(count(3, 'torch')).toBe('3 torches');
    expect(count(2, 'Hit Die', 'Hit Dice')).toBe('2 Hit Dice');
    expect(count(1500, 'point')).toBe('1,500 points');
  });

  it('chooses a or an', () => {
    expect(withArticle('goblin')).toBe('a goblin');
    expect(withArticle('orc')).toBe('an orc');
    expect(withArticle('unicorn')).toBe('a unicorn');
    expect(withArticle('owl bear')).toBe('an owl bear');
  });

  it('signs modifiers', () => {
    expect(signed(2)).toBe('+2');
    expect(signed(0)).toBe('+0');
    expect(signed(-1)).toBe('−1');
  });

  it('formats distances, dice, and coins', () => {
    expect(formatFeet(20)).toBe('20 feet');
    expect(formatFeet(1)).toBe('1 foot');
    expect(formatFeet(30, 'short')).toBe("30'");
    expect(formatDice(' 2D6 + 1 ')).toBe('2d6+1');
    expect(formatDice('2d6+1x10')).toBe('2d6+1x10');
    expect(formatDiceTotal('2d6+1', [4, 5], 10)).toBe('2d6+1: 4 + 5, +1 = 10');
    expect(formatCoins({ gp: 25, sp: 10, cp: 50 })).toBe('25 gp, 10 sp, 50 cp');
    expect(formatCoins({ pp: 1, gp: 1 }, 'long')).toBe('1 platinum piece, 1 gold piece');
    expect(formatCoins({})).toBe('0 gp');
    expect(formatInteger(17820)).toBe('17,820');
  });
});

describe('game time', () => {
  const clock = codes.clock;

  it('uses the constants that osrlib uses', () => {
    expect(clock.seconds_per_round).toBe(10);
    expect(clock.rounds_per_turn).toBe(60);
    expect(clock.turns_per_day).toBe(144);
    expect(clock.rounds_per_day).toBe(8640);
  });

  it('counts whole turns and days as osrlib does', () => {
    for (const sample of clock.samples) {
      expect(clockTurns(sample.rounds), `${sample.rounds} rounds`).toBe(sample.turns);
      expect(clockDays(sample.rounds), `${sample.rounds} rounds`).toBe(sample.days);
    }
  });

  it('converts game time units to rounds as osrlib does', () => {
    for (const step of clock.advance) {
      expect(
        toRounds(step.amount, step.unit as 'round' | 'turn' | 'day'),
        `${step.amount} ${step.unit}`,
      ).toBe(step.rounds);
    }
  });

  it.each([
    [0, 'Day 1, 00:00'],
    [1, 'Day 1, 00:00'],
    [6, 'Day 1, 00:01'],
    [60, 'Day 1, 00:10'],
    [360, 'Day 1, 01:00'],
    [8639, 'Day 1, 23:59'],
    [8640, 'Day 2, 00:00'],
    [8640 + 3840, 'Day 2, 10:40'],
    [17820, 'Day 3, 01:30'],
  ])('formats %i rounds as %s', (rounds, expected) => {
    expect(formatGameClock(rounds)).toBe(expected);
  });

  it('can show seconds and shift the dial', () => {
    expect(formatGameClock(8640 + 3841, { seconds: true })).toBe('Day 2, 10:40:10');
    expect(formatGameClock(0, { startHour: 6 })).toBe('Day 1, 06:00');
    expect(formatGameClock(8640 - 360, { startHour: 6 })).toBe('Day 2, 05:00');
  });

  it('reads the time of day from a start hour, with the day changing at midnight', () => {
    // A game on the bell starts at 08:00. A night's rest is 48 turns, or 8 hours.
    expect(formatGameClock(0, { startHour: 8 })).toBe('Day 1, 08:00');
    expect(formatGameClock(48 * 60, { startHour: 8 })).toBe('Day 1, 16:00');
    expect(formatGameClock(96 * 60, { startHour: 8 })).toBe('Day 2, 00:00');
    expect(formatGameClock(96 * 60 - 1, { startHour: 8 })).toBe('Day 1, 23:59');
    expect(formatGameClock(3840 + 8640, { startHour: null })).toBe('Day 2, 10:40');
  });

  it.each([
    [0, null],
    [5, null],
    [6, '1 minute'],
    [240, '40 minutes'],
    [360, '1 hour'],
    [480, '1 hour 20 minutes'],
    [1806, '5 hours 1 minute'],
    [2880, '8 hours'],
    [8640 + 360, '1 day 1 hour'],
    [2 * 8640 + 1080 + 50, '2 days 3 hours'],
    [3 * 8640 + 59, '3 days'],
  ])('words %i rounds elapsed as %s', (rounds, expected) => {
    expect(formatElapsed(rounds)).toBe(expected);
  });

  it('reads a clock with no start hour as the time elapsed', () => {
    expect(formatClockReading(2880)).toBe('8 hours in');
    expect(formatClockReading(0, { startHour: null })).toBe('At the start');
    expect(formatClockReading(2880, { startHour: 8 })).toBe('Day 1, 16:00');
    expect(formatElapsedIn(0)).toBe('at the start');
    expect(formatElapsedIn(240)).toBe('40 minutes in');
  });

  it('works the start hour back from the hour and the clock', () => {
    expect(clockStartHour(null, 5000)).toBeNull();
    expect(clockStartHour(undefined, 5000)).toBeNull();
    expect(clockStartHour(8, 0)).toBe(8);
    expect(clockStartHour(8, 359)).toBe(8);
    expect(clockStartHour(9, 360)).toBe(8);
    expect(clockStartHour(0, 96 * 60)).toBe(8);
    for (let start = 0; start < 24; start += 1) {
      for (const rounds of [0, 1, 359, 360, 361, 3599, 8639, 8640, 8641, 17280 + 4321, 123457]) {
        // osrlib's GameSession.hour: (start_hour + rounds // 360) % 24.
        const hour = (start + Math.floor(rounds / 360)) % 24;
        expect(clockStartHour(hour, rounds), `${start} at ${rounds}`).toBe(start);
        expect(clockHour(start, rounds), `${start} at ${rounds}`).toBe(hour);
        expect(formatGameClock(rounds, { startHour: start }).slice(-5, -3)).toBe(
          String(hour).padStart(2, '0'),
        );
      }
    }
  });

  it.each([
    [1, 'round', '1 round (10 seconds)'],
    [5, 'round', '5 rounds (50 seconds)'],
    [6, 'round', '6 rounds (1 minute)'],
    [1, 'turn', '1 turn (10 minutes)'],
    [3, 'turn', '3 turns (30 minutes)'],
    [6, 'turn', '6 turns (1 hour)'],
    [7, 'turn', '7 turns (1 hour 10 minutes)'],
    [48, 'turn', '48 turns (8 hours)'],
    [1, 'day', '1 day'],
    [2, 'day', '2 days'],
  ] as const)('formats %i %s as %s', (amount, unit, expected) => {
    expect(formatDuration(amount, unit)).toBe(expected);
  });

  it('formats a duration in rounds with the largest units that fit', () => {
    expect(formatDurationRounds(61)).toBe('1 turn and 1 round (10 minutes 10 seconds)');
    expect(formatDurationRounds(8640)).toBe('1 day');
    expect(formatDurationRounds(8640 + 60)).toBe('1 day and 1 turn');
    expect(formatDurationRounds(0)).toBe('0 rounds (0 seconds)');
  });
});

describe('labels', () => {
  it('labels session modes in sentence case, and describes the ones that end a game', () => {
    expect(sessionModeLabel('game_over')).toBe('Game over');
    expect(sessionModeLabel('exploring')).toBe('Exploring');
    for (const mode of SESSION_MODE_VALUES)
      expect(sessionModeDescription(mode) !== '').toBe(mode === 'game_over' || mode === 'victory');
    expect(sessionModeLabel('hyper_mode')).toBe('Hyper mode');
  });

  it('labels every condition', () => {
    expect(conditionLabel('lycanthropy_incubation')).toBe('Lycanthropy incubating');
    expect(conditionGained('petrified')).toBe('is turned to stone');
    for (const condition of CONDITION_VALUES) {
      expect(conditionLabel(condition)).toMatch(/^[A-Z]/);
      expect(conditionLabel(condition)).not.toContain('_');
    }
  });

  it('names abilities, saves, alignments, classes, languages, coins, and item types', () => {
    expect(abilityLabel('str')).toBe('Strength');
    expect(abilityLabel('cha', 'short')).toBe('CHA');
    expect(saveLabel('breath')).toBe('Dragon breath');
    expect(saveLabel('paralysis', 'short')).toBe('Paralysis');
    expect(alignmentLabel('chaotic')).toBe('Chaotic');
    expect(classLabel('magic_user')).toBe('Magic-User');
    expect(classLabel('elf')).toBe('Elf');
    expect(languageLabel('doppelganger')).toBe('Doppelgänger');
    expect(languageLabel('alignment_lawful')).toBe('Lawful alignment tongue');
    expect(coinLabel('gp')).toBe('Gold pieces');
    expect(itemTypeLabel('magic_item')).toBe('Magic item');
    expect(healingServiceLabel('raise_dead')).toBe('Raise dead');
  });

  it('names doors, bearings, actions, moves, directions, facings, and time units', () => {
    expect(doorStateLabel('stuck')).toBe('Stuck');
    expect(doorStateFromEdge({ kind: 'door', door_open: false, door_wedged: false })).toBe('closed');
    expect(doorStateFromEdge({ kind: 'door', door_open: true, door_wedged: true })).toBe('wedged');
    expect(doorStateFromEdge({ kind: 'wall' })).toBe('wall');
    expect(stanceLabel('indifferent')).toBe('Indifferent');
    expect(battleActionLabel('turn_undead')).toBe('Turn undead');
    expect(battleActionLabel('give_item')).toBe('Give an item');
    expect(battleMoveLabel('fighting_withdrawal')).toBe('Fighting withdrawal');
    expect(directionLabel('south')).toBe('South');
    expect(facingLabel('west')).toBe('facing west');
    expect(timeUnitLabel('turn')).toBe('Turns (10 minutes)');
  });
});

describe('a rolled room named only by its key (165)', () => {
  it('reads Room and the key, as a proper name, in a heading and in a sentence', () => {
    expect(roomName('4')).toBe('Room 4');
    expect(roomName('1-2')).toBe('Room 1-2');
    expect(roomName('Guard post 4')).toBe('Guard post 4');
    expect(roomName('12.')).toBe('12.');
    expect(areaPlace('4')).toBe('Room 4');
    expect(areaPlace('1-4')).toBe('Room 1-4');
    expect(areaPlace('Room 1-4')).toBe('Room 1-4');
    expect(areaNameInSentence('2-11b')).toBe('room 2-11b');
    expect(areaPlace('12.')).toBe('12');
  });

  it('shows the key label alone when the name is the label, and Room and the name when it differs', () => {
    expect(roomNameAfterKey('4', '4')).toBeNull();
    expect(roomNameAfterKey('2', '1-2')).toBe('Room 1-2');
    expect(roomNameAfterKey('5', "Warden's office")).toBe("Warden's office");
  });
});

describe('level names (content part 2)', () => {
  it('finds a level named the same as its dungeon, whatever the capitals, spaces, or leading "The"', () => {
    expect(levelIsDungeon('The Old Saltworks', 'The Old Saltworks')).toBe(true);
    expect(levelIsDungeon('  old SALTWORKS ', 'The Old Saltworks')).toBe(true);
    expect(levelIsDungeon('The Old Saltworks', 'Old Saltworks')).toBe(true);
    expect(levelIsDungeon('The Pan Halls', 'The Old Saltworks')).toBe(false);
    expect(levelIsDungeon('Theatre', 'Atre')).toBe(false);
    expect(levelIsDungeon('', '')).toBe(false);
    expect(levelIsDungeon(undefined, 'The Old Saltworks')).toBe(false);
    expect(levelIsDungeon('The Old Saltworks', null)).toBe(false);
  });

  it('labels a named level as written and an unnamed one by its number', () => {
    expect(levelLabel('The Pan Halls', 2)).toBe('The Pan Halls');
    expect(levelLabel('Catacombs', 3)).toBe('Catacombs');
    expect(levelLabel('', 1)).toBe('Level 1');
    expect(levelLabel('   ', 4)).toBe('Level 4');
    expect(levelLabel(undefined, 2)).toBe('Level 2');
  });

  it('lowers only a leading "The" inside a sentence, and adds no article', () => {
    expect(levelInSentence('The Pan Halls', 2)).toBe('the Pan Halls');
    expect(levelInSentence('Catacombs', 3)).toBe('Catacombs');
    expect(levelInSentence('Upper Deck', 2)).toBe('Upper Deck');
    expect(levelInSentence('', 1)).toBe('level 1');
    expect(levelInSentence(null, 2)).toBe('level 2');
  });

  it('lowers only a whole leading word "The", and trims the name', () => {
    expect(levelInSentence('the Pan Halls', 2)).toBe('the Pan Halls');
    expect(levelInSentence('Theatre of Bones', 2)).toBe('Theatre of Bones');
    expect(levelInSentence('THE VAULT', 4)).toBe('the VAULT');
    expect(levelInSentence('  The Pan Halls  ', 2)).toBe('the Pan Halls');
    expect(levelInSentence(' \t ', 5)).toBe('level 5');
    expect(levelLabel('Theatre of Bones', 2)).toBe('Theatre of Bones');
    expect(levelLabel('THE VAULT', 4)).toBe('THE VAULT');
    expect(levelLabel('  The Pan Halls  ', 2)).toBe('The Pan Halls');
    expect(levelLabel(' \t ', 5)).toBe('Level 5');
  });
});
