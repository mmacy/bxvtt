import { describe, expect, it } from 'vitest';
import { describeTarget, refereeNotesLine } from './describe';
import { fixture, fixtureLevel } from './fixtures/fixtures';
import { fromPlayerView, fromRefereeView, type LevelMap, type MapFeature, type MapTransition } from './model';

const explored = fixture('showcase-explored');
const refereeMap = fromRefereeView(fixtureLevel(explored, 'vault', 1), explored.referee.dungeon_state, {
  dungeonId: 'vault',
});
const playerMap = ((): LevelMap => {
  const map = fromPlayerView(explored.view);
  if (!map) throw new Error('No player map.');
  return map;
})();

function feature(fields: Partial<MapFeature>): MapFeature {
  return {
    id: 'chest',
    kind: 'cache',
    x: 0,
    y: 0,
    areaWide: false,
    areaId: null,
    description: '',
    emptied: false,
    found: null,
    trap: null,
    contents: [],
    refereeNotes: null,
    known: true,
    ...fields,
  };
}

const describeFeature = (f: MapFeature, map: LevelMap) =>
  describeTarget({ kind: 'feature', feature: f }, map);

describe('the feature tooltip', () => {
  it('shows the referee what a cache holds and the start of the referee notes, last before the unseen line', () => {
    const notes = 'The chest is false-bottomed. '.repeat(6).trim();
    const chest = feature({
      description: 'An iron-bound chest.',
      contents: ['40 gp', 'a dagger'],
      refereeNotes: notes,
      known: false,
    });
    expect(describeFeature(chest, refereeMap)).toEqual({
      title: 'Treasure',
      lines: [
        'An iron-bound chest.',
        'Holds: 40 gp, a dagger',
        `Referee notes: ${notes.slice(0, 120).trimEnd()}…`,
        'Unseen by the party.',
      ],
    });
  });

  it("calls a hidden trap a trap before play, and keeps its trigger and effect, while play says it isn't found", () => {
    const area = refereeMap.areas[0];
    if (!area) throw new Error('The fixture has no area.');
    const trap = { state: 'hidden' as const, trigger: 'enter' as const, summary: '1d6 damage' };
    const map = { ...refereeMap, areas: [{ ...area, trap }, ...refereeMap.areas.slice(1)] };
    const cell = area.cells[0];
    if (!cell) throw new Error('The area has no cell.');
    const [x, y] = cell;
    const target = {
      kind: 'cell' as const,
      x,
      y,
      known: true,
      floor: true,
      areaId: area.id,
      direction: null,
    };
    const lines = (beforePlay: boolean) => describeTarget(target, map, { beforePlay })?.lines ?? [];
    expect(lines(true)).toEqual(expect.arrayContaining(['Trap', 'Springs on entry', '1d6 damage']));
    expect(lines(true)).not.toContain('Trap, not yet found');
    expect(lines(false)).toContain('Trap, not yet found');
  });

  it('leaves out an empty referee notes line', () => {
    expect(refereeNotesLine('')).toBeNull();
    expect(refereeNotesLine('  ')).toBeNull();
    expect(refereeNotesLine('Short.')).toBe('Referee notes: Short.');
  });

  it('shows a pile the same on both layers: its title, then one capitalized line per entry', () => {
    const pile = feature({
      id: 'pile@0,0',
      kind: 'pile',
      contents: ['10 gold pieces', 'a set of thieves’ tools', 'a torch'],
    });
    const expected = {
      title: 'Dropped goods',
      lines: ['10 gold pieces', 'A set of thieves’ tools', 'A torch'],
    };
    expect(describeFeature(pile, playerMap)).toEqual(expected);
    expect(describeFeature(pile, refereeMap)).toEqual(expected);
  });

  it('titles an emptied cache as treasure, says it is emptied, and drops its trap on both layers', () => {
    const trap = { state: 'found' as const, trigger: 'open' as const, summary: '1d6 damage' };
    const chest = feature({
      description: 'A heavy hasp holds the lid shut.',
      emptied: true,
      trap,
      contents: ['40 gp'],
      refereeNotes: 'The key is in the well.',
    });
    expect(
      describeFeature(
        { ...chest, contents: [], refereeNotes: null, trap: { ...trap, trigger: null } },
        playerMap,
      ),
    ).toEqual({
      title: 'Treasure',
      lines: ['A heavy hasp holds the lid shut.', 'Emptied.'],
    });
    expect(describeFeature(chest, refereeMap)).toEqual({
      title: 'Treasure',
      lines: [
        'A heavy hasp holds the lid shut.',
        'Holds: 40 gp',
        'Emptied.',
        'Referee notes: The key is in the well.',
      ],
    });
  });

  it('never shows a player a referee notes line', () => {
    const chest = feature({ description: 'A chest.', refereeNotes: 'Holds the key.' });
    expect(describeFeature(chest, playerMap)?.lines).toEqual(['A chest.']);
  });

  it('names a construction trick for the referee, and only something odd for the players', () => {
    expect(describeFeature(feature({ kind: 'trick', found: false }), refereeMap)?.title).toBe(
      'Construction trick, not found',
    );
    expect(describeFeature(feature({ kind: 'trick', found: true }), refereeMap)?.title).toBe(
      'Construction trick',
    );
    expect(describeFeature(feature({ kind: 'trick', found: true }), playerMap)?.title).toBe('Something odd');
  });
});

