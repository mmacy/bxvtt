import type { GameEvent } from '@bxvtt/shared/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { Board, BoardToken } from './board';
import { stageEvents, type StageHelpers } from './stage';

/** A board that records what playback asks of it, with each animation finishing at once. */
function recordingBoard(tokens: Record<string, BoardToken['square']> = {}) {
  const calls: string[] = [];
  /** What playback asks of the camera. */
  const views: string[] = [];
  const present = new Map(
    Object.entries(tokens).map(([id, square]) => [id, { id, square, hp: { current: 5, max: 5 } }]),
  );
  const board = {
    tokens: present,
    show: (square: BoardToken['square'], margin: number) => views.push(`show ${square.join(',')} ${margin}`),
    startTurn: (id: string, margin: number) => views.push(`turn ${id} ${margin}`),
    hasToken: (id: string) => present.has(id),
    addToken: (token: { id: string; square: BoardToken['square'] }) => {
      calls.push(`add ${token.id}`);
      present.set(token.id, { ...token, hp: { current: 0, max: 0 } });
    },
    addBody: (square: BoardToken['square']) => calls.push(`body ${square.join(',')}`),
    patchToken: (id: string, changes: Record<string, unknown>) =>
      calls.push(`patch ${id} ${Object.keys(changes)}`),
    walk: async (id: string, path: BoardToken['square'][]) =>
      void calls.push(`walk ${id} ${path.map((s) => s.join(',')).join('>')}`),
    strike: async (a: string, d: string) => void calls.push(`strike ${a} ${d}`),
    flinch: async (id: string) => void calls.push(`flinch ${id}`),
    remove: async (id: string) => {
      calls.push(`remove ${id}`);
      present.delete(id);
    },
    floater: (id: string, text: string) => calls.push(`float ${id} ${text}`),
    flare: () => undefined,
    pause: async () => undefined,
  };
  return { board: board as unknown as Board, calls, views };
}

/**
 * A board whose figures keep the hit points that playback sets, with every value each figure showed, in order.
 *
 * @param start - Each figure's hit points when playback starts.
 */
function hitPointBoard(start: Record<string, { current: number; max: number }>) {
  const present = new Map(
    Object.entries(start).map(([id, hp]) => [id, { id, square: [0, 0] as BoardToken['square'], hp }]),
  );
  const shown: Record<string, number[]> = {};
  const board = {
    tokens: present,
    show: () => undefined,
    startTurn: () => undefined,
    hasToken: (id: string) => present.has(id),
    addBody: () => undefined,
    patchToken: (id: string, changes: { hp?: { current: number; max: number } }) => {
      const token = present.get(id);
      if (!token || !changes.hp) return;
      present.set(id, { ...token, hp: changes.hp });
      const values = (shown[id] ??= []);
      if (values.at(-1) !== changes.hp.current) values.push(changes.hp.current);
    },
    strike: async () => undefined,
    flinch: async () => undefined,
    remove: async (id: string) => void present.delete(id),
    floater: () => undefined,
    flare: () => undefined,
    pause: async () => undefined,
  };
  return { board: board as unknown as Board, shown };
}

const helpers: StageHelpers = {
  spawn: (event, square) => ({ id: event.combatant_id, square }) as unknown as BoardToken,
  spellName: () => 'Sleep',
  conditionWord: (condition) => condition,
  nameOf: () => undefined,
  turnMargin: (id) => (id.startsWith('character-') ? 4 : 2),
};

function event(fields: Record<string, unknown>): GameEvent {
  return { visibility: 'player', code: '', ...fields } as unknown as GameEvent;
}

