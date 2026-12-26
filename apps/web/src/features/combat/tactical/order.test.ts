import type { TacticalBattle, TacticalView } from '@bxvtt/shared/bxapi';
import type { GameEvent } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import {
  buildStrip,
  clipOf,
  NOT_CLIPPED,
  placeName,
  playedTurn,
  placesHeight,
  stripLabel,
  viewSoFar,
  type PlayedTurns,
} from './order';

function viewOf(fields: Partial<TacticalView>): TacticalView {
  return {
    blocked: [],
    walls: [],
    exits: [],
    combatants: [
      { id: 'character-0001', square: [0, 0], facing: 'north', side: 'party', able: true, turn_over: false },
      { id: 'character-0002', square: [1, 0], facing: 'north', side: 'party', able: true, turn_over: false },
      {
        id: 'monster-0001',
        group_id: 'group-1',
        square: [0, -3],
        facing: 'south',
        side: 'monsters',
        able: true,
        turn_over: false,
      },
    ],
    waiting: [],
    left: [],
    round_open: true,
    acting: [],
    session_played: [],
    movement_left: {},
    casting: [],
    npc_casting: [],
    disrupted: [],
    declarations: {},
    delayed: [],
    round: 2,
    order: [],
    doors: [],
    effects: [],
    bodies: [],
    ...fields,
  } as TacticalView;
}

const sides = { individual: false, phases: true };

describe('the strip under individual initiative', () => {
  const base = { individual: true, phases: false };

  it('lists the combatants in the view order, with who is acting and who is done', () => {
    const view = viewOf({
      order: ['monster-0001', 'character-0002', 'character-0001'],
      acting: ['character-0002'],
    });
    view.combatants[2] = { ...view.combatants[2]!, turn_over: true };
    const strip = buildStrip({ view, ...base });
    expect(strip.kind === 'order' && strip.entries.map((e) => [e.id, e.state])).toEqual([
      ['monster-0001', 'done'],
      ['character-0002', 'acting'],
      ['character-0001', 'waiting'],
    ]);
  });

  it('marks a delayed member and leaves out a member who left the battle', () => {
    const view = viewOf({
      order: ['character-0001', 'character-0002', 'monster-0001'],
      delayed: ['character-0002'],
      left: ['character-0001'],
    });
    const strip = buildStrip({ view, ...base });
    expect(strip.kind === 'order' && strip.entries.map((e) => [e.id, e.state])).toEqual([
      ['character-0002', 'delayed'],
      ['monster-0001', 'waiting'],
    ]);
  });

  it('marks a member whose delayed turn has come back as acting, and as done once it is over', () => {
    const view = viewOf({
      order: ['character-0002', 'character-0001'],
      delayed: ['character-0001', 'character-0002'],
      acting: ['character-0001'],
    });
    view.combatants = view.combatants.map((entry) =>
      entry.id === 'character-0002' ? { ...entry, turn_over: true } : entry,
    );
    const strip = buildStrip({ view, ...base });
    expect(strip.kind === 'order' && strip.entries.map((e) => [e.id, e.state])).toEqual([
      ['character-0002', 'done'],
      ['character-0001', 'acting'],
    ]);
  });

  it('adds a monster the party cannot see, in its place, only when the grid gives the order', () => {
    const view = viewOf({ order: ['character-0001', 'monster-0001'], acting: ['character-0001'] });
    const grid = {
      round: { order: ['monster-0009', 'character-0001', 'monster-0001'], finished: ['monster-0009'] },
    } as unknown as TacticalBattle;
    const plain = buildStrip({ view, ...base });
    expect(plain.kind === 'order' && plain.entries.map((e) => e.id)).toEqual([
      'character-0001',
      'monster-0001',
    ]);
    const lens = buildStrip({ view, grid, unseen: new Set(['monster-0009']), ...base });
    expect(lens.kind === 'order' && lens.entries.map((e) => [e.id, e.state, e.unseen])).toEqual([
      ['monster-0009', 'done', true],
      ['character-0001', 'acting', false],
      ['monster-0001', 'waiting', false],
    ]);
  });

  it('highlights the monster whose turn is playing', () => {
    const view = viewOf({ order: ['character-0001', 'monster-0001'] });
    const strip = buildStrip({ view, ...base, playing: 'monster-0001' });
    expect(strip.kind === 'order' && strip.entries.find((e) => e.state === 'acting')?.id).toBe(
      'monster-0001',
    );
  });

  it('marks nobody else as acting while a turn plays', () => {
    const view = viewOf({
      order: ['character-0001', 'character-0002', 'monster-0001'],
      acting: ['character-0002'],
    });
    const strip = buildStrip({ view, ...base, playing: 'character-0001' });
    expect(strip.kind === 'order' && strip.entries.map((e) => [e.id, e.state])).toEqual([
      ['character-0001', 'acting'],
      ['character-0002', 'waiting'],
      ['monster-0001', 'waiting'],
    ]);
  });
});