describe('gated ways', () => {
  const stairs: MapTransition = {
    id: 'stairs_down@0,0',
    kind: 'stairs_down',
    x: 0,
    y: 0,
    side: null,
    to: null,
    gated: true,
    known: true,
  };

  it('tells the referee a gate opens on its condition', () => {
    expect(describeTarget({ kind: 'transition', transition: stairs }, refereeMap)?.lines).toEqual([
      'Opens only when its condition is met.',
    ]);
  });

  it('says a gated door opens only on its condition', () => {
    const door = {
      open: false,
      wedged: false,
      locked: false,
      unlocked: false,
      stuck: false,
      secret: false,
      discovered: null,
      gated: true,
      trap: null,
      held: false,
      wizardLocked: false,
    };
    const target = (map: LevelMap) =>
      describeTarget(
        {
          kind: 'edge',
          edge: { key: '0,0:north', x: 0, y: 0, side: 'north', kind: 'door', door },
          cell: { x: 0, y: 0 },
          side: 'north',
          direction: null,
        },
        map,
      );
    expect(target(refereeMap)?.lines).toEqual(['Closed, opens only when its condition is met.']);
  });
});

describe('a trapped door', () => {
  const door = (trap: 'found' | 'sprung' | 'removed' | null) => ({
    open: false,
    wedged: false,
    locked: true,
    unlocked: false,
    stuck: null,
    secret: null,
    discovered: null,
    gated: null,
    trap,
    held: false,
    wizardLocked: false,
  });
  const describeDoor = (trap: 'found' | 'sprung' | 'removed' | null) =>
    describeTarget(
      {
        kind: 'edge',
        edge: { key: '0,0:north', x: 0, y: 0, side: 'north', kind: 'door', door: door(trap) },
        cell: { x: 0, y: 0 },
        side: 'north',
        direction: 'north',
      },
      playerMap,
    );

  it("adds the trap's state after the door's own, before where it lies, and nothing about what it does", () => {
    expect(describeDoor('found')).toEqual({
      title: 'Door',
      lines: ['Closed, locked.', 'Trapped', 'To the north of the party.'],
    });
    expect(describeDoor('sprung')?.lines).toEqual([
      'Closed, locked.',
      'Trap sprung',
      'To the north of the party.',
    ]);
  });

  it('words a trap the referee disarmed as Trap disarmed', () => {
    expect(describeDoor('removed')?.lines).toEqual([
      'Closed, locked.',
      'Trap disarmed',
      'To the north of the party.',
    ]);
  });

  it('adds no line for a door with no known trap', () => {
    expect(describeDoor(null)?.lines).toEqual(['Closed, locked.', 'To the north of the party.']);
  });
});

