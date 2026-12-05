import { describe, expect, it } from 'vitest';
import { memberTest, redactEvent, type GameEvent } from './index';

const isMember = memberTest(['character-0001']);
const event = (fields: Record<string, unknown>) =>
  ({ visibility: 'player', ...fields }) as unknown as GameEvent;

describe("a player's copy of an event's effect ids (osrlib 2.19.0, #612)", () => {
  it("takes the players' id in effect_id and empties player_effect_id, as the engine's copy does", () => {
    const gained = event({
      event_type: 'condition_gained',
      code: 'effects.condition.gained',
      target_id: 'character-0001',
      condition: 'blind',
      effect_id: 'effect-0004',
      player_effect_id: 'player-effect-0001',
    });
    expect(redactEvent(gained, isMember)).toMatchObject({
      effect_id: 'player-effect-0001',
      player_effect_id: null,
    });
  });

  it("swaps a dispel's lists, and leaves an event with no player ids as it is", () => {
    const dispel = event({
      event_type: 'magic_dispelled',
      code: 'magic.dispel.cast',
      caster_id: 'character-0001',
      released_effect_ids: ['effect-0002', 'effect-0005'],
      surviving_effect_ids: ['effect-0007'],
      released_player_effect_ids: ['player-effect-0001', 'player-effect-0002'],
      surviving_player_effect_ids: ['player-effect-0003'],
    });
    expect(redactEvent(dispel, isMember)).toMatchObject({
      released_effect_ids: ['player-effect-0001', 'player-effect-0002'],
      surviving_effect_ids: ['player-effect-0003'],
      released_player_effect_ids: [],
      surviving_player_effect_ids: [],
    });
    const stored = event({
      event_type: 'condition_removed',
      code: 'effects.condition.removed',
      target_id: 'character-0001',
      condition: 'blind',
      effect_id: 'effect-0001',
    });
    expect(redactEvent(stored, isMember)).toBe(stored);
  });
});
