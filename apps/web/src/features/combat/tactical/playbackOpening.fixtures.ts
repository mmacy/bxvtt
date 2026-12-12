/** Feed entries for the tests of a battle that opens with the monsters' free round. */
import type { GameEntry, GameEvent, GameState } from '@bxvtt/shared/protocol';

/** The events of a battle that opens with the monsters' free round, as bxapi 0.17.0 records it. */
export function freeRoundEvents(): GameEvent[] {
  return [
    {
      event_type: 'encounter_started',
      code: 'encounter.started',
      party_surprised: true,
      monsters_surprised: false,
    },
    { event_type: 'battle_started', code: 'battle.started' },
    {
      event_type: 'combatant_placed',
      code: 'tactical.combatant.placed',
      combatant_id: 'character-0001',
      square: [16, 24],
      facing: 'north',
    },
    {
      event_type: 'combatant_placed',
      code: 'tactical.combatant.placed',
      combatant_id: 'monster-0001',
      group_id: 'group-0001',
      square: [16, 12],
      facing: 'south',
    },
    {
      event_type: 'combatant_placed',
      code: 'tactical.combatant.placed',
      combatant_id: 'monster-0002',
      group_id: 'group-0001',
      square: [16, 13],
      facing: 'south',
    },
    { event_type: 'tactical_round', code: 'tactical.round.opened', round: 1 },
    { event_type: 'tactical_turn', code: 'tactical.turn.started', combatant_id: 'monster-0001' },
    {
      event_type: 'combatant_moved',
      code: 'tactical.combatant.moved',
      combatant_id: 'monster-0001',
      path: [
        [16, 12],
        [16, 18],
      ],
      facing: 'south',
    },
    {
      event_type: 'attack_rolled',
      code: 'combat.attack.hit',
      attacker_id: 'monster-0001',
      defender_id: 'character-0001',
    },
    { event_type: 'damage_dealt', code: 'combat.damage.dealt', target_id: 'character-0001', amount: 2 },
    { event_type: 'tactical_round', code: 'tactical.round.ended', round: 1 },
  ].map((event) => ({ visibility: 'player', ...event })) as unknown as GameEvent[];
}

/** The entry that opened the fixture's battle with the monsters' free round, at the game's revision. */
export function openingEntry(game: GameState, seq: number, events = freeRoundEvents()): GameEntry {
  return {
    kind: 'game',
    seq,
    created_at: '2026-12-11T00:00:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    command_type: null,
    revision: game.revision,
    session_id: game.session_id,
    events,
    messages: [],
  } as unknown as GameEntry;
}
