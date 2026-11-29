import { describe, expect, it } from 'vitest';
import { memberTest, redactForPlayers, type GameEvent } from '../protocol';
import { describeEvents, emptyContext, type TextContext } from './index';

// An attack on a defender that turned away: osrlib 2.14 sets `defender_retreating` on it (mmacy/bxvtt#91).

function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Mazpar' };
  ctx.members['character-0002'] = { name: 'Tinks' };
  ctx.members['character-0003'] = { name: 'Flarg' };
  ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2 };
  ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 1' };
  ctx.monsters['monster-0002'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 2' };
  ctx.monsters['monster-0003'] = { label: 'skeleton', labelPlural: 'skeletons' };
  ctx.monsters['monster-0004'] = { label: 'wolf', labelPlural: 'wolves' };
  ctx.monsters['monster-0005'] = { label: 'Gashnak One-Ear' };
  ctx.monsters['npc-0001'] = { label: 'adventurer', labelPlural: 'adventurers', name: 'Mag Corrie' };
  return ctx;
}

function attack(fields: Record<string, unknown>): GameEvent {
  return {
    event_type: 'attack_rolled',
    code: 'combat.attack.hit',
    visibility: 'player',
    attacker_id: 'character-0001',
    defender_id: 'monster-0002',
    attack_name: 'Dagger',
    roll: 16,
    modifier: 2,
    total: 18,
    required: 13,
    defender_ac: 6,
    natural: 16,
    back_stab: false,
    defender_retreating: true,
    ...fields,
  } as unknown as GameEvent;
}

function damage(attacker: string, target: string, amount: number): GameEvent {
  return {
    event_type: 'damage_dealt',
    code: 'combat.damage.dealt',
    visibility: 'player',
    target_id: target,
    attacker_id: attacker,
    amount,
    rolls: [amount],
    keys: [],
    non_regenerable: false,
  } as unknown as GameEvent;
}

function texts(events: GameEvent[]): string[] {
  return describeEvents(events, context()).map((line) => line.text);
}

describe('an attack on a retreating defender', () => {
  it('opens a member’s hit on a monster with the moment it turns to run, and merges the damage', () => {
    expect(texts([attack({}), damage('character-0001', 'monster-0002', 4)])).toEqual([
      'As Goblin 2 turns to run, Mazpar hits it with a dagger for 4 damage.',
    ]);
  });

  it('words a hit with no damage after it, and a miss', () => {
    expect(texts([attack({ attacker_id: 'character-0003', attack_name: 'Sword' })])).toEqual([
      'As Goblin 2 turns to run, Flarg hits it with a sword.',
    ]);
    expect(texts([attack({ code: 'combat.attack.missed' })])).toEqual([
      'As Goblin 2 turns to run, Mazpar misses it with a dagger.',
    ]);
  });

  it('words a back-stab that hits and one that misses', () => {
    const stab = { attacker_id: 'character-0002', attack_name: 'Sword', back_stab: true };
    expect(texts([attack(stab), damage('character-0002', 'monster-0002', 6)])).toEqual([
      'As Goblin 2 turns to run, Tinks back-stabs it with a sword for 6 damage.',
    ]);
    expect(texts([attack({ ...stab, code: 'combat.attack.missed' })])).toEqual([
      'As Goblin 2 turns to run, Tinks misses a back-stab on it with a sword.',
    ]);
  });

  it('keeps the ending of a hit that the defender absorbs, and names a labelled monster with “the”', () => {
    const absorbed = {
      event_type: 'damage_absorbed',
      code: 'combat.damage.absorbed',
      visibility: 'player',
      target_id: 'monster-0003',
      attacker_id: 'character-0003',
      keys: ['slashing'],
    } as unknown as GameEvent;
    expect(
      texts([
        attack({ attacker_id: 'character-0003', defender_id: 'monster-0003', attack_name: 'Sword' }),
        absorbed,
      ]),
    ).toEqual(['As the skeleton turns to run, Flarg hits it with a sword, but it has no effect.']);
  });

  it('leaves an automatic hit on a helpless defender as it was', () => {
    expect(
      texts([attack({ code: 'combat.attack.auto_hit', roll: null, total: null, natural: null })]),
    ).toEqual(['Mazpar strikes the helpless Goblin 2 with a dagger.']);
  });

  it('leaves the death that follows as it was', () => {
    const death = {
      event_type: 'death',
      code: 'combat.death.died',
      visibility: 'player',
      target_id: 'monster-0002',
    } as unknown as GameEvent;
    const lines = texts([attack({}), damage('character-0001', 'monster-0002', 4), death]);
    expect(lines[0]).toBe('As Goblin 2 turns to run, Mazpar hits it with a dagger for 4 damage.');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('Goblin 2 dies.');
  });

  it('keeps a leading "An" in a member’s name, and drops the article only from a monster’s label', () => {
    const ctx = context();
    ctx.members['character-0004'] = { name: 'An Li' };
    const lines = describeEvents(
      [attack({ attacker_id: 'monster-0001', defender_id: 'character-0004', attack_name: 'weapon' })],
      ctx,
    ).map((line) => line.text);
    expect(lines).toEqual(['As An Li turns to retreat, Goblin 1 hits them.']);
  });

  it('opens a monster’s attack on a member who declared a retreat with the member turning to retreat', () => {
    const goblin = { attacker_id: 'monster-0001', defender_id: 'character-0002', attack_name: 'weapon' };
    expect(texts([attack(goblin), damage('monster-0001', 'character-0002', 3)])).toEqual([
      'As Tinks turns to retreat, Goblin 1 hits them for 3 damage.',
    ]);
    expect(texts([attack({ ...goblin, code: 'combat.attack.missed' })])).toEqual([
      'As Tinks turns to retreat, Goblin 1 misses them.',
    ]);
    const wolf = { attacker_id: 'monster-0004', defender_id: 'character-0002', attack_name: 'bite' };
    expect(texts([attack(wolf), damage('monster-0004', 'character-0002', 2)])).toEqual([
      'As Tinks turns to retreat, a wolf hits them with its bite for 2 damage.',
    ]);
  });

  it('names a monster with a proper name and an NPC adventurer as “them”', () => {
    expect(texts([attack({ defender_id: 'monster-0005' })])).toEqual([
      'As Gashnak One-Ear turns to run, Mazpar hits them with a dagger.',
    ]);
    expect(texts([attack({ defender_id: 'npc-0001' })])).toEqual([
      'As Mag Corrie turns to run, Mazpar hits them with a dagger.',
    ]);
  });

  it('reads an attack without the field, or with it false, as before', () => {
    const stored = attack({});
    delete (stored as { defender_retreating?: boolean }).defender_retreating;
    expect(texts([stored, damage('character-0001', 'monster-0002', 4)])).toEqual([
      'Mazpar hits Goblin 2 with a dagger for 4 damage.',
    ]);
    expect(texts([attack({ defender_retreating: false })])).toEqual(['Mazpar hits Goblin 2 with a dagger.']);
  });
});