describe('stageEvents', () => {
  it('shows whose turn starts, where a figure walks, and who is attacked', async () => {
    const { board, views } = recordingBoard({ 'character-0001': [0, 0], 'monster-0001': [9, 9] });
    const turn = (id: string, code = 'tactical.turn.started') =>
      event({ event_type: 'tactical_turn', code, combatant_id: id });
    await stageEvents(
      board,
      [
        turn('monster-0001'),
        event({
          event_type: 'combatant_moved',
          combatant_id: 'monster-0001',
          path: [
            [9, 9],
            [1, 1],
          ],
          facing: null,
        }),
        event({ event_type: 'attack_rolled', attacker_id: 'monster-0001', defender_id: 'character-0001' }),
        turn('monster-0001', 'tactical.turn.ended'),
        turn('character-0001'),
        // A side that acts together starts its turns together, and the view goes to one of them.
        turn('character-0002'),
      ],
      helpers,
    );
    expect(views).toEqual(['turn monster-0001 2', 'show 1,1 2', 'show 0,0 2', 'turn character-0001 4']);
  });

  it.each([1, 3])('shows whom the spell of an unseen caster hurts, with %d hurt', async (count) => {
    const hurt = ['character-0001', 'character-0002', 'character-0003'].slice(0, count);
    const { board, views } = recordingBoard(Object.fromEntries(hurt.map((id, x) => [id, [x, 0]])));
    await stageEvents(
      board,
      [
        event({ event_type: 'spell_cast', caster_id: null, spell_id: 'magic_missile', reversed: false }),
        ...hurt.map((id) => event({ event_type: 'damage_dealt', target_id: id, amount: 2 })),
        event({ event_type: 'damage_dealt', target_id: 'monster-0009', amount: 2 }),
      ],
      helpers,
    );
    expect(views).toEqual(hurt.map((_, x) => `show ${x},0 2`));
  });

  it('walks a move along its path and turns the figure', async () => {
    const { board, calls } = recordingBoard({ 'character-0001': [0, 0] });
    await stageEvents(
      board,
      [
        event({
          event_type: 'combatant_moved',
          combatant_id: 'character-0001',
          path: [
            [0, 0],
            [0, 1],
            [0, 2],
          ],
          facing: 'south',
        }),
      ],
      helpers,
    );
    expect(calls).toEqual(['walk character-0001 0,1>0,2', 'patch character-0001 facing']);
  });

  it('adds the figure of a monster that comes into view, then walks it', async () => {
    const { board, calls } = recordingBoard();
    await stageEvents(
      board,
      [
        event({
          event_type: 'combatant_moved',
          combatant_id: 'monster-0001',
          group_id: 'group-0001',
          path: [
            [3, 3],
            [3, 4],
          ],
          facing: null,
        }),
      ],
      helpers,
    );
    expect(calls).toEqual(['add monster-0001', 'walk monster-0001 3,4']);
  });

  it('puts a figure that is already on the board on the square its placement states', async () => {
    const { board, calls } = recordingBoard({ 'monster-0001': [16, 23] });
    await stageEvents(
      board,
      [
        event({
          event_type: 'combatant_placed',
          combatant_id: 'monster-0001',
          group_id: 'group-0001',
          square: [16, 12],
          facing: 'south',
        }),
      ],
      helpers,
    );
    expect(calls).toEqual(['patch monster-0001 square', 'walk monster-0001 ', 'patch monster-0001 facing']);
  });

  it('shows a miss as a strike and a word, and a hit as a strike and a wound', async () => {
    const { board, calls } = recordingBoard({ 'monster-0001': [1, 1], 'character-0001': [1, 2] });
    await stageEvents(
      board,
      [
        event({
          event_type: 'attack_rolled',
          code: 'combat.attack.missed',
          attacker_id: 'monster-0001',
          defender_id: 'character-0001',
        }),
        event({
          event_type: 'attack_rolled',
          code: 'combat.attack.hit',
          attacker_id: 'monster-0001',
          defender_id: 'character-0001',
        }),
        event({ event_type: 'damage_dealt', target_id: 'character-0001', amount: 2 }),
      ],
      helpers,
    );
    expect(calls).toEqual([
      'strike monster-0001 character-0001',
      'float character-0001 Miss',
      'strike monster-0001 character-0001',
      'float character-0001 -2',
      'patch character-0001 hp',
      'flinch character-0001',
    ]);
  });

  it('shows a blow that needs no roll as a hit', async () => {
    const { board, calls } = recordingBoard({ 'monster-0001': [1, 1], 'character-0001': [1, 2] });
    await stageEvents(
      board,
      [
        event({
          event_type: 'attack_rolled',
          code: 'combat.attack.auto_hit',
          attacker_id: 'character-0001',
          defender_id: 'monster-0001',
        }),
        event({ event_type: 'damage_dealt', target_id: 'monster-0001', amount: 3 }),
      ],
      helpers,
    );
    expect(calls.filter((call) => call.startsWith('float'))).toEqual(['float monster-0001 -3']);
  });

  it("says that a blow which landed and can't harm the creature has no effect", async () => {
    const { board, calls } = recordingBoard({ 'monster-0001': [1, 1], 'character-0001': [1, 2] });
    await stageEvents(
      board,
      [
        event({
          event_type: 'attack_rolled',
          code: 'combat.attack.hit',
          attacker_id: 'character-0001',
          defender_id: 'monster-0001',
        }),
        event({
          event_type: 'damage_absorbed',
          code: 'combat.damage.absorbed',
          attacker_id: 'character-0001',
          target_id: 'monster-0001',
          keys: ['silver'],
        }),
      ],
      helpers,
    );
    expect(calls).toEqual(['strike character-0001 monster-0001', 'float monster-0001 No effect']);
  });

  it('words the floating labels in sentence case, with one word for a disrupted spell', async () => {
    const { board, calls } = recordingBoard({ 'character-0001': [1, 1], 'monster-0001': [1, 2] });
    await stageEvents(
      board,
      [
        event({ event_type: 'combatant_blocked', combatant_id: 'character-0001' }),
        event({ event_type: 'saving_throw_rolled', code: 'save.passed', target_id: 'monster-0001' }),
        event({ event_type: 'spell_disrupted', caster_id: 'character-0001' }),
      ],
      helpers,
    );
    expect(calls.filter((call) => call.startsWith('float'))).toEqual([
      'float character-0001 Blocked',
      'float monster-0001 Saved',
      'float character-0001 Disrupted',
    ]);
  });

  it('takes a fallen creature off the board and leaves its body', async () => {
    const { board, calls } = recordingBoard({ 'monster-0001': [4, 4] });
    await stageEvents(board, [event({ event_type: 'death', target_id: 'monster-0001' })], helpers);
    expect(calls).toEqual(['remove monster-0001', 'body 4,4']);
  });

  describe("a creature's hit points", () => {
    const bite = (target: string, amount: number, after: number, max = 8) => [
      event({ event_type: 'damage_dealt', target_id: target, amount }),
      event({ event_type: 'hit_points_reported', target_id: target, current_hp: after, max_hp: max }),
    ];

    it('go through the values that each report states, down to 0 when a blow goes past it', async () => {
      // Flarg has 6 of 8. A bite for 2 leaves him 4, and one for 6 kills him. His death reports 0 again.
      const { board, shown } = hitPointBoard({ 'character-0001': { current: 6, max: 8 } });
      await stageEvents(
        board,
        [
          ...bite('character-0001', 2, 4),
          ...bite('character-0001', 6, 0),
          event({ event_type: 'death', target_id: 'character-0001' }),
          event({ event_type: 'hit_points_reported', target_id: 'character-0001', current_hp: 0, max_hp: 8 }),
        ],
        helpers,
      );
      expect(shown['character-0001']).toEqual([4, 0]);
    });

    it('go down by the damage when no report follows it', async () => {
      const { board, shown } = hitPointBoard({ 'monster-0001': { current: 5, max: 5 } });
      await stageEvents(
        board,
        [event({ event_type: 'damage_dealt', target_id: 'monster-0001', amount: 2 })],
        helpers,
      );
      expect(shown['monster-0001']).toEqual([3]);
    });

    it("don't take the report of a later change, such as a level drain, for a wound's", async () => {
      // A wound with no report of its own, then a drain whose report states 3 of 5.
      const { board, shown } = hitPointBoard({ 'character-0001': { current: 8, max: 8 } });
      await stageEvents(
        board,
        [
          event({ event_type: 'damage_dealt', target_id: 'character-0001', amount: 2 }),
          event({ event_type: 'level_drained', target_id: 'character-0001', levels_lost: 1 }),
          event({ event_type: 'hit_points_reported', target_id: 'character-0001', current_hp: 3, max_hp: 5 }),
        ],
        helpers,
      );
      expect(shown['character-0001']).toEqual([6, 3]);
    });

    it('take the values that the reports state when a spell hurts many at once', async () => {
      const { board, shown } = hitPointBoard({
        'character-0001': { current: 5, max: 8 },
        'character-0002': { current: 3, max: 4 },
        'character-0003': { current: 7, max: 7 },
      });
      await stageEvents(
        board,
        [
          event({ event_type: 'spell_cast', caster_id: 'monster-0001', spell_id: 'fireball' }),
          ...bite('character-0001', 6, 0),
          ...bite('character-0002', 6, 0, 4),
          ...bite('character-0003', 6, 1, 7),
        ],
        helpers,
      );
      expect(shown).toEqual({ 'character-0001': [0], 'character-0002': [0], 'character-0003': [1] });
    });
  });

  it('tells the screen which event is playing before it plays', async () => {
    const { board } = recordingBoard({ 'monster-0001': [4, 4] });
    const heard: string[] = [];
    await stageEvents(
      board,
      [
        event({ event_type: 'tactical_turn', combatant_id: 'monster-0001' }),
        event({ event_type: 'combatant_faced', combatant_id: 'monster-0001', facing: 'north' }),
      ],
      helpers,
      { onEvent: (heard_) => heard.push(heard_.event_type) },
    );
    expect(heard).toEqual(['tactical_turn', 'combatant_faced']);
  });
});

