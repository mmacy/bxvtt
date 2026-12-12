import type { GameEvent } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { monstersAccount, times } from './account';

const ctx = emptyContext();
ctx.members['character-0001'] = { name: 'Wren' };
ctx.members['character-0002'] = { name: 'Tomas' };
ctx.members['character-0003'] = { name: 'Brenna' };

function attack(hit: boolean, defender = 'character-0001'): GameEvent {
  return {
    event_type: 'attack_rolled',
    code: hit ? 'combat.attack.hit' : 'combat.attack.missed',
    attacker_id: 'monster-0001',
    defender_id: defender,
  } as GameEvent;
}
const turn = {
  event_type: 'tactical_turn',
  code: 'tactical.turn.started',
  combatant_id: 'monster-0001',
} as GameEvent;
function damage(target: string, amount: number): GameEvent {
  return { event_type: 'damage_dealt', target_id: target, attacker_id: 'monster-0001', amount } as GameEvent;
}

describe('times', () => {
  it('says once and twice, then numerals', () => {
    expect([1, 2, 3, 11].map(times)).toEqual(['once', 'twice', '3 times', '11 times']);
  });
});

describe('monstersAccount', () => {
  it('is empty when no monster acted', () => {
    expect(
      monstersAccount([{ event_type: 'tactical_round', code: 'tactical.round.opened' } as GameEvent], ctx),
    ).toEqual([]);
  });

  it('says the monsters did not harm anyone when they acted and nothing happened to the party', () => {
    expect(monstersAccount([turn], ctx)).toEqual(["The monsters didn't harm anyone."]);
  });

  it('counts attacks and hits', () => {
    expect(monstersAccount([turn, attack(true)], ctx)[0]).toBe('A monster attacked once and hit.');
    expect(monstersAccount([turn, attack(false)], ctx)[0]).toBe('A monster attacked once and missed.');
    expect(monstersAccount([turn, attack(false), attack(false)], ctx)[0]).toBe(
      'The monsters attacked twice and missed every time.',
    );
    expect(monstersAccount([turn, attack(true), attack(true)], ctx)[0]).toBe(
      'The monsters attacked twice and hit every time.',
    );
    expect(monstersAccount([turn, attack(true), attack(false), attack(false)], ctx)[0]).toBe(
      'The monsters attacked 3 times and hit once.',
    );
  });

  it('counts a blow on a helpless member as a hit', () => {
    const blow = { ...attack(true), code: 'combat.attack.auto_hit' } as GameEvent;
    expect(monstersAccount([turn, blow], ctx)[0]).toBe('A monster attacked once and hit.');
    expect(monstersAccount([turn, blow, attack(false)], ctx)[0]).toBe(
      'The monsters attacked twice and hit once.',
    );
  });

  it('counts an NPC adventurer on the monsters side as a monster', () => {
    const npcTurn = { ...turn, combatant_id: 'npc-0001' } as GameEvent;
    const npcAttack = { ...attack(true), attacker_id: 'npc-0001' } as GameEvent;
    expect(monstersAccount([npcTurn, npcAttack, damage('character-0001', 2)], ctx)).toEqual([
      'A monster attacked once and hit.',
      'Wren lost 2 hit points.',
    ]);
  });

  it('adds up damage for each member, and says who died', () => {
    const events = [
      turn,
      attack(true),
      damage('character-0001', 2),
      damage('character-0001', 3),
      attack(true, 'character-0002'),
      damage('character-0002', 4),
      { event_type: 'death', target_id: 'character-0002' } as GameEvent,
      { event_type: 'death', target_id: 'character-0003' } as GameEvent,
    ];
    const lines = monstersAccount(events, ctx);
    expect(lines[1]).toBe('Wren lost 5 hit points. Tomas lost 4 hit points and died.');
    expect(lines[2]).toBe('Brenna died.');
  });

  it('says a spell was disrupted, a condition, and what the monsters did to leave', () => {
    const events = [
      turn,
      { event_type: 'spell_disrupted', caster_id: 'character-0001' } as GameEvent,
      {
        event_type: 'condition_gained',
        target_id: 'character-0001',
        condition: 'asleep',
        target_dead: false,
      } as GameEvent,
      { event_type: 'monster_fled', label: 'goblin', label_plural: 'goblins', count: 2 } as GameEvent,
      { event_type: 'monster_escaped', label: 'goblin', label_plural: 'goblins', count: 1 } as GameEvent,
    ];
    expect(monstersAccount(events, ctx)).toEqual([
      "Wren's spell was disrupted.",
      'Wren falls asleep.',
      'The goblins ran.',
      'The goblin got away.',
    ]);
  });

  it('counts one hit point as one hit point', () => {
    expect(monstersAccount([turn, attack(true), damage('character-0001', 1)], ctx)[1]).toBe(
      'Wren lost 1 hit point.',
    );
  });
  describe('after the monsters surprise the party', () => {
    const started = (party: boolean, monsters: boolean) =>
      ({
        event_type: 'encounter_started',
        code: 'encounter.started',
        party_surprised: party,
        monsters_surprised: monsters,
      }) as GameEvent;
    const surprise = "The party was surprised and couldn't act in the first round.";

    it('says first that the party was surprised, then what the monsters did', () => {
      expect(
        monstersAccount([started(true, false), turn, attack(true), damage('character-0001', 3)], ctx),
      ).toEqual([surprise, 'A monster attacked once and hit.', 'Wren lost 3 hit points.']);
    });

    it('still says the monsters harmed nobody when they only moved', () => {
      expect(monstersAccount([started(true, false), turn], ctx)).toEqual([
        surprise,
        "The monsters didn't harm anyone.",
      ]);
    });

    it('says nothing of surprise when both sides were surprised or the party was not', () => {
      expect(monstersAccount([started(true, true), turn, attack(false)], ctx)).toEqual([
        'A monster attacked once and missed.',
      ]);
      expect(monstersAccount([started(false, false), turn, attack(false)], ctx)).toEqual([
        'A monster attacked once and missed.',
      ]);
    });
  });
});