describe('the strip under side initiative', () => {
  it('shows the party and the monsters in that order, and marks only the side the view names', () => {
    const view = viewOf({ side_acting: 'party', phase: 'spells', acting: ['character-0001'] });
    const strip = buildStrip({ view, ...sides });
    if (strip.kind !== 'sides') throw new Error('Expected sides.');
    expect(strip.segments.map((s) => [s.side, s.state])).toEqual([
      ['party', 'acting'],
      ['monsters', null],
    ]);
    expect(strip.segments[0]?.phases?.map((p) => [p.phase, p.state])).toEqual([
      ['movement', 'past'],
      ['missiles', 'past'],
      ['spells', 'current'],
      ['melee', 'later'],
    ]);
    expect(strip.segments[1]?.phases).toBeNull();
  });

  it('has no phase list when the party takes a member at a time', () => {
    const view = viewOf({ side_acting: 'party', phase: null });
    const strip = buildStrip({ view, individual: false, phases: false });
    expect(strip.kind === 'sides' && strip.segments[0]?.phases).toBeNull();
  });

  it('keeps the fixed order and infers nothing from who has finished or from the grid', () => {
    const view = viewOf({ side_acting: 'monsters', phase: null });
    view.combatants[2] = { ...view.combatants[2]!, turn_over: true };
    const grid = {
      round: { order: ['monster-0009', 'character-0001'], finished: [] },
    } as unknown as TacticalBattle;
    for (const input of [
      { view, ...sides },
      { view, grid, ...sides },
    ]) {
      const strip = buildStrip(input);
      expect(strip.kind === 'sides' && strip.segments.map((s) => [s.side, s.state])).toEqual([
        ['party', null],
        ['monsters', 'acting'],
      ]);
    }
  });

  it('highlights the Monsters segment while a monster turn plays, and no phase of the party', () => {
    const view = viewOf({ side_acting: 'party', phase: 'melee' });
    const strip = buildStrip({ view, ...sides, playing: 'monster-0001' });
    if (strip.kind !== 'sides') throw new Error('Expected sides.');
    expect(strip.segments.map((s) => [s.side, s.state])).toEqual([
      ['party', null],
      ['monsters', 'acting'],
    ]);
    expect(strip.segments[0]?.phases?.every((p) => p.state === 'later')).toBe(true);
  });
});

describe('between rounds', () => {
  it('says which round comes next and has no order of its own', () => {
    const view = viewOf({ round_open: false, round: 2 });
    expect(stripLabel(view)).toBe('Before round 3');
    expect(buildStrip({ view, ...sides })).toEqual({ kind: 'none', label: 'Before round 3' });
    expect(stripLabel(viewOf({ round_open: false, round: 0 }))).toBe('Before round 1');
    expect(stripLabel(viewOf({ round_open: true, round: 2 }))).toBe('Round 2');
  });

  it('has no names between rounds, only the label', () => {
    const view = viewOf({ order: ['character-0001', 'monster-0001'], round_open: false, round: 18 });
    expect(buildStrip({ view, individual: true, phases: false })).toEqual({
      kind: 'none',
      label: 'Before round 19',
    });
  });
});

