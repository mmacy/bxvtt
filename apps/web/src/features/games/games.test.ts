import { describe, expect, it } from 'vitest';
import type { TableSummary } from '@bxvtt/shared/protocol';
import { gameBadge, playedText, sortTables, withPeople, type Game } from './games';
import { gameSummary, person, refereedSummary } from './testing';

describe('sortTables', () => {
  it('puts the last played game first, and a game nobody has played by when it was made', () => {
    const old = gameSummary({ id: 'tbl_old', played: '2026-12-01T10:00:00Z' });
    const fresh = gameSummary({
      id: 'tbl_new',
      phase: 'lobby',
      played: null,
      created: '2026-12-20T10:00:00Z',
    });
    const mid = gameSummary({ id: 'tbl_mid', played: '2026-12-10T10:00:00Z' });
    expect(sortTables([old, mid, fresh]).games.map((game) => game.id)).toEqual([
      'tbl_new',
      'tbl_mid',
      'tbl_old',
    ]);
  });

  it('keeps finished games, and tables with a referee, out of the games that go on', () => {
    const finished = gameSummary({ id: 'tbl_done', phase: 'finished', result: 'won' });
    const tables: TableSummary[] = [
      finished,
      refereedSummary({ id: 'tbl_mine', role: 'referee' }),
      refereedSummary({ id: 'tbl_theirs', role: 'player' }),
    ];
    const sorted = sortTables(tables);
    expect(sorted.games).toEqual([]);
    expect(sorted.finished).toEqual([finished]);
    expect(sorted.refereed.map((table) => table.id)).toEqual(['tbl_mine']);
    expect(sorted.playing.map((table) => table.id)).toEqual(['tbl_theirs']);
  });
});

describe('gameBadge', () => {
  it.each<[Parameters<typeof gameSummary>[0], string]>([
    [{ phase: 'lobby' }, 'Not started'],
    [{ mode: 'town' }, 'In town'],
    [{ mode: 'exploring' }, 'Exploring'],
    [{ mode: 'encounter' }, 'Encounter'],
    [{ mode: 'battle' }, 'Battle'],
    [{ mode: 'tactical' }, 'Battle'],
    [{ phase: 'finished', mode: 'victory', result: 'won' }, 'Won'],
    [{ phase: 'finished', mode: 'game_over', result: 'lost' }, 'Lost'],
    [{ missing: true }, "Can't load"],
    [{ unreadable: true }, "Can't load"],
  ])('says where the game stands: %o', (options, label) => {
    expect(gameBadge(gameSummary(options)).label).toBe(label);
  });
});

describe('withPeople', () => {
  const me = person('Ana');
  const names = (...others: string[]): Game['card']['people'] => [me, ...others.map(person)];
  it.each([
    [[], null],
    [['Ben'], 'With Ben'],
    [['Ben', 'Cy'], 'With Ben and Cy'],
    [['Ben', 'Cy', 'Dee'], 'With Ben, Cy, and Dee'],
    [['Ben', 'Cy', 'Dee', 'Eli'], 'With Ben, Cy, and 2 more'],
  ])('names %j', (others, line) => {
    expect(withPeople(names(...others), me.user_id)).toBe(line);
  });
});

describe('playedText', () => {
  const now = new Date(2026, 11, 23, 9, 0);
  it.each([
    [new Date(2026, 11, 23, 9, 0), 'Played 1 minute ago'],
    [new Date(2026, 11, 23, 8, 20), 'Played 40 minutes ago'],
    [new Date(2026, 11, 23, 6, 0), 'Played 3 hours ago'],
    [new Date(2026, 11, 22, 23, 0), 'Played yesterday'],
    [new Date(2026, 11, 21, 8, 0), 'Played 2 days ago'],
    [new Date(2026, 11, 14, 8, 0), 'Played on 14 December'],
    [new Date(2025, 11, 14, 8, 0), 'Played on 14 December 2025'],
  ])('counts %s', (then, line) => {
    expect(playedText(then.toISOString(), now)).toBe(line);
  });
});

it('keeps a party in Your games until a loss with nobody to carry on', () => {
  const lost = { ...gameSummary({ phase: 'finished', result: 'lost' }), lasting: true };
  const fallen = { ...lost, carry_on: 'ready' as const };
  const won = { ...gameSummary({ phase: 'finished', result: 'won' }), lasting: true };
  const between = { ...won, phase: 'between' as const, game: null };
  const { games, finished } = sortTables([lost, fallen, won, between]);
  expect(finished).toEqual([lost]);
  expect(games.map((game) => gameBadge(game).label)).toEqual(['Fallen', 'Won', 'Between adventures']);
  expect(gameBadge({ ...between, unavailable: true }).label).toBe("Can't load");
});
