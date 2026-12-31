import { describe, expect, it } from 'vitest';
import { describeTarget } from './describe';
import { fixture, fixtureLevel } from './fixtures/fixtures';
import {
  currentLevelKey,
  doorNow,
  fromPlayerView,
  fromLevelSpec,
  fromReferee,
  fromRefereeView,
  labelAnchor,
  playerLevelKeys,
  mapLight,
  type LevelMap,
} from './model';

const never = (): never => {
  throw new Error('no map');
};
const edge = (map: LevelMap, key: string) => map.edges.find((e) => e.key === key);
const explored = fixture('showcase-explored');
const referee = () =>
  fromRefereeView(fixtureLevel(explored, 'vault', 1), explored.referee.dungeon_state, {
    dungeonId: 'vault',
    light: { radiusFeet: 30 },
  });

describe('fromPlayerView', () => {
  it('builds the party level by default, with the party and its light', () => {
    const map = fromPlayerView(explored.view);
    expect(map?.key).toBe('vault:1');
    expect(map?.layer).toBe('player');
    expect(map?.party).toEqual({ x: 16, y: 15, facing: 'south' });
    expect(map?.light).toEqual({ radiusFeet: 30 });
    expect(map?.cells).toHaveLength(explored.view.explored[0]?.cells.length ?? -1);
    expect(map?.cells.every((c) => c.known && c.walked === null && c.areaId === null)).toBe(true);
  });

  const torch = explored.view.effects.find((effect) => effect.kind === 'light') ?? never();

  it.each([
    ['light', 'torch', 30],
    ['light', 'lantern', 60],
    ['light', null, 15],
    ['continual_light', null, 90],
    ['light', 'sword', 20],
  ] as const)('uses the radius of %s from %s', (kind, light_source, light_radius_feet) => {
    const effects = [{ ...torch, kind, light_source, light_radius_feet }];
    expect(fromPlayerView({ ...explored.view, effects })?.light).toEqual({ radiusFeet: light_radius_feet });
  });

  it('uses the largest radius on a living member and hides the ring when darkness falls', () => {
    const effects = [
      { ...torch, character_id: 'character-0002', light_radius_feet: 90 },
      { ...torch, light_radius_feet: 60 },
      torch,
    ];
    const party = explored.view.party.map((member) =>
      member.id === 'character-0002' ? { ...member, conditions: ['dead'] } : member,
    );
    const view = { ...explored.view, effects, party };
    expect(fromPlayerView(view)?.light).toEqual({ radiusFeet: 60 });
    expect(fromPlayerView({ ...view, party_light: 'none' })?.light).toBeNull();
  });

  it('draws no ring without a reported radius', () => {
    expect(fromPlayerView(fixture('showcase-dark').view)?.light).toBeNull();
    const effects = [{ ...torch, light_radius_feet: null }];
    expect(fromPlayerView({ ...explored.view, effects })?.light).toBeNull();
  });

  it('reports door state as the view does and leaves what players cannot know as null', () => {
    const map = fromPlayerView(explored.view);
    if (!map) throw new Error('no map');
    expect(edge(map, '16,9:north')?.door).toEqual({
      open: true,
      wedged: true,
      locked: null,
      unlocked: null,
      stuck: null,
      secret: null,
      discovered: null,
      gated: null,
      trap: null,
      held: false,
      wizardLocked: false,
    });
    expect(edge(map, '14,4:west')?.door?.open).toBe(true);
    expect(edge(map, '26,8:north')?.door?.open).toBe(false);
  });

  it("reads a door's known trap from the view, and a view without the field as no trap", () => {
    const view = structuredClone(explored.view);
    const level = view.explored[0];
    if (!level) throw new Error('no level');
    const edges = level.edges;
    const found = edges['16,9:north'];
    const sprung = edges['14,4:west'];
    if (!found || !sprung) throw new Error('no doors');
    found.trap_state = 'found';
    sprung.trap_state = 'sprung';
    const map = fromPlayerView(view);
    expect(edge(map ?? never(), '16,9:north')?.door?.trap).toBe('found');
    expect(edge(map ?? never(), '14,4:west')?.door?.trap).toBe('sprung');
    expect(edge(map ?? never(), '26,8:north')?.door?.trap).toBeNull();
    // A trap the referee disarmed shows as removed, and a view from osrlib 2.13.0 or earlier has no field.
    found.trap_state = 'removed';
    delete sprung.trap_state;
    const older = fromPlayerView(view);
    expect(edge(older ?? never(), '16,9:north')?.door?.trap).toBe('removed');
    expect(edge(older ?? never(), '14,4:west')?.door?.trap).toBeNull();
  });

  it('leaves the trap off every door of a referee map, which marks the trap on the area', () => {
    const doors = referee().edges.flatMap((e) => (e.door ? [e.door] : []));
    expect(doors.length).toBeGreaterThan(0);
    expect(doors.every((door) => door.trap === null)).toBe(true);
  });

  it('shows an unfound secret door as a wall and holds no transitions, features, or areas', () => {
    const map = fromPlayerView(explored.view);
    if (!map) throw new Error('no map');
    expect(edge(map, '24,17:west')?.kind).toBe('wall');
    expect(map.transitions).toEqual([]);
    expect(map.areas).toEqual([]);
    expect(map.features.map((f) => f.kind)).toEqual(['pile']);
    // Without names for its contents, a pile lists nothing rather than the view's raw strings.
    expect(map.features[0]).toMatchObject({ x: 6, y: 9, contents: [] });
  });

  it('names a pile’s contents with the names the client passes, and holds no referee notes', () => {
    const map = fromPlayerView(explored.view, undefined, {
      pileContents: (pile) => [`${pile.coins_gp_value} gp`, 'a dagger'],
      extras: { features: [{ id: 'feature:statue', kind: 'custom', x: 6, y: 8, description: 'A statue.' }] },
    });
    expect(map?.features.find((f) => f.kind === 'pile')?.contents).toEqual([
      `${Object.values(explored.view.piles)[0]?.coins_gp_value ?? -1} gp`,
      'a dagger',
    ]);
    // A player's map is built from the player view alone, so no feature on it has referee notes.
    expect(map?.features.length).toBe(2);
    expect(map?.features.every((f) => f.refereeNotes === null)).toBe(true);
  });

  it('names the areas a client passes, on known cells only, with no key numbers', () => {
    const level = fixtureLevel(explored, 'vault', 1);
    const known = new Set(explored.view.explored[0]?.cells.map(([x, y]) => `${x},${y}`));
    const entered = level.areas.filter((area) => area.cells.some(([x, y]) => known.has(`${x},${y}`)));
    const hidden = level.areas.find((area) => area.cells.every(([x, y]) => !known.has(`${x},${y}`)));
    const map = fromPlayerView(explored.view, undefined, {
      extras: { areas: level.areas.map((area) => ({ id: area.id, name: area.name, cells: area.cells })) },
    });
    if (!map) throw new Error('no map');
    expect(map.areas.map((area) => area.id)).toEqual(entered.map((area) => area.id));
    if (hidden) expect(map.areas.some((area) => area.id === hidden.id)).toBe(false);
    for (const area of map.areas) {
      expect(area.label).toBe('');
      expect(area.cells.every(([x, y]) => known.has(`${x},${y}`))).toBe(true);
      const anchorCell = `${Math.floor(area.anchor.x)},${Math.floor(area.anchor.y)}`;
      expect(area.cells.some(([x, y]) => `${x},${y}` === anchorCell)).toBe(true);
    }
    const first = map.areas[0];
    if (!first) throw new Error('no area');
    const [x, y] = first.cells[0] ?? [0, 0];
    expect(map.cells.find((cell) => cell.x === x && cell.y === y)?.areaId).toBe(first.id);
    const description = describeTarget(
      { kind: 'cell', x, y, floor: true, known: true, areaId: first.id, direction: null },
      map,
    );
    expect(description?.title).toBe(first.name);
  });

  it('sizes the grid to the known cells only', () => {
    const map = fromPlayerView(explored.view);
    const level = fixtureLevel(explored, 'vault', 1);
    expect(map?.width).toBeLessThanOrEqual(level.width);
    expect(map?.knownBounds).toEqual(map?.bounds);
  });

  it('builds any known level by key and finds no level in an unknown key', () => {
    const level2 = fixture('showcase-level2');
    expect(playerLevelKeys(level2.view)).toEqual(['vault:2', 'vault:1']);
    expect(currentLevelKey(level2.view)).toBe('vault:2');
    const upper = fromPlayerView(level2.view, 'vault:1');
    expect(upper?.party).toBeNull();
    expect(upper?.light).toBeNull();
    expect(fromPlayerView(level2.view, 'vault:9')).toBeNull();
  });

  it('adds stairs and features the client learned from events', () => {
    const map = fromPlayerView(explored.view, undefined, {
      extras: { transitions: [{ kind: 'trapdoor', x: 16, y: 18 }] },
    });
    expect(map?.transitions[0]).toMatchObject({ kind: 'trapdoor', known: true, to: null });
  });

  it('builds the tiny barrow and the large hills map', () => {
    const barrow = fromPlayerView(fixture('barrow').view);
    expect(barrow?.cells).toHaveLength(5);
    expect(barrow?.edges.filter((e) => e.kind === 'open')).toHaveLength(4);
    const hills = fromPlayerView(fixture('hills').view);
    expect(hills?.cells).toHaveLength(248);
    expect(hills?.edges).toHaveLength(620);
  });
});