describe('the strip while an entry plays', () => {
  const turn = (id: string, code: string) =>
    ({ event_type: 'tactical_turn', code: `tactical.turn.${code}`, combatant_id: id }) as GameEvent;
  const opened = { event_type: 'tactical_round', code: 'tactical.round.opened', round: 3 } as GameEvent;
  const rolled = (order: string[]) => ({ event_type: 'tactical_initiative_rolled', order }) as GameEvent;
  const ids = ['character-0001', 'monster-0001', 'character-0002'];
  const after = (view: TacticalView, events: GameEvent[], playing: string | null = null) => {
    const played = events.reduce<PlayedTurns | null>(playedTurn, null);
    const strip = buildStrip({ view: viewSoFar(view, played), individual: true, phases: false, playing });
    return [
      strip.label,
      ...(strip.kind === 'order' ? strip.entries.map(({ id, state }) => `${id} ${state}`) : []),
    ];
  };

  it('has no order until the round that opened has rolled its initiative', () => {
    const played = [opened].reduce<PlayedTurns | null>(playedTurn, null);
    const view = viewSoFar(viewOf({ order: ids }), played);
    expect(buildStrip({ view, individual: true, phases: false, playing: null })).toEqual({
      kind: 'none',
      label: 'Round 3',
    });
  });

  it('shows the turn that ended as done while a monster acts', () => {
    const view = viewOf({ order: ids, acting: ['character-0001'] });
    const events = [turn('character-0001', 'ended'), turn('monster-0001', 'started')];
    expect(after(view, events, 'monster-0001')).toEqual([
      'Round 2',
      'character-0001 done',
      'monster-0001 acting',
      'character-0002 waiting',
    ]);
  });

  it('names the member whose turn has started, and moves one who acts last to the end', () => {
    const view = viewOf({ order: ids, acting: ['character-0001'] });
    const events = [
      turn('character-0001', 'delayed'),
      turn('monster-0001', 'started'),
      turn('monster-0001', 'ended'),
      turn('character-0002', 'started'),
    ];
    expect(after(view, events)).toEqual([
      'Round 2',
      'monster-0001 done',
      'character-0002 acting',
      'character-0001 delayed',
    ]);
  });

  it('shows the order of a new round as soon as the board has rolled it', () => {
    const view = viewOf({ round_open: false, round: 2, order: [], acting: [] });
    expect(after(view, [])).toEqual(['Before round 3']);
    const order = ['monster-0001', 'character-0002', 'character-0001'];
    const events = [opened, rolled(order), turn('monster-0001', 'started')];
    expect(after(view, events, 'monster-0001')).toEqual([
      'Round 3',
      'monster-0001 acting',
      'character-0002 waiting',
      'character-0001 waiting',
    ]);
  });
});

it('names an entry by the combatant and its state', () => {
  expect(placeName('Wren', 'acting')).toBe('Wren, acting');
  expect(placeName('Goblin 2', 'done')).toBe('Goblin 2, done');
});

describe('how tall the wrapped places are', () => {
  /** Places on lines of 28 pixels, 6 apart, with the given number on each line. */
  const lines = (...counts: number[]) =>
    counts.flatMap((count, line) =>
      Array.from({ length: count }, () => ({ top: 8 + line * 34, bottom: 36 + line * 34 })),
    );

  it('fits every line up to three, and stops at the third', () => {
    expect(placesHeight([])).toBe(0);
    expect(placesHeight(lines(4))).toBe(28);
    expect(placesHeight(lines(7, 5))).toBe(62);
    expect(placesHeight(lines(7, 7, 6))).toBe(96);
    expect(placesHeight(lines(5, 5, 5, 5))).toBe(96);
  });
});

describe('where the strip is clipped', () => {
  it('has no clipped edge when everything fits', () => {
    expect(clipOf(0, 390, 390, 80)).toBe(NOT_CLIPPED);
    expect(clipOf(0, 390, 390.5, 80)).toBe(NOT_CLIPPED);
  });

  it('is clipped at the end while the strip rests at its start', () => {
    expect(clipOf(0, 390, 640, 80)).toEqual({ scrolls: true, start: false, end: true, labelWidth: 80 });
  });

  it('is clipped at both ends in the middle, and only at the start at the far end', () => {
    expect(clipOf(120, 390, 640, 80)).toMatchObject({ start: true, end: true });
    expect(clipOf(250, 390, 640, 80)).toMatchObject({ start: true, end: false });
  });
});

describe("the strip while a confused member's turn plays", () => {
  it('highlights the party under side initiative', () => {
    const strip = buildStrip({
      view: viewOf({ side_acting: 'monsters' }),
      ...sides,
      playing: 'character-0002',
    });
    const states = (of: typeof strip) =>
      of.kind === 'sides' && of.segments.map((segment) => [segment.side, segment.state]);
    expect(states(strip)).toEqual([
      ['party', 'acting'],
      ['monsters', null],
    ]);
  });
});
