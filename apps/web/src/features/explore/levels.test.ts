import { contextFromPlayerView } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { addPileAtParty, enteredArea, exploredLevel, mapFeature } from '@/app/testing/views';
import {
  areaCenterCell,
  buildPlayerLevel,
  lastPlacement,
  levelOptions,
  refereeSource,
  viewExtras,
  wanderingChipText,
  withPlacement,
} from './levels';

function exploring() {
  const snapshot = fixtureSnapshot('exploring', 'player');
  const game = snapshot.game;
  if (game === null) throw new Error('The fixture has no game.');
  return game;
}

describe('viewExtras', () => {
  it('puts the view’s stairs and features on the map, an area-wide one at the area’s middle, and marks emptied caches', () => {
    const level = exploredLevel({
      dungeon_id: 'priory',
      level_number: 1,
      areas: [
        enteredArea({
          id: 'hall',
          name: 'Hall',
          cells: [
            [0, 0],
            [1, 0],
            [2, 0],
          ],
        }),
      ],
      transitions: [{ kind: 'stairs_down', position: [2, 0], side: null }],
      features: [
        mapFeature({ id: 'feature:chest', description: 'A chest.', area_id: 'hall', emptied: true }),
        mapFeature({ id: 'feature:statue', kind: 'custom', description: 'A statue.', cell: [0, 0] }),
      ],
    });
    const extras = viewExtras(level);
    expect(extras.transitions).toEqual([{ kind: 'stairs_down', x: 2, y: 0, side: null }]);
    expect(extras.features).toEqual([
      expect.objectContaining({ id: 'feature:chest', kind: 'cache', x: 1, y: 0, emptied: true }),
      expect.objectContaining({ id: 'feature:statue', kind: 'custom', x: 0, y: 0, description: 'A statue.' }),
    ]);
  });
});

describe('areaCenterCell', () => {
  it('picks the cell nearest the middle of the area', () => {
    expect(
      areaCenterCell({
        cells: [
          [0, 0],
          [1, 0],
          [2, 0],
          [1, 1],
        ],
      }),
    ).toEqual([1, 0]);
    expect(areaCenterCell({ cells: [] })).toBeNull();
  });
});

describe('buildPlayerLevel', () => {
  it('builds the party’s level from the player view', () => {
    const game = exploring();
    const map = buildPlayerLevel(game.view, 'priory:1');
    expect(map?.layer).toBe('player');
    expect(map?.party).toEqual({ x: 14, y: 22, facing: 'north' });
    // The fallen statue is a feature of the whole area, so it sits at the area's middle.
    const statue = game.view.explored[0]?.features.find((feature) => feature.kind === 'custom');
    const area = game.view.explored[0]?.areas.find((a) => a.id === statue?.area_id);
    const middle = area ? areaCenterCell(area) : null;
    expect(statue?.cell).toBeNull();
    expect(middle).not.toBeNull();
    expect(map?.features).toContainEqual(
      expect.objectContaining({
        id: statue?.id,
        kind: 'custom',
        x: middle?.[0],
        y: middle?.[1],
        description: expect.stringMatching(/Saint Corvane/),
      }),
    );
  });

  it('marks a door the table learned is locked', () => {
    const game = exploring();
    const view = structuredClone(game.view);
    const level = view.explored[0];
    if (!level) throw new Error('No explored level.');
    level.edges['14,22:north'] = {
      kind: 'door',
      door_open: false,
      door_wedged: false,
      listen_rejections: {},
      pick_lock_rejections: {},
    };
    const map = buildPlayerLevel(view, 'priory:1', { 'priory:1:14,22:north': { locked: true } });
    const door = map?.edges.find((edge) => edge.key === '14,22:north')?.door;
    expect(door?.locked).toBe(true);
    expect(door?.stuck).toBeNull();
  });

  it('marks the entrance and names the entered areas from the player view', () => {
    const game = exploring();
    const map = buildPlayerLevel(game.view, 'priory:1');
    expect(map?.entrance).toEqual([14, 23]);
    expect(map?.areas.map((area) => area.name)).toEqual(['Gatehouse stair']);
  });

  it('shows the trap state the party knows on a cache, without a trigger', () => {
    const game = exploring();
    const view = structuredClone(game.view);
    const level = view.explored[0];
    if (!level) throw new Error('No explored level.');
    level.features.push(mapFeature({ id: 'feature:chest', cell: [14, 22], trap_state: 'found' }));
    const map = buildPlayerLevel(view, 'priory:1');
    expect(map?.features.find((feature) => feature.id === 'feature:chest')?.trap).toEqual({
      state: 'found',
      trigger: null,
      summary: 'Treasure trap',
    });
  });

  it('names a pile’s contents for the tooltip, one entry each, with the names the players know', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    addPileAtParty(
      snapshot,
      {
        coins: { pp: 0, gp: 30, ep: 0, sp: 0, cp: 0 },
        contents: [
          { item_id: 'holy_water', quantity: 2 },
          { item_id: 'gilded_skull', quantity: 1 },
        ],
      },
      { holy_water: ['vial of holy water', 'vials of holy water'] },
    );
    const view = snapshot.game?.view;
    if (!view) throw new Error('The fixture has no game.');
    const map = buildPlayerLevel(view, 'priory:1', {}, contextFromPlayerView(view));
    expect(map?.features.find((feature) => feature.kind === 'pile')?.contents).toEqual([
      '30 gold pieces',
      '2 vials of holy water',
      'something else',
    ]);
  });

  it('returns null for a level the party hasn’t mapped', () => {
    const game = exploring();
    expect(buildPlayerLevel(game.view, 'priory:3')).toBeNull();
  });
});

