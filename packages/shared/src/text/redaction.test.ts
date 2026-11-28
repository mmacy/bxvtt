import { describe, expect, it } from 'vitest';
import { memberTest, redactForPlayers, type GameEvent } from '../protocol';
import { describeEvents, emptyContext, type TextContext } from './index';

function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Flarg' };
  ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 1, size: 1 };
  ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 1' };
  return ctx;
}

const goblinHits = [
  {
    event_type: 'attack_rolled',
    code: 'combat.attack.hit',
    visibility: 'player',
    attacker_id: 'monster-0001',
    defender_id: 'character-0001',
    attack_name: 'weapon',
    roll: 14,
    modifier: 1,
    total: 15,
    required: 13,
    defender_ac: 6,
    natural: 14,
    back_stab: false,
  },
  {
    event_type: 'damage_dealt',
    code: 'combat.damage.dealt',
    visibility: 'player',
    target_id: 'character-0001',
    attacker_id: 'monster-0001',
    amount: 3,
    rolls: [3],
    keys: [],
    non_regenerable: false,
  },
] as unknown as GameEvent[];

const flargHits = [
  {
    event_type: 'attack_rolled',
    code: 'combat.attack.hit',
    visibility: 'player',
    attacker_id: 'character-0001',
    defender_id: 'monster-0001',
    attack_name: 'Sword',
    roll: 16,
    modifier: -1,
    total: 15,
    required: 13,
    defender_ac: 6,
    natural: 16,
    back_stab: false,
  },
] as unknown as GameEvent[];

const goblinSaves = [
  {
    event_type: 'saving_throw_rolled',
    code: 'combat.save.passed',
    visibility: 'player',
    target_id: 'monster-0001',
    category: 'spells',
    roll: 17,
    modifier: 0,
    required: 16,
  },
] as unknown as GameEvent[];

/** The text and detail of each line, as the referee or a player reads the events. */
function read(events: GameEvent[], player: boolean): Array<[string, string | undefined]> {
  const copy = player ? redactForPlayers(events, [], memberTest(['character-0001'])).events : events;
  return describeEvents(copy, context()).map((line) => [line.text, line.detail]);
}

describe('a player sees only the outcome of a monster’s roll', () => {
  it('reads a monster’s attack', () => {
    expect(read(goblinHits, false)).toEqual([
      [
        'Goblin 1 hits Flarg for 3 damage.',
        'Rolled 14 +1 = 15, needed 13 against armour class 6. Damage dice: 3.',
      ],
    ]);
    expect(read(goblinHits, true)).toEqual([['Goblin 1 hits Flarg for 3 damage.', 'Damage dice: 3.']]);
  });

  it('reads a member’s attack on a monster', () => {
    expect(read(flargHits, false)).toEqual([
      ['Flarg hits Goblin 1 with a sword.', 'Rolled 16 -1 = 15, needed 13 against armour class 6.'],
    ]);
    expect(read(flargHits, true)).toEqual([['Flarg hits Goblin 1 with a sword.', 'Rolled 16 -1 = 15.']]);
  });

  it('leaves out a natural 1 on a member’s attack, which would say the total was enough to hit', () => {
    const [attack] = flargHits;
    if (attack === undefined) throw new Error('no attack');
    const fumble = [
      { ...attack, code: 'combat.attack.missed', roll: 1, total: 14, natural: 1 },
    ] as GameEvent[];
    expect(read(fumble, false)[0]?.[1]).toBe(
      'Rolled 1 -1 = 14, needed 13 against armour class 6, a natural 1.',
    );
    expect(read(fumble, true)[0]?.[1]).toBe('Rolled 1 -1 = 14.');
  });

  it('leaves a monster’s experience value and true kind out of a player’s line for its defeat', () => {
    const defeat = {
      event_type: 'monster_defeated',
      code: 'battle.monster.defeated',
      visibility: 'player',
      monster_id: 'monster-0001',
      template_id: 'doppelganger',
      outcome: 'slain',
      xp: 125,
    } as unknown as GameEvent;
    const player = redactForPlayers([defeat], ['monster-0001 (doppelganger) is slain.'], memberTest([]));
    expect(player.events[0]).not.toHaveProperty('xp');
    expect(player.messages).toEqual(['monster-0001 is slain.']);
  });

  it('reads a monster’s saving throw', () => {
    expect(read(goblinSaves, false)).toEqual([
      ['Goblin 1 passes a saving throw versus rods, staves, or spells.', 'Rolled 17 +0, needed 16 or more.'],
    ]);
    expect(read(goblinSaves, true)).toEqual([
      ['Goblin 1 passes a saving throw versus rods, staves, or spells.', undefined],
    ]);
  });

  it('leaves the numbers out of bxapi’s line too, and keeps the referee’s copy whole', () => {
    const messages = ['monster-0001 hits character-0001 with weapon: rolled 14+1 = 15, needing 13.', ''];
    const player = redactForPlayers(goblinHits, messages, memberTest([]));
    expect(player.messages[0]).toBe('monster-0001 hits character-0001 with weapon.');
    expect(player.events[0]).not.toHaveProperty('roll');
    expect(player.events[0]).not.toHaveProperty('required');
    expect(goblinHits[0]).toHaveProperty('roll', 14);
  });
});
