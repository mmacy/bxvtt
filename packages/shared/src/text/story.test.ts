import { describe, expect, it } from 'vitest';
import bell from '../../../../adventures/the-drowned-bell.json' with { type: 'json' };
import { emptyContext, extendContextWithReferee } from './context';
import {
  adventureGates,
  gateConditions,
  levelInDungeon,
  refereeAreaInSentence,
  triggerTitle,
  triggerTitles,
  type GateSource,
} from './story';

describe('triggerTitle', () => {
  it('reads a trigger ID in words with a capital first letter', () => {
    expect(triggerTitle({ id: 'gashnak_falls' })).toBe('Gashnak falls');
    expect(triggerTitle({ id: 'drain_folk_talk' })).toBe('Drain folk talk');
    expect(triggerTitle({ id: 'priory.bell-louder' })).toBe('Priory bell louder');
    expect(triggerTitle({ id: 'Act2_ending' })).toBe('Act2 ending');
  });

  it("uses the author's name when the trigger has one", () => {
    expect(triggerTitle({ id: 'gashnak_falls', name: 'Gashnak One-Ear dies' })).toBe('Gashnak One-Ear dies');
    expect(triggerTitle({ id: 'gashnak_falls', name: '  ' })).toBe('Gashnak falls');
  });
});

describe('refereeAreaInSentence', () => {
  it('reads a name that is only a key as the feed does, with no article and no final period', () => {
    expect(refereeAreaInSentence('12.')).toBe('12');
    expect(refereeAreaInSentence('(5)')).toBe('(5)');
    expect(refereeAreaInSentence('4a')).toBe('4a');
  });

  it('moves a key number to the end in parentheses', () => {
    expect(refereeAreaInSentence('4. Old kitchen')).toBe('the old kitchen (4)');
    expect(refereeAreaInSentence('11a. Drain Folk warren')).toBe('the Drain Folk warren (11a)');
    expect(refereeAreaInSentence('4) Old kitchen')).toBe('the old kitchen (4)');
    expect(refereeAreaInSentence('4: Old kitchen')).toBe('the old kitchen (4)');
    expect(refereeAreaInSentence('Guard post (5)')).toBe('the guard post (5)');
  });

  it('keeps an article and the capitals of a proper name', () => {
    expect(refereeAreaInSentence('Gatehouse stair')).toBe('the gatehouse stair');
    expect(refereeAreaInSentence('The bell pit')).toBe('the bell pit');
    expect(refereeAreaInSentence('Chapel of Saint Corvane')).toBe('the chapel of Saint Corvane');
  });
});

describe('levelInDungeon', () => {
  it('leads with the level as written and follows with the dungeon in a sentence', () => {
    expect(levelInDungeon({ name: 'The Pan Halls', number: 2 }, 'The Old Saltworks')).toBe(
      'The Pan Halls in the Old Saltworks',
    );
    expect(levelInDungeon({ name: 'Catacombs', number: 3 }, 'The Old Saltworks')).toBe(
      'Catacombs in the Old Saltworks',
    );
  });

  it('reads an unnamed level by its number, and a dungeon with no name as the dungeon', () => {
    expect(levelInDungeon({ name: '', number: 1 }, 'The Gull Tower')).toBe('Level 1 in the Gull Tower');
    expect(levelInDungeon({ number: 1 }, 'The Gull Tower')).toBe('Level 1 in the Gull Tower');
    expect(levelInDungeon({ name: null, number: 2 }, ' ')).toBe('Level 2 in the dungeon');
  });

  it('names a level once when it is named the same as its dungeon', () => {
    expect(levelInDungeon({ name: 'The Old Saltworks', number: 1 }, 'The Old Saltworks')).toBe(
      'The Old Saltworks',
    );
    expect(levelInDungeon({ name: 'old saltworks', number: 1 }, 'The Old Saltworks')).toBe('old saltworks');
  });
});