describe("a confused member's turn", () => {
  it('starts with the word over the member, before what they do, and tells the screen', async () => {
    const { board, calls } = recordingBoard({ 'character-0001': [0, 0], 'character-0002': [2, 0] });
    const heard: string[] = [];
    await stageEvents(
      board,
      [
        event({ event_type: 'tactical_turn', combatant_id: 'character-0001' }),
        event({
          event_type: 'attack_rolled',
          code: 'combat.attack.hit',
          attacker_id: 'character-0001',
          defender_id: 'character-0002',
        }),
      ],
      helpers,
      { onConfusedTurn: (turn) => heard.push(turn.id) },
      [{ id: 'character-0001', at: 0, acts: true }],
    );
    expect(calls).toEqual(['float character-0001 Confused', 'strike character-0001 character-0002']);
    expect(heard).toEqual(['character-0001']);
  });

  it('holds longer when the turn has nothing else in it', async () => {
    const pauses = async (acts: boolean) => {
      const { board } = recordingBoard({ 'character-0001': [0, 0] });
      const pause = vi.spyOn(board, 'pause');
      const started = event({ event_type: 'tactical_turn', combatant_id: 'character-0001' });
      await stageEvents(board, [started], helpers, {}, [{ id: 'character-0001', at: 0, acts }]);
      return pause.mock.calls;
    };
    expect(await pauses(false)).toEqual([[900]]);
    expect(await pauses(true)).toEqual([[420]]);
  });
});
