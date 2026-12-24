import { describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { matchesEveryTerm } from '@/ui';
import { asAdventure, type Adventure } from '../model/adventure';
import { buildBook } from './model';
import { find, findEntries, queryTerms, RESULT_LIMIT, snippetOf } from './find';
import { foldText } from '@/ui';

const drownedBell = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;
const entries = findEntries(buildBook(drownedBell));

describe('find', () => {
  it('finds nothing for a blank query', () => {
    expect(find(entries, '   ')).toEqual({ total: 0, results: [] });
  });

  it('counts every entry whose text the matcher matches', () => {
    for (const query of ['bell', 'drowned brother', 'causeway', 'Gashnak', 'xyzzy']) {
      const expected = entries.filter((entry) =>
        matchesEveryTerm(entry.folded.all, queryTerms(query)),
      ).length;
      expect(find(entries, query).total).toBe(expected);
    }
    expect(find(entries, 'xyzzy').total).toBe(0);
  });

  it('lists title matches first, then NPCs and factions, then the contents order', () => {
    const { results } = find(entries, 'marl');
    const titles = results.map((result) => result.entry.title);
    // Widow Marl's name matches, so she leads; the town's places name her too.
    expect(titles[0]).toBe('Widow Marl');
    const ranks = results.map((result) =>
      matchesEveryTerm(result.entry.folded.title, ['marl']) ? 0 : result.entry.roster ? 1 : 2,
    );
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });

  it('finds the town by its services and a level by its own wandering table', () => {
    const towns = (query: string, from = entries) =>
      find(from, query).results.map((result) => result.entry.title);
    // A place's name, its kind, and its text, and a person in town.
    for (const query of ['moneychanger', 'outfitter', 'brass scale', 'eel-catcher'])
      expect(towns(query)).toContain('Hollin Ferry');
    // The author's own lines, which The Drowned Bell has none of.
    const town = { ...drownedBell.town, services: ['A cooper who mends casks'] };
    const listed = findEntries(buildBook({ ...drownedBell, town }));
    expect(towns('casks', listed)).toContain('Hollin Ferry');
    expect(towns('stirges')).toContain('The Undercroft');
  });

  it('matches the overview by the adventure name its page prints, not by "Overview"', () => {
    expect(find(entries, 'overvi').total).toBe(0);
    expect(find(entries, 'drowned bell').results[0]?.entry.title).toBe('Overview');
  });

  it('finds a room by its ID and places it on its level', () => {
    const level = drownedBell.dungeons[0]?.levels[0];
    const area = level?.areas[0];
    if (area === undefined) throw new Error('The sample has a room.');
    const { results } = find(entries, area.id);
    expect(results[0]?.entry).toMatchObject({
      title: `1 ${area.name}`,
      pageLabel: 'The Undercroft',
      place: { page: 'level:priory:1', entry: `room:${area.id}` },
    });
  });

  it('matches without regard to case, accents, or curly quotes', () => {
    expect(find(entries, 'CORVANE’S').total).toBe(find(entries, "corvane's").total);
    expect(find(entries, "corvane's").total).toBeGreaterThan(0);
  });

  it(`shows at most ${RESULT_LIMIT} results and counts them all`, () => {
    const answer = find(entries, 'e');
    expect(answer.total).toBeGreaterThan(RESULT_LIMIT);
    expect(answer.results).toHaveLength(RESULT_LIMIT);
  });
});

describe('snippetOf', () => {
  const body = foldText(
    'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega and then some more words after the end of the alphabet so the text runs long.',
  );

  it('cuts around the first match with an ellipsis on each cut side', () => {
    const snippet = snippetOf(body, ['omega']);
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet).toContain('omega');
  });

  it('has no ellipsis on a side it did not cut', () => {
    const snippet = snippetOf(body, ['alpha']);
    expect(snippet.startsWith('Alpha')).toBe(true);
    expect(snippetOf(foldText('A short text.'), ['short'])).toBe('A short text.');
  });
});