describe('fromRefereeView', () => {
  it('marks what the party walked and saw', () => {
    const map = referee();
    const state = explored.referee.dungeon_state;
    expect(map.cells.filter((c) => c.walked)).toHaveLength(state.explored['vault:1']?.length ?? -1);
    expect(map.cells.some((c) => !c.known)).toBe(true);
    expect(map.knownBounds).not.toBeNull();
    expect(map.width).toBe(32);
  });

  it('names an encounter’s monsters from the catalog, with plurals', () => {
    const level = structuredClone(fixtureLevel(explored, 'vault', 1));
    const encounter = level.areas.find((a) => a.id === 'guard_post')?.encounter;
    if (!encounter) throw new Error('No encounter at guard_post.');
    const [first] = encounter.monsters;
    if (!first) throw new Error('No monsters at guard_post.');
    encounter.monsters = [
      { ...first, template_id: 'giant_shrew', count_fixed: 10, count_dice: null },
      { ...first, template_id: 'ogre', count_fixed: 1, count_dice: null },
      { ...first, template_id: 'giant_toad', count_fixed: null, count_dice: '1D3' },
      { ...first, template_id: 'robed_corpse', count_fixed: 2, count_dice: null },
      { ...first, template_id: 'goblin', count_fixed: null, count_dice: null },
    ];
    const map = fromRefereeView(level, explored.referee.dungeon_state, { dungeonId: 'vault' });
    expect(map.areas.find((a) => a.id === 'guard_post')?.encounter?.summary).toBe(
      '10 giant shrews, 1 ogre, 1d3 giant toads, 2 robed corpses, goblins',
    );
  });

  it('reads every door variant from the adventure and the dungeon state', () => {
    const map = referee();
    expect(edge(map, '24,17:west')?.door).toMatchObject({ secret: true, discovered: false, open: false });
    expect(edge(map, '4,3:west')?.door).toMatchObject({ secret: true, discovered: true });
    expect(edge(map, '26,8:north')?.door).toMatchObject({ locked: true, stuck: true, unlocked: false });
    expect(edge(map, '20,3:west')?.door).toMatchObject({ locked: false, unlocked: true });
    expect(edge(map, '14,4:west')?.door).toMatchObject({ stuck: true, open: true });
    expect(edge(map, '16,9:north')?.door).toMatchObject({ open: true, wedged: true });
    expect(edge(map, '26,15:north')?.door).toMatchObject({ open: true, wedged: false });
    expect(edge(map, '10,4:west')?.door).toMatchObject({
      open: false,
      secret: false,
      discovered: null,
      gated: false,
    });
  });

  it('shows a stuck door that was forced and stays unstuck as freed', () => {
    const level = fixtureLevel(explored, 'vault', 1);
    const state = structuredClone(explored.referee.dungeon_state);
    const door = state.doors['vault:1:14,4:west'];
    if (door === undefined) throw new Error('No state for the door at 14,4:west.');
    door.unstuck = true;
    const map = fromRefereeView(level, state, { dungeonId: 'vault' });
    expect(edge(map, '14,4:west')?.door).toMatchObject({ stuck: false, unstuck: true });
    expect(edge(map, '26,8:north')?.door).toMatchObject({ stuck: true, unstuck: false });
  });

  it('shows a wizard lock the adventure writes on a door that play hasn’t touched, as the referee panel does', () => {
    const level = structuredClone(fixtureLevel(explored, 'vault', 1));
    const spec = level.edges['10,4:west']?.door;
    if (!spec) throw new Error('No door at 10,4:west.');
    spec.wizard_lock_level = 5;
    const state = structuredClone(explored.referee.dungeon_state);
    delete state.doors['vault:1:10,4:west'];
    const map = fromRefereeView(level, state, { dungeonId: 'vault' });
    expect(edge(map, '10,4:west')?.door).toMatchObject({ wizardLocked: true, held: false });
    expect(doorNow({ spec, state: null }).wizardLocked).toBe(true);
    // Once play records the door, its state says whether the lock is still there.
    state.doors['vault:1:10,4:west'] = {
      open: false,
      wedged: false,
      discovered: false,
      unlocked: false,
      unstuck: false,
      opened_by_party: false,
      known_stuck: false,
      known_not_locked: false,
      known_held: false,
      known_wizard_locked: false,
      wizard_lock_level: null,
      wizard_lock_pick_failures: {},
    };
    expect(edge(fromRefereeView(level, state, { dungeonId: 'vault' }), '10,4:west')?.door?.wizardLocked).toBe(
      false,
    );
  });

  it('marks a passage edge and lists every transition', () => {
    const map = referee();
    expect(edge(map, '16,20:west')?.kind).toBe('passage');
    expect(map.transitions.map((t) => t.kind).sort()).toEqual(['passage', 'stairs_down', 'trapdoor']);
    expect(map.transitions.find((t) => t.kind === 'stairs_down')?.to).toEqual({
      dungeonId: 'vault',
      levelNumber: 2,
      x: 3,
      y: 3,
      facing: 'east',
    });
  });

  it('reports traps, caches, piles, and rolled treasure', () => {
    const map = referee();
    const area = (id: string) => map.areas.find((a) => a.id === id);
    expect(area('guard_post')?.trap?.state).toBe('found');
    expect(area('pillared_hall')?.trap).toMatchObject({
      state: 'sprung',
      summary: "10' fall",
      trigger: 'enter',
    });
    expect(area('guard_post')?.encounter).toMatchObject({
      summary: '4 goblins',
      resolved: false,
      hoard: false,
    });
    expect(area('stair_room')?.encounter?.hoard).toBe(true);
    const feature = (id: string) => map.features.find((f) => f.id === id);
    expect(feature('offering_bowl')).toMatchObject({ kind: 'cache', emptied: true, known: true });
    expect(feature('altar_hoard')?.trap?.state).toMatch(/hidden|found/);
    expect(feature('loose_stone')).toMatchObject({ kind: 'trick', found: false });
    expect(feature('carved_face')).toMatchObject({ kind: 'custom', areaId: null, x: 6, y: 8 });
    expect(feature('pile@6,9')?.contents).toEqual(['dagger']);
    expect(map.features.filter((f) => f.kind === 'generated_cache')).toHaveLength(1);
  });

  it('names items with the phrase the client passes, and carries the adventure’s referee notes', () => {
    const level = structuredClone(fixtureLevel(explored, 'vault', 1));
    const bowl = level.areas.flatMap((a) => a.features).find((f) => f.id === 'offering_bowl');
    if (!bowl) throw new Error('No offering bowl.');
    bowl.referee_notes = 'The bowl is silver under the grime.';
    const map = fromRefereeView(level, explored.referee.dungeon_state, {
      dungeonId: 'vault',
      itemPhrase: (id, quantity) => `${quantity} × ${id}`,
    });
    expect(map.features.find((f) => f.id === 'pile@6,9')?.contents).toEqual(['1 × dagger']);
    expect(map.features.find((f) => f.id === 'offering_bowl')?.refereeNotes).toBe(
      'The bowl is silver under the grime.',
    );
  });

  it('numbers areas in order and anchors labels inside them, clear of stairs', () => {
    const map = referee();
    expect(map.areas.map((a) => a.label)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    const stairs = map.areas.find((a) => a.id === 'stair_room');
    expect(stairs?.anchor).not.toEqual({ x: 26.5, y: 17.5 });
    for (const area of map.areas) {
      const inside = area.cells.some(
        ([x, y]) => Math.floor(area.anchor.x) === x && Math.floor(area.anchor.y) === y,
      );
      expect(inside).toBe(true);
    }
  });

  it('builds the hills level with its entrance and wandering check', () => {
    const hills = fixture('hills');
    const map = fromReferee(hills.referee);
    expect(map?.key).toBe('dungeon-1:1');
    expect(map?.entrance).toEqual([21, 14]);
    expect(map?.wandering).toEqual({ chanceInSix: 1, intervalTurns: 2, customTable: true });
    // Every cell the player sees is floor on the referee map, and the referee knows them as seen.
    const known = new Set(map?.cells.filter((c) => c.known).map((c) => `${c.x},${c.y}`));
    for (const [x, y] of hills.view.explored[0]?.cells ?? []) expect(known.has(`${x},${y}`)).toBe(true);
  });

  it('draws the same light through the referee lens', () => {
    const map = fromReferee(explored.referee, undefined, { light: mapLight(explored.view) });
    expect(map?.light).toEqual({ radiusFeet: 30 });
  });
});

describe('fromLevelSpec', () => {
  const level = fixtureLevel(explored, 'vault', 1);
  const map = fromLevelSpec(level, { dungeonId: 'vault' });
  // The same level drawn by the referee layer before anyone played it.
  const unplayed = fromRefereeView(
    level,
    { ...explored.referee.dungeon_state, location: { kind: 'town' }, explored: {}, seen: {}, doors: {} },
    { dungeonId: 'vault' },
  );

  it('draws the same floor, walls, doors, and stairs as the referee layer', () => {
    expect(map.layer).toBe('referee');
    expect(map.key).toBe('vault:1');
    expect(map.cells.map(({ x, y, areaId }) => ({ x, y, areaId }))).toEqual(
      unplayed.cells.map(({ x, y, areaId }) => ({ x, y, areaId })),
    );
    expect(map.edges).toEqual(unplayed.edges);
    expect(map.transitions.map(({ id, kind }) => ({ id, kind }))).toEqual(
      unplayed.transitions.map(({ id, kind }) => ({ id, kind })),
    );
    expect(map.entrance).toEqual(unplayed.entrance);
    expect(map.bounds).toEqual(unplayed.bounds);
  });

  it('shows secret doors as unfound and every door in its starting state', () => {
    const secrets = map.edges.filter((e) => e.door?.secret);
    expect(secrets.length).toBeGreaterThan(0);
    expect(secrets.every((e) => e.door?.discovered === false)).toBe(true);
  });

  it('has no party, no light, and no veil, and frames the whole level', () => {
    expect(map.party).toBeNull();
    expect(map.light).toBeNull();
    expect(map.cells.every((cell) => cell.known)).toBe(true);
    expect(map.areas.every((area) => area.known)).toBe(true);
    expect(map.knownBounds).toEqual(map.bounds);
  });

  it('names a room by its name alone when the pointer is on it', () => {
    const area = map.areas[1];
    const cell = area?.cells[0];
    if (!area || !cell) throw new Error('No area.');
    const target = {
      kind: 'cell',
      x: cell[0],
      y: cell[1],
      known: true,
      floor: true,
      areaId: area.id,
      direction: null,
    } as const;
    expect(describeTarget(target, map)?.title).toBe(area.name);
    expect(describeTarget(target, unplayed)?.title).toBe(`2. ${area.name}`);
  });
});

describe('labelAnchor', () => {
  it('centres a rectangle and stays inside an L shape', () => {
    const rect: [number, number][] = [];
    for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) rect.push([x, y]);
    expect(labelAnchor(rect)).toEqual({ x: 2, y: 1.5 });
    const ell: [number, number][] = [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ];
    const a = labelAnchor(ell);
    expect(ell.some(([x, y]) => Math.floor(a.x) === x && Math.floor(a.y) === y)).toBe(true);
  });
});