describe('adventureGates', () => {
  it('lists every gate of The Drowned Bell in document order, titled by where it is', () => {
    const gates = adventureGates(bell.payload as unknown as GateSource);
    expect(gates.map((g) => [g.title, g.place, g.cell, g.direction])).toEqual([
      [
        'Door to the chapel of Saint Corvane',
        "The Undercroft in the priory on Corvane's Holm",
        [18, 15],
        'north',
      ],
      ["Door to the prior's study", "The Crypts in the priory on Corvane's Holm", [26, 3], 'west'],
      ['Stairs down in the flooded stair', "The Crypts in the priory on Corvane's Holm", [19, 16], null],
      [
        'Stairs up in the foot of the flooded stair',
        "The Drowned Belfry in the priory on Corvane's Holm",
        [19, 16],
        null,
      ],
    ]);
    expect(gates[2]?.requires.condition).toEqual({
      condition_type: 'flag_equals',
      key: 'priory.sluice',
      value: 'open',
    });
  });

  it('names a door between two areas, a door in a corridor, and a transition in a corridor', () => {
    const area = (id: string, name: string, cells: number[][]) => ({ id, name, cells });
    const gate = { condition: { condition_type: 'flag_equals', key: 'k', value: 1 }, narrative: null };
    const adventure = {
      dungeons: [
        {
          id: 'd',
          name: 'Blackmoor',
          levels: [
            {
              number: 1,
              areas: [area('a', '4. Old kitchen', [[1, 1]]), area('b', 'Guard post (5)', [[1, 0]])],
              edges: {
                '1,1:north': { kind: 'door', door: { requires: gate } },
                '9,9:west': { kind: 'door', door: { requires: gate } },
                '1,1:west': { kind: 'door', door: { requires: null } },
              },
              transitions: [{ kind: 'trapdoor', position: [7, 7], requires: gate }],
            },
          ],
        },
      ],
    } as unknown as GateSource;
    expect(adventureGates(adventure).map((g) => g.title)).toEqual([
      'Door between the old kitchen (4) and the guard post (5)',
      'Door in a corridor',
      'Trapdoor in a corridor',
    ]);
  });
});

describe('titles that two parts share', () => {
  it('puts the ID after a trigger title that another trigger has', () => {
    const titles = triggerTitles([
      { id: 'dup_x' },
      { id: 'dup.x' },
      { id: 'gate-opens' },
      { id: 'gate_opens' },
      { id: 'alone' },
    ]);
    expect([...titles.values()]).toEqual([
      'Dup x (dup_x)',
      'Dup x (dup.x)',
      'Gate opens (gate-opens)',
      'Gate opens (gate_opens)',
      'Alone',
    ]);
  });

  it('names both triggers in the sentences that say what sets a flag', () => {
    const ctx = extendContextWithReferee(emptyContext(), {
      adventure: {
        triggers: ['dup_x', 'dup.x'].map((id) => ({
          id,
          when: { pattern_type: 'flag_set', key: 'rev.d', value: 'one' },
          conditions: [],
          repeatable: false,
          consequences: [{ command_type: 'set_flag', key: 'rev.e', value: 1 }],
        })),
        quests: [],
        dungeons: [],
      },
    } as never);
    expect(ctx.flags?.['rev.e']?.setBy).toEqual(['the trigger Dup x (dup_x)', 'the trigger Dup x (dup.x)']);
    expect(ctx.triggers).toEqual({ dup_x: 'Dup x (dup_x)', 'dup.x': 'Dup x (dup.x)' });
  });

  it('puts the cell after a gate title that another gate has', () => {
    const gate = { condition: { condition_type: 'flag_equals', key: 'k', value: 1 }, narrative: null };
    const adventure = {
      dungeons: [
        {
          id: 'd',
          name: 'Blackmoor',
          levels: [
            {
              number: 1,
              areas: [],
              edges: {
                '9,9:west': { kind: 'door', door: { requires: gate } },
                '3,4:north': { kind: 'door', door: { requires: gate } },
              },
              transitions: [],
            },
          ],
        },
      ],
    } as unknown as GateSource;
    expect(adventureGates(adventure).map((g) => g.title)).toEqual([
      'Door in a corridor (cell 3, 4, north side)',
      'Door in a corridor (cell 9, 9, west side)',
    ]);
  });
});

describe('gateConditions', () => {
  const lit = { condition_type: 'flag_equals', key: 'lit', value: true, negate: false } as const;
  const open = { ...lit, key: 'open' };

  it('reads a gate with one condition and a gate with a list', () => {
    expect(gateConditions({ condition: lit })).toEqual([lit]);
    expect(gateConditions({ condition: null, conditions: [lit, open] })).toEqual([lit, open]);
  });
});
