import type { GameEvent } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import type { Board, BoardToken } from './board';
import { stageEvents, type StageHelpers } from './stage';

/** A board that records what playback asks of it, with each animation finishing at once. */
function recordingBoard(tokens: Record<string, BoardToken['square']> = {}) {
  const calls: string[] = [];
  const present = new Map(
    Object.entries(tokens).map(([id, square]) => [id, { id, square, hp: { current: 5, max: 5 } }]),
  );
  const board = {
    tokens: present,
    follow: false,
    followed: null,
    sees: () => true,
    reveal: () => undefined,
    frameOn: () => undefined,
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
  return { board: board as unknown as Board, calls };
}

const helpers: StageHelpers = {
  spawn: (event, square) => ({ id: event.combatant_id, square }) as unknown as BoardToken,
  spellName: () => 'Sleep',
  conditionWord: (condition) => condition,
  nameOf: () => undefined,
};

function event(fields: Record<string, unknown>): GameEvent {
  return { visibility: 'player', code: '', ...fields } as unknown as GameEvent;
}

describe('stageEvents', () => {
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
      (heard_) => heard.push(heard_.event_type),
    );
    expect(heard).toEqual(['tactical_turn', 'combatant_faced']);
  });
});
