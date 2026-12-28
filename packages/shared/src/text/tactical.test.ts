import { describe, expect, it } from 'vitest';
import { memberTest, redactForPlayers, redactEvent, type GameEvent } from '../protocol';
import {
  describeEvents,
  describeRejection,
  describeRoll,
  emptyContext,
  SILENT_EVENT_CODES,
  type TextContext,
} from './index';

const isMember = memberTest(['character-0001', 'character-0002']);

function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Wren' };
  ctx.members['character-0002'] = { name: 'Brenna' };
  ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 1' };
  return ctx;
}

/** An event the way bxapi records it for the referee, with the fields of a tactical event. */
const event = (fields: Record<string, unknown>) =>
  ({ visibility: 'player', ...fields }) as unknown as GameEvent;

describe("a player's copy of a tactical event", () => {
  it('puts the squares a member could see in the path of a monster move, and clears the facing when it ends unseen', () => {
    const move = event({
      event_type: 'combatant_moved',
      code: 'tactical.combatant.moved',
      combatant_id: 'monster-0001',
      group_id: 'group-0001',
      label: 'goblin',
      path: [
        [9, 0],
        [8, 0],
        [7, 0],
        [6, 0],
      ],
      player_path: [
        [8, 0],
        [7, 0],
      ],
      player_cost: 2,
      facing: 'west',
      cost: 6,
      movement_left: null,
      move: null,
    });
    const endsUnseen = redactEvent(move, isMember);
    expect(endsUnseen).toMatchObject({
      path: [
        [8, 0],
        [7, 0],
      ],
      cost: 2,
      player_path: null,
      player_cost: null,
      facing: null,
    });
    const endsSeen = redactEvent(
      {
        ...move,
        path: [
          [9, 0],
          [8, 0],
          [7, 0],
        ],
      } as unknown as GameEvent,
      isMember,
    );
    expect(endsSeen).toMatchObject({ cost: 2, facing: 'west', player_path: null });
  });

  it('leaves a move that no square hides, and a member move, as they are', () => {
    const walked = event({
      event_type: 'combatant_moved',
      code: 'tactical.combatant.moved',
      combatant_id: 'character-0001',
      path: [
        [5, 0],
        [6, 0],
      ],
      player_path: null,
      player_cost: null,
      facing: 'east',
      cost: 2,
    });
    expect(redactEvent(walked, isMember)).toBe(walked);
  });

  it('leaves the monsters that were unseen out of the roll, and keeps the numbers of those in view', () => {
    const roll = event({
      event_type: 'tactical_initiative_rolled',
      code: 'combat.initiative.rolled',
      mode: 'individual',
      entries: [
        { key: 'character-0001', rolls: [4], modifier: 1, total: 5 },
        { key: 'monster-0001', rolls: [3], modifier: 0, total: 3 },
        { key: 'monster-0002', rolls: [6], modifier: 0, total: 6 },
      ],
      order: ['monster-0002', 'character-0001', 'monster-0001'],
      fixed: [{ key: 'monster-0002', place: 'first' }],
      unseen: ['monster-0002'],
    });
    expect(redactEvent(roll, isMember)).toEqual({
      ...roll,
      entries: [
        { key: 'character-0001', rolls: [4], modifier: 1, total: 5 },
        { key: 'monster-0001', rolls: [3], modifier: 0, total: 3 },
      ],
      order: ['character-0001', 'monster-0001'],
      fixed: [],
      unseen: [],
    });
  });

  it('hides the size of a battlefield built from the map', () => {
    const derived = event({
      event_type: 'battlefield_set',
      code: 'tactical.field.derived',
      width: 40,
      height: 30,
    });
    const supplied = event({
      event_type: 'battlefield_set',
      code: 'tactical.field.supplied',
      width: 12,
      height: 8,
    });
    expect(redactEvent(derived, isMember)).toMatchObject({ width: null, height: null });
    expect(redactEvent(supplied, isMember)).toBe(supplied);
  });

  it("words bxapi's line for a copy that bxapi's own line would give away", () => {
    const { messages } = redactForPlayers(
      [
        event({
          event_type: 'combatant_moved',
          code: 'tactical.combatant.moved',
          combatant_id: 'monster-0001',
          label: 'goblin',
          path: [
            [9, 0],
            [8, 0],
          ],
          player_path: [[8, 0]],
          player_cost: 0,
          facing: 'west',
          cost: 2,
        }),
        event({ event_type: 'battlefield_set', code: 'tactical.field.derived', width: 40, height: 30 }),
      ],
      ['The goblin monster-0001 moves to (8, 0), facing west.', 'The fight spreads across 40 by 30 squares.'],
      isMember,
    );
    expect(messages).toEqual([
      'The goblin monster-0001 moves to (8, 0), facing west.',
      'The fight spreads across the ground around the party.',
    ]);
  });
});