describe('a player’s copy of an attack on a retreating defender', () => {
  const members = memberTest(['character-0001', 'character-0002']);

  it('keeps defender_retreating and loses the monster’s numbers', () => {
    const onMonster = attack({});
    const onMember = attack({
      attacker_id: 'monster-0001',
      defender_id: 'character-0002',
      attack_name: 'weapon',
    });
    const [mine, theirs] = redactForPlayers([onMonster, onMember], [], members).events;
    expect(mine).toHaveProperty('defender_retreating', true);
    expect(mine).not.toHaveProperty('required');
    expect(mine).not.toHaveProperty('defender_ac');
    expect(mine).toMatchObject({ roll: 16, modifier: 2, total: 18 });
    expect(theirs).toHaveProperty('defender_retreating', true);
    for (const field of ['roll', 'modifier', 'total', 'required', 'natural'])
      expect(theirs, field).not.toHaveProperty(field);
  });

  it('reads the same line for a player and the referee, with the player’s detail left without the numbers', () => {
    const events = [attack({}), damage('character-0001', 'monster-0002', 4)];
    const player = redactForPlayers(events, [], members).events;
    const read = (list: GameEvent[]) =>
      describeEvents(list, context()).map((line) => [line.text, line.detail]);
    expect(read(events)).toEqual([
      [
        'As Goblin 2 turns to run, Mazpar hits it with a dagger for 4 damage.',
        'Rolled 16 +2 = 18, needed 13 against armour class 6. Damage dice: 4.',
      ],
    ]);
    expect(read(player)).toEqual([
      [
        'As Goblin 2 turns to run, Mazpar hits it with a dagger for 4 damage.',
        'Rolled 16 +2 = 18. Damage dice: 4.',
      ],
    ]);
    const onTinks = [
      attack({ attacker_id: 'monster-0001', defender_id: 'character-0002', attack_name: 'weapon' }),
      damage('monster-0001', 'character-0002', 3),
    ];
    expect(read(redactForPlayers(onTinks, [], members).events)).toEqual([
      ['As Tinks turns to retreat, Goblin 1 hits them for 3 damage.', undefined],
    ]);
  });
});
