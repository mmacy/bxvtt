import { describe, expect, it } from 'vitest';
import { emptyContext, type LooseEvent, type TextContext } from './index';
import { describeRoll } from './rolls';

function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Mazpar' };
  ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2 };
  ctx.monsters['monster-0002'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 2' };
  return ctx;
}

const event = (fields: Record<string, unknown>) => ({ visibility: 'player', ...fields }) as LooseEvent;

describe('engine roll rows', () => {
  it("names an attack, its outcome, and the d20's face", () => {
    const row = describeRoll(
      event({
        event_type: 'attack_rolled',
        code: 'combat.attack.hit',
        attacker_id: 'character-0001',
        defender_id: 'monster-0002',
        attack_name: 'Sword',
        roll: 16,
        modifier: -1,
        total: 15,
        back_stab: false,
      }),
      context(),
    );
    expect(row).toMatchObject({
      label: "Mazpar's attack on Goblin 2",
      badge: 'Hit',
      d20: 16,
      detail: 'Rolled 16 -1 = 15.',
      owner: { kind: 'creature', id: 'character-0001' },
      refereeOnly: false,
    });
  });

  it("gives a monster's attack that a player received only its outcome", () => {
    const row = describeRoll(
      event({
        event_type: 'attack_rolled',
        code: 'combat.attack.missed',
        attacker_id: 'monster-0002',
        defender_id: 'character-0001',
        attack_name: 'weapon',
        back_stab: false,
      }),
      context(),
    );
    expect(row).toEqual({
      label: "Goblin 2's attack on Mazpar",
      badge: 'Miss',
      owner: { kind: 'creature', id: 'monster-0002' },
      refereeOnly: false,
      eventType: 'attack_rolled',
    });
  });

  it('names damage, a save, and initiative', () => {
    const ctx = context();
    expect(
      describeRoll(
        event({
          event_type: 'damage_dealt',
          code: 'combat.damage.dealt',
          attacker_id: 'character-0001',
          target_id: 'monster-0002',
          amount: 4,
          rolls: [4],
          keys: [],
        }),
        ctx,
      ),
    ).toMatchObject({ label: "Mazpar's damage to Goblin 2", badge: '4 damage', detail: 'Damage dice: 4.' });
    expect(
      describeRoll(
        event({
          event_type: 'saving_throw_rolled',
          code: 'combat.save.failed',
          target_id: 'monster-0002',
          category: 'spells',
        }),
        ctx,
      ),
    ).toMatchObject({ label: "Goblin 2's save against rods, staves, or spells", badge: 'Failed' });
    expect(
      describeRoll(
        event({
          event_type: 'initiative_rolled',
          code: 'combat.initiative.rolled',
          mode: 'side',
          entries: [],
          order: ['group-0001', 'character-0001'],
        }),
        ctx,
      ),
    ).toMatchObject({ label: 'Initiative', badge: 'Monsters first', owner: { kind: 'initiative' } });
  });

  it("marks the referee's rolls", () => {
    const row = describeRoll(
      {
        event_type: 'morale_checked',
        code: 'combat.morale.held',
        visibility: 'referee',
        subject: 'group-0001',
        score: 7,
        roll: 5,
        modifier: 0,
        held: true,
      } as LooseEvent,
      context(),
    );
    expect(row).toMatchObject({
      label: "The goblins' morale",
      owner: { kind: 'referee' },
      refereeOnly: true,
    });
  });

  it('has no row for an event that rolls nothing', () => {
    expect(
      describeRoll(event({ event_type: 'battle_round', code: 'battle.round.started', round: 2 }), context()),
    ).toBeNull();
  });
});
