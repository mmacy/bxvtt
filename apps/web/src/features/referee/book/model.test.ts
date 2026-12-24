import { describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { areaKeyLabel } from '@/map/model';
import { asAdventure, type Adventure } from '../model/adventure';
import { buildBook, firstSixWords, neighbours, pageName, qualifiedLevelLabel, roomTitle } from './model';
import { adventureHasBook } from './offered';

const drownedBell = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;

/** A copy of the sample with some fields replaced. */
function variant(change: Partial<Adventure>): Adventure {
  return { ...structuredClone(drownedBell), ...change };
}

describe('buildBook', () => {
  it('orders the pages as the contents list them', () => {
    const book = buildBook(drownedBell);
    expect(book.pages.map((page) => [page.id, page.label])).toEqual([
      ['overview', 'Overview'],
      ['section:0', 'The priory and the bell'],
      ['section:1', 'The adventure in brief'],
      ['section:2', 'Running the Holm'],
      ['section:3', 'Getting there'],
      ['section:4', 'After the bell'],
      ['roster', 'NPCs and factions'],
      ['companions', 'Companions'],
      ['town', 'Hollin Ferry'],
      ['dungeon:priory', "The priory on Corvane's Holm"],
      ['level:priory:1', 'The Undercroft'],
      ['level:priory:2', 'The Crypts'],
      ['level:priory:3', 'The Drowned Belfry'],
    ]);
  });

  it('titles the pages and puts eyebrows over them', () => {
    const book = buildBook(drownedBell);
    const page = (id: string) => book.pages.find((p) => p.id === id);
    expect(page('overview')).toMatchObject({ title: 'The Drowned Bell', eyebrow: null });
    expect(page('section:0')).toMatchObject({ title: 'The priory and the bell', eyebrow: 'Background' });
    // An untitled section's kind is its title, so it has no eyebrow.
    expect(page('section:3')).toMatchObject({ title: 'Getting there', eyebrow: null, secondary: null });
    expect(page('roster')).toMatchObject({ count: 13 });
    expect(page('town')).toMatchObject({ eyebrow: 'Town' });
    expect(page('dungeon:priory')).toMatchObject({ eyebrow: 'Dungeon' });
    expect(page('level:priory:2')).toMatchObject({
      title: 'The Crypts',
      eyebrow: "The priory on Corvane's Holm, level 2",
      nested: true,
      count: drownedBell.dungeons[0]?.levels[1]?.areas.length,
    });
  });

  it('keeps the town page for a town with only services or only people for hire', () => {
    const town = {
      ...drownedBell.town,
      description: '',
      referee_notes: '',
      services: ['Moneychanger'],
      offered_services: [],
      features: [],
      retainers: null,
    };
    expect(buildBook(variant({ town })).pages.map((page) => page.id)).toContain('town');
    const bare = { ...town, services: [] };
    expect(buildBook(variant({ town: bare })).pages.map((page) => page.id)).not.toContain('town');
    for (const only of ['offered_services', 'features'] as const) {
      const one = { ...bare, [only]: drownedBell.town[only] };
      expect(buildBook(variant({ town: one })).pages.map((page) => page.id)).toContain('town');
    }
    const hiring = { ...bare, retainers: drownedBell.town.retainers };
    expect(buildBook(variant({ town: hiring })).pages.map((page) => page.id)).toContain('town');
  });

  it('leaves out a section with no text, and the roster and the companions when nobody is in them', () => {
    const sections = drownedBell.referee_sections.map((section, index) =>
      index === 1 ? { ...section, text: '  \n ' } : section,
    );
    const book = buildBook(variant({ referee_sections: sections, roster: [], characters: [] }));
    const ids = book.pages.map((page) => page.id);
    expect(ids).not.toContain('section:1');
    expect(ids).not.toContain('roster');
    expect(ids).not.toContain('companions');
    expect(ids).toContain('section:2');
  });

  it('leaves out a town with nothing written for it', () => {
    const town = {
      ...drownedBell.town,
      description: '',
      referee_notes: '',
      services: [],
      offered_services: [],
      features: [],
      retainers: null,
    };
    expect(buildBook(variant({ town })).pages.map((page) => page.id)).not.toContain('town');
  });

  it('tells untitled sections of one kind apart by their first six words', () => {
    const sections = [
      { kind: 'other', title: '', text: 'The tide comes in twice a day here.' },
      { kind: 'other', title: '', text: 'Bells.' },
      { kind: 'synopsis', title: '', text: 'One short summary.' },
    ] as Adventure['referee_sections'];
    const book = buildBook(variant({ referee_sections: sections }));
    const [first, second, third] = book.pages.filter((page) => page.kind === 'section');
    expect(first).toMatchObject({
      label: 'Notes',
      secondary: 'The tide comes in twice a…',
      eyebrow: 'The tide comes in twice a…',
    });
    expect(second).toMatchObject({ label: 'Notes', secondary: 'Bells.' });
    expect(third).toMatchObject({ label: 'Summary', secondary: null, eyebrow: null });
    expect(first && pageName(first)).toBe('Notes, The tide comes in twice a…');
  });

  it('names an unnamed dungeon and an unnamed level', () => {
    const dungeon = drownedBell.dungeons[0];
    if (dungeon === undefined) throw new Error('The sample has a dungeon.');
    const level = { ...dungeon.levels[0], name: '' } as Adventure['dungeons'][number]['levels'][number];
    const book = buildBook(variant({ dungeons: [{ ...dungeon, name: '', levels: [level] }] }));
    expect(book.pages.find((page) => page.kind === 'dungeon')).toMatchObject({ title: 'The dungeon' });
    expect(book.pages.find((page) => page.kind === 'level')).toMatchObject({
      title: 'Level 1',
      eyebrow: 'The dungeon',
    });
  });

  it('links each page to its neighbours', () => {
    const book = buildBook(drownedBell);
    expect(neighbours(book, 'overview').previous).toBeNull();
    expect(neighbours(book, 'overview').next?.id).toBe('section:0');
    expect(neighbours(book, 'level:priory:3').next).toBeNull();
    expect(neighbours(book, 'town').previous?.id).toBe('companions');
  });
});

describe('roomTitle', () => {
  it("labels a room with the key label the referee's map draws", () => {
    const level = drownedBell.dungeons[0]?.levels[1];
    if (level === undefined) throw new Error('The sample has a second level.');
    level.areas.forEach((area, index) => {
      expect(roomTitle(level, area)).toBe(`${areaKeyLabel(index)} ${area.name}`);
    });
    const third = level.areas[2];
    expect(third && roomTitle(level, third)).toBe("3 Founders' tomb");
  });
});

describe('qualifiedLevelLabel', () => {
  it('names the dungeon only when the adventure has two', () => {
    const dungeon = drownedBell.dungeons[0];
    const level = dungeon?.levels[0];
    if (dungeon === undefined || level === undefined) throw new Error('The sample has a level.');
    expect(qualifiedLevelLabel(drownedBell, dungeon, level)).toBe('The Undercroft');
    const tower = { ...dungeon, id: 'tower', name: 'The Gull Tower', levels: [{ ...level, name: '' }] };
    const two = variant({ dungeons: [dungeon, tower] });
    expect(qualifiedLevelLabel(two, dungeon, level)).toBe("The Undercroft in the priory on Corvane's Holm");
    const towerLevel = tower.levels[0];
    if (towerLevel === undefined) throw new Error('The tower has a level.');
    expect(qualifiedLevelLabel(two, tower, towerLevel)).toBe('Level 1 in the Gull Tower');
  });
});

describe('firstSixWords', () => {
  it('adds an ellipsis only when the text has more than six words', () => {
    expect(firstSixWords('one two three four five six')).toBe('one two three four five six');
    expect(firstSixWords(' one  two three four five six seven')).toBe('one two three four five six…');
  });
});

describe('adventureHasBook', () => {
  it('offers the module for written text and not for a bare dungeon', () => {
    expect(adventureHasBook(drownedBell)).toBe(true);
    const dungeon = drownedBell.dungeons[0];
    if (dungeon === undefined) throw new Error('The sample has a dungeon.');
    const bare: Adventure = {
      ...drownedBell,
      description: '',
      hooks: [],
      referee_sections: [],
      roster: [],
      characters: [],
      town: { ...drownedBell.town, description: '', referee_notes: '', retainers: null },
      dungeons: [
        {
          ...dungeon,
          description: '',
          referee_notes: '',
          levels: dungeon.levels.map((level) => ({
            ...level,
            description: '',
            referee_notes: '',
            guidance: '',
            areas: level.areas.map((area) => ({
              ...area,
              description: '',
              referee_notes: '',
              features: area.features.map((feature) => ({ ...feature, description: '', referee_notes: '' })),
            })),
          })),
        },
      ],
    };
    expect(adventureHasBook(bare)).toBe(false);
    expect(adventureHasBook({ ...bare, hooks: ['A ferryman owes you a favour.'] })).toBe(true);
  });
});