describe('levelOptions', () => {
  it('lists the levels on the party’s map for a player, and marks the party’s level', () => {
    const game = exploring();
    expect(levelOptions(game.view, null)).toEqual([
      { key: 'priory:1', dungeonId: 'priory', levelNumber: 1, partyHere: true },
    ]);
  });
});

describe('refereeSource', () => {
  it('needs both the referee state and an adventure document with dungeons', () => {
    const referee = fixtureSnapshot('exploring', 'referee').game?.referee ?? null;
    expect(refereeSource(referee, null)).toBeNull();
    expect(refereeSource(referee, { name: 'No dungeons' })).toBeNull();
    expect(refereeSource(null, { dungeons: [] })).toBeNull();
    expect(refereeSource(referee, { dungeons: [] })?.adventure.dungeons).toEqual([]);
  });
});

describe('wanderingChipText', () => {
  const document = (wandering: object, levelName?: string) => ({
    dungeons: [
      {
        id: 'priory',
        name: 'The priory',
        levels: [{ number: 1, ...(levelName === undefined ? {} : { name: levelName }), wandering }],
      },
    ],
  });
  const own = (label: string) => ({ chance_in_six: 1, interval_turns: 2, table: { label, rows: [] } });

  it('words the check as the shared check line does', () => {
    expect(
      wanderingChipText(document({ chance_in_six: 1, interval_turns: 2, table: null }), 'priory', 1),
    ).toBe('Wandering monsters: 1 in 6 every 2 turns');
    expect(
      wanderingChipText(document({ chance_in_six: 2, interval_turns: 1, table: null }), 'priory', 1),
    ).toBe('Wandering monsters: 2 in 6 every turn');
  });

  it('names a table whose label adds something to the level and the dungeon', () => {
    expect(wanderingChipText(document(own('Priory undercroft')), 'priory', 1)).toBe(
      'Wandering monsters: 1 in 6 every 2 turns (Priory undercroft)',
    );
  });

  it('leaves out a label that repeats the level or the dungeon', () => {
    expect(wanderingChipText(document(own('The priory')), 'priory', 1)).toBe(
      'Wandering monsters: 1 in 6 every 2 turns',
    );
    expect(wanderingChipText(document(own('The cellars'), 'The cellars'), 'priory', 1)).toBe(
      'Wandering monsters: 1 in 6 every 2 turns',
    );
    expect(wanderingChipText(document(own('Level 1')), 'priory', 1)).toBe(
      'Wandering monsters: 1 in 6 every 2 turns',
    );
  });

  it('shows no chip for a level with checks off, and still shows a chance of 0', () => {
    expect(
      wanderingChipText(document({ enabled: false, chance_in_six: 1, interval_turns: 2 }), 'priory', 1),
    ).toBeNull();
    expect(wanderingChipText(document({ chance_in_six: 0, interval_turns: 2 }), 'priory', 1)).toBe(
      'Wandering monsters: 0 in 6 every 2 turns',
    );
  });

  it('shows no chip for a level or document it lacks', () => {
    const doc = document({ chance_in_six: 1, interval_turns: 2 });
    expect(wanderingChipText(doc, 'priory', 2)).toBeNull();
    expect(wanderingChipText(doc, 'other', 1)).toBeNull();
    expect(wanderingChipText(null, 'priory', 1)).toBeNull();
    expect(
      wanderingChipText({ dungeons: [{ id: 'priory', levels: [{ number: 1 }] }] }, 'priory', 1),
    ).toBeNull();
  });
});

describe('a referee placing the party', () => {
  const moved = (code: string, x: number, y: number, seq: number) =>
    ({
      kind: 'game',
      seq,
      events: [{ event_type: 'party_moved', code, visibility: 'player', x, y, facing: 'north' }],
    }) as unknown as Parameters<typeof lastPlacement>[0][number];

  it('reads the newest move, and only a placement counts', () => {
    expect(lastPlacement([])).toBeNull();
    expect(lastPlacement([moved('exploration.party.placed', 4, 5, 1)])).toEqual({ x: 4, y: 5 });
    expect(
      lastPlacement([moved('exploration.party.placed', 4, 5, 1), moved('exploration.party.moved', 4, 6, 2)]),
    ).toBeNull();
  });

  it('marks the party to jump only where the referee placed it', () => {
    const game = exploring();
    const map = buildPlayerLevel(game.view, 'priory:1');
    const party = map?.party;
    if (!map || !party) throw new Error('No party on the map.');
    expect(withPlacement(map, { x: party.x, y: party.y })?.party).toMatchObject({ jump: true });
    expect(withPlacement(map, { x: party.x + 1, y: party.y })).toBe(map);
    expect(withPlacement(map, null)).toBe(map);
  });
});