describe('the feed lines of a tactical battle', () => {
  const lines = (events: GameEvent[]) => describeEvents(events, context()).map((line) => line.text);

  it('leaves out what the board shows: a placement, a move, a facing, a turn starting, ending, or delayed, the field, and the round ending', () => {
    const silent = [
      {
        event_type: 'combatant_placed',
        code: 'tactical.combatant.placed',
        combatant_id: 'character-0001',
        label: '',
        square: [5, 0],
        facing: 'east',
      },
      {
        event_type: 'combatant_moved',
        code: 'tactical.combatant.moved',
        combatant_id: 'character-0001',
        label: '',
        path: [
          [5, 0],
          [6, 0],
        ],
        facing: 'east',
        cost: 2,
      },
      {
        event_type: 'combatant_faced',
        code: 'tactical.combatant.faced',
        combatant_id: 'character-0001',
        label: '',
        facing: 'east',
        toward_id: 'monster-0001',
      },
      {
        event_type: 'tactical_turn',
        code: 'tactical.turn.started',
        combatant_id: 'character-0001',
        label: '',
      },
      { event_type: 'tactical_turn', code: 'tactical.turn.ended', combatant_id: 'character-0001', label: '' },
      {
        event_type: 'tactical_turn',
        code: 'tactical.turn.delayed',
        combatant_id: 'character-0002',
        label: '',
      },
      { event_type: 'battlefield_set', code: 'tactical.field.derived', width: null, height: null },
      { event_type: 'tactical_round', code: 'tactical.round.ended', round: 1, moves: {} },
    ];
    expect(lines(silent.map(event))).toEqual([]);
    expect([...SILENT_EVENT_CODES]).toEqual(['tactical.round.ended']);
  });

  it('gives a round start, a blocked move, a member leaving, and the initiative a line', () => {
    expect(
      lines(
        [
          { event_type: 'tactical_round', code: 'tactical.round.opened', round: 2, moves: {} },
          {
            event_type: 'tactical_initiative_rolled',
            code: 'combat.initiative.rolled',
            mode: 'side',
            // A player's copy: no total for the monsters, and the unseen monsters are out of `order`.
            entries: [{ key: 'party', rolls: [4], modifier: 0, total: 4 }, { key: 'monsters' }],
            order: ['character-0001', 'character-0002'],
            fixed: [],
            unseen: [],
          },
          {
            event_type: 'combatant_blocked',
            code: 'tactical.combatant.blocked',
            combatant_id: 'character-0001',
            label: '',
            square: [6, 0],
            problem: 'wall',
            cost: 2,
          },
          {
            event_type: 'combatant_left',
            code: 'tactical.combatant.left',
            combatant_id: 'character-0001',
            label: '',
            exit: '5,0:east',
          },
        ].map(event),
      ),
    ).toEqual([
      'Round 2 begins.',
      'The party rolls initiative.',
      'Wren walks into a wall and stops.',
      'Wren leaves the battle.',
    ]);
  });
});

describe('the refusals of a tactical battle', () => {
  it('names the member and the enemy, and no square', () => {
    const ctx = context();
    expect(
      describeRejection(
        { code: 'tactical.move.in_melee', params: { character: 'character-0001', enemy: 'monster-0001' } },
        ctx,
      ),
    ).toBe('Wren is in melee with Goblin 1.');
    expect(
      describeRejection(
        {
          code: 'tactical.move.illegal_step',
          params: { character: 'character-0001', problem: 'wall', step: 2 },
        },
        ctx,
      ),
    ).toBe('That path goes through a wall.');
  });
});

describe('the wording of a battle on the grid', () => {
  it('reads a round that members declare a move for, and a roll with monsters the party could not see', () => {
    const ctx = context();
    const [round, roll] = describeEvents(
      [
        event({
          event_type: 'tactical_round',
          code: 'tactical.round.opened',
          round: 2,
          moves: { 'character-0002': 'fighting_withdrawal', 'character-0001': 'retreat' },
        }),
        event({
          event_type: 'tactical_initiative_rolled',
          code: 'combat.initiative.rolled',
          mode: 'individual',
          entries: [],
          order: ['character-0001', 'monster-0001'],
          fixed: [],
          unseen: ['monster-0001', 'monster-0002'],
        }),
      ],
      ctx,
    );
    expect(round?.text).toBe(
      'Round 2 begins. Brenna declares a fighting withdrawal. Wren declares a retreat.',
    );
    expect(roll?.refereeDetail).toBe("The party can't see Goblin 1 or a monster.");
  });

  it('words two refusals for the grid when the context has the mode', () => {
    const grid = { ...context(), mode: 'tactical' };
    const params = { character: 'character-0001', item: 'sword' };
    expect(describeRejection({ code: 'battle.declaration.hide_in_front_rank', params }, grid)).toBe(
      'Wren is next to an enemy.',
    );
    expect(describeRejection({ code: 'battle.declaration.weapon_not_wielded', params }, grid)).toBe(
      "Wren isn't wielding a sword.",
    );
    expect(describeRejection({ code: 'battle.declaration.hide_in_front_rank', params }, context())).toBe(
      'Wren will be in the front rank this round.',
    );
  });
});