describe('a door held or wizard locked, and a trap beyond an open side', () => {
  const edgeTarget = (edge: Parameters<typeof describeTarget>[0] & { kind: 'edge' }) =>
    describeTarget(edge, playerMap);
  const door = (fields: {
    open?: boolean;
    held?: boolean;
    wizardLocked?: boolean;
    trap?: 'found' | null;
  }) => ({
    open: fields.open ?? false,
    wedged: false,
    locked: null,
    unlocked: null,
    stuck: null,
    secret: null,
    discovered: null,
    gated: null,
    trap: fields.trap ?? null,
    held: fields.held ?? false,
    wizardLocked: fields.wizardLocked ?? false,
  });
  const at = { cell: { x: 0, y: 0 }, side: 'north' as const, direction: null };

  it('says a door is held shut by magic and wizard locked, after its summary', () => {
    const target = edgeTarget({
      kind: 'edge',
      edge: {
        key: '0,0:north',
        x: 0,
        y: 0,
        side: 'north',
        kind: 'door',
        door: door({ held: true, wizardLocked: true }),
      },
      ...at,
    });
    expect(target?.lines).toEqual(['Closed.', 'Held shut by magic.', 'Wizard locked.']);
  });

  it('names a trap beyond an open side, and beyond an open door', () => {
    const opening = edgeTarget({
      kind: 'edge',
      edge: { key: '0,0:north', x: 0, y: 0, side: 'north', kind: 'open', door: null, trap: 'found' },
      ...at,
    });
    expect(opening).toEqual({ title: 'Opening', lines: ['Trapped', 'A known trap lies beyond this side.'] });
    const openDoor = edgeTarget({
      kind: 'edge',
      edge: {
        key: '0,0:north',
        x: 0,
        y: 0,
        side: 'north',
        kind: 'door',
        door: door({ open: true, trap: 'found' }),
      },
      ...at,
    });
    expect(openDoor).toEqual({
      title: 'Door',
      lines: ['Open.', 'Trapped', 'A known trap lies beyond this side.'],
    });
  });
});

describe('the player map from a view', () => {
  it('reads a held door, a wizard lock, and a trap on an open side, and shows none on a view without the fields', () => {
    const view = structuredClone(explored.view);
    const level = view.explored[0];
    if (!level) throw new Error('No level.');
    const doorKey = Object.keys(level.edges).find((key) => level.edges[key]?.kind === 'door');
    const openKey = Object.keys(level.edges).find((key) => level.edges[key]?.kind === 'open');
    if (doorKey === undefined || openKey === undefined) throw new Error('No door or opening.');
    const doorEdge = level.edges[doorKey];
    const openEdge = level.edges[openKey];
    if (!doorEdge || !openEdge) throw new Error('No edge.');
    const before = fromPlayerView(view, `${level.dungeon_id}:${level.level_number}`);
    expect(before?.edges.find((e) => e.key === doorKey)?.door).toMatchObject({
      held: false,
      wizardLocked: false,
    });
    expect(before?.edges.find((e) => e.key === openKey)?.trap ?? null).toBeNull();
    doorEdge.door_held = true;
    doorEdge.door_wizard_locked = true;
    openEdge.trap_state = 'sprung';
    const after = fromPlayerView(view, `${level.dungeon_id}:${level.level_number}`);
    expect(after?.edges.find((e) => e.key === doorKey)?.door).toMatchObject({
      held: true,
      wizardLocked: true,
    });
    expect(after?.edges.find((e) => e.key === openKey)?.trap).toBe('sprung');
  });
});
