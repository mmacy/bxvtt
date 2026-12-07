import { describe, expect, it } from 'vitest';
import type { Arrival, GameEvent, PlayerView } from '@bxvtt/shared/protocol';
import { firstArrival, nextArrival } from './arrivals';
import { levelNames } from './labels';

/** A level of a player view, with the rooms the party has walked. */
function level(number: number, name: string, areas: Array<{ id: string; cells: [number, number][] }> = []) {
  return { dungeon_id: 'kiln', level_number: number, name, description: `${name} text`, areas };
}

/** A player view with the party on a cell of a level, or in town. */
function view(
  explored: ReturnType<typeof level>[],
  at: { level: number; cell: [number, number] } | null,
): PlayerView {
  return {
    dungeons: explored.length === 0 ? [] : [{ id: 'kiln', name: 'The Kiln Steps', description: 'Steps.' }],
    explored,
    location:
      at === null
        ? { kind: 'town', dungeon_id: null, level_number: null, position: null, facing: null }
        : { kind: 'dungeon', dungeon_id: 'kiln', level_number: at.level, position: at.cell, facing: 'east' },
  } as unknown as PlayerView;
}

const ROOM = { id: 'ash_room', cells: [[2, 0]] as [number, number][] };

describe('level names for a feed entry', () => {
  it("names no level the party hasn't reached in either copy, and an unnamed level with an empty name", () => {
    // The server names each copy's levels from that copy's events and the player view. The referee's copy has events
    // that the player's lacks, such as a referee's change on a level the party hasn't reached.
    const playerEvents = [
      { event_type: 'location_entered', location_kind: 'level', location_id: 'kiln', level_number: 2 },
    ] as unknown as GameEvent[];
    const now = view([level(1, 'The Ash Gallery'), level(2, '')], { level: 2, cell: [0, 0] });
    const unreached = { event_type: 'door', visibility: 'referee', dungeon_id: 'kiln', level_number: 3 };
    const refereeEvents = [unreached, ...playerEvents] as unknown as GameEvent[];
    expect(levelNames(now, playerEvents)).toEqual({ 'kiln:2': '' });
    expect(levelNames(now, refereeEvents)).toEqual({ 'kiln:2': '' });
  });

  it('names only the levels on the party map, with an empty name for an unnamed one', () => {
    const events = [
      { event_type: 'door', dungeon_id: 'kiln', level_number: 3 },
      { event_type: 'location_entered', location_kind: 'level', location_id: 'kiln', level_number: 2 },
      { event_type: 'location_entered', location_kind: 'area', dungeon_id: 'kiln', level_number: 1 },
    ] as unknown as GameEvent[];
    const now = view([level(1, 'The Ash Gallery'), level(2, '')], { level: 2, cell: [0, 0] });
    // Level 3 is in the events, as a referee's door change on any level can be, and isn't on the map.
    expect(levelNames(now, events)).toEqual({ 'kiln:1': 'The Ash Gallery', 'kiln:2': '' });
  });
});

describe('first arrivals', () => {
  const town = view([], null);
  const gallery = view([level(1, 'The Ash Gallery')], { level: 1, cell: [0, 0] });
  const dungeonArrival: Arrival = {
    dungeon: { id: 'kiln', name: 'The Kiln Steps', description: 'Steps.' },
    level: {
      dungeon_id: 'kiln',
      level_number: 1,
      name: 'The Ash Gallery',
      description: 'The Ash Gallery text',
    },
    area_id: null,
  };

  it('finds a dungeon, a level, and a room new to the view where the party stands', () => {
    expect(firstArrival(town, gallery)).toEqual(dungeonArrival);
    const inRoom = view([level(1, 'The Ash Gallery', [ROOM])], { level: 1, cell: [2, 0] });
    expect(firstArrival(gallery, inRoom)).toEqual({ dungeon: null, level: null, area_id: 'ash_room' });
    expect(firstArrival(inRoom, inRoom)).toBeNull();
  });

  it('finds none for a level that reached the map while the party stands elsewhere', () => {
    const elsewhere = view([level(1, 'The Ash Gallery'), level(3, 'The Sealed Deep')], {
      level: 1,
      cell: [1, 0],
    });
    expect(firstArrival(gallery, elsewhere)).toBeNull();
  });

  it('keeps the arrival outside every room, and ends it in a room, on another level, and in town', () => {
    const along = view([level(1, 'The Ash Gallery')], { level: 1, cell: [1, 0] });
    expect(nextArrival(dungeonArrival, null, along)).toEqual(dungeonArrival);
    const inRoom = view([level(1, 'The Ash Gallery', [ROOM])], { level: 1, cell: [2, 0] });
    expect(
      nextArrival(dungeonArrival, { dungeon: null, level: null, area_id: 'ash_room' }, inRoom),
    ).toBeNull();
    const below = view([level(1, 'The Ash Gallery'), level(2, 'The Cinder Vault')], {
      level: 2,
      cell: [1, 0],
    });
    expect(nextArrival(dungeonArrival, null, below)).toBeNull();
    expect(nextArrival(dungeonArrival, null, town)).toBeNull();
  });

  it('ends an arrival that landed in a room when the party leaves the room', () => {
    const landed: Arrival = { ...dungeonArrival, area_id: 'ash_room' };
    const inRoom = view([level(1, 'The Ash Gallery', [ROOM])], { level: 1, cell: [2, 0] });
    expect(nextArrival(landed, null, inRoom)).toEqual(landed);
    const outside = view([level(1, 'The Ash Gallery', [ROOM])], { level: 1, cell: [1, 0] });
    expect(nextArrival(landed, null, outside)).toBeNull();
  });
});