describe('the rolls of an individual initiative', () => {
  const wren = { key: 'character-0001', rolls: [4, 5], modifier: 1, total: 5 };
  const brenna = { key: 'character-0002', rolls: [2], modifier: 0, total: 2 };
  const goblin = { key: 'monster-0001', rolls: [5, 2], modifier: 0, total: 5 };
  const lineOf = (order: string[], entries: object[] = [brenna, wren, goblin]) =>
    describeEvents(
      [
        event({
          event_type: 'tactical_initiative_rolled',
          code: 'combat.initiative.rolled',
          mode: 'individual',
          fixed: [],
          unseen: [],
          entries,
          order,
        }),
      ],
      context(),
    )[0];
  const said = {
    wren: { id: 'character-0001', text: 'Wren rolled 4 +1 = 5, then 5 in the roll-off.' },
    goblin: { id: 'monster-0001', text: 'Goblin 1 rolled 5, then 2 in the roll-off.' },
    brenna: { id: 'character-0002', text: 'Brenna rolled 2.' },
  };

  it('has a line for each combatant, in the order that the roll gives', () => {
    const line = lineOf(['character-0001', 'monster-0001', 'character-0002']);
    expect(line?.detailLines).toEqual([said.wren, said.goblin, said.brenna]);
    expect(line?.detail).toBe([said.wren, said.goblin, said.brenna].map(({ text }) => text).join(' '));
  });

  it('keeps the order of the rolls in an entry with no order, and puts one that the order leaves out last', () => {
    expect(lineOf([])?.detailLines).toEqual([said.brenna, said.wren, said.goblin]);
    expect(lineOf(['monster-0001', 'character-0001'])?.detailLines).toEqual([
      said.goblin,
      said.wren,
      said.brenna,
    ]);
  });

  it('has a neutral heading and its dice in the story and in Rolls when the entry has no order', () => {
    for (const [event_type, order] of [
      ['tactical_initiative_rolled', []],
      ['tactical_initiative_rolled', undefined],
      ['initiative_rolled', []],
    ] as const) {
      const roll = event({
        event_type,
        code: 'combat.initiative.rolled',
        mode: 'individual',
        fixed: [],
        unseen: [],
        entries: [brenna, goblin, wren],
        order,
      });
      const lines = [said.brenna, said.goblin, said.wren];
      const [line] = describeEvents([roll], context());
      expect(line).toMatchObject({ text: 'The combatants roll for initiative.', detailLines: lines });
      const row = describeRoll(roll, context());
      expect(row).toMatchObject({ label: 'Initiative', detailLines: lines });
      expect(row?.badge).toBeUndefined();
    }
  });

  it('has no line and no roll when the entry has neither an order nor dice', () => {
    expect(lineOf([], [{ key: 'monster-0001' }])).toBeUndefined();
  });

  it('has no line for a combatant whose roll the reader has no numbers of', () => {
    expect(lineOf(['monster-0001', 'character-0001'], [wren, { key: 'monster-0001' }])?.detailLines).toEqual([
      said.wren,
    ]);
  });
});

describe('the line of a side initiative roll', () => {
  const roll = (fields: Record<string, unknown>) =>
    describeEvents(
      [
        event({
          event_type: 'tactical_initiative_rolled',
          code: 'combat.initiative.rolled',
          mode: 'side',
          fixed: [],
          unseen: [],
          ...fields,
        }),
      ],
      context(),
    )[0];
  const party = (total: number) => ({ key: 'party', rolls: [total], modifier: 0, total });
  const monsters = (total: number) => ({ key: 'monsters', rolls: [total], modifier: 0, total });

  it('names the winner from the totals of the referee copy, even when a slow weapon puts the monsters first', () => {
    const slow = roll({
      entries: [party(5), monsters(2)],
      order: ['monster-0001', 'character-0001', 'character-0002'],
    });
    expect(slow?.text).toBe('The party wins initiative.');
    const monstersWin = roll({
      entries: [party(2), monsters(5)],
      order: ['monster-0001', 'character-0001'],
    });
    expect(monstersWin?.text).toBe('The monsters win initiative.');
  });

  it('reads the winner that a player copy states, and names none in a copy stored without it', () => {
    const copy = {
      entries: [party(5), { key: 'monsters' }],
      order: ['monster-0001', 'character-0001'],
    };
    expect(roll({ ...copy, winner: 'party' })?.text).toBe('The party wins initiative.');
    expect(roll(copy)?.text).toBe('The party rolls initiative.');
  });

  it('names no winner when a player copy holds only members, and keeps the party roll in the detail', () => {
    const copy = roll({ entries: [party(5), { key: 'monsters' }], order: ['character-0001'] });
    expect(copy?.text).toBe('The party rolls initiative.');
    expect(copy?.detail).toBe('Party rolled 5.');
  });
});
