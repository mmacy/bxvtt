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
      detail: 'Rolled 16 −1 = 15.',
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
          winner: 'monsters',
          order: ['group-0001', 'character-0001'],
        }),
        ctx,
      ),
    ).toMatchObject({
      label: 'Initiative against the goblins',
      badge: 'Enemy won',
      owner: { kind: 'initiative' },
    });
  });

  it('names the side that won the roll when a group with a fixed place leads the order', () => {
    const initiative = (winner: string, order: string[]) =>
      describeRoll(
        event({
          event_type: 'initiative_rolled',
          code: 'combat.initiative.rolled',
          mode: 'side',
          entries: [],
          winner,
          order,
          fixed: [{ key: 'group-0001', place: 'first' }],
        }),
        context(),
      );
    expect(initiative('party', ['group-0001', 'character-0001', 'group-0002'])?.badge).toBe('Party won');
    expect(initiative('monsters', ['group-0001', 'group-0002', 'character-0001'])?.badge).toBe('Enemy won');
  });

  it('says which side won in individual initiative without a map, and no side on a grid', () => {
    const initiative = (event_type: string, mode: string) =>
      describeRoll(
        event({
          event_type,
          code: 'combat.initiative.rolled',
          mode,
          entries: [],
          ...(mode === 'side' ? { winner: 'party' } : {}),
          order: ['character-0001', 'monster-0001'],
          unseen: [],
        }),
        context(),
      );
    expect(initiative('initiative_rolled', 'individual')?.badge).toBe('Party won');
    expect(initiative('tactical_initiative_rolled', 'side')?.badge).toBe('Party won');
    const grid = initiative('tactical_initiative_rolled', 'individual');
    expect(grid).toMatchObject({ label: 'Initiative', owner: { kind: 'initiative' } });
    expect(grid?.badge).toBeUndefined();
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

  it("writes 's for every singular name, and a bare apostrophe for a plural group's morale", () => {
    const ctx = context();
    ctx.members['character-0002'] = { name: 'Tinks' };
    ctx.groups['group-0002'] = { label: 'Mag Corrie', labelPlural: "Mag's bodyguards", count: 1, size: 1 };
    const attack = describeRoll(
      event({
        event_type: 'attack_rolled',
        code: 'combat.attack.missed',
        attacker_id: 'character-0002',
        defender_id: 'monster-0002',
        attack_name: 'Sword',
        back_stab: false,
      }),
      ctx,
    );
    expect(attack?.label).toBe("Tinks's attack on Goblin 2");
    const morale = (subject: string) =>
      describeRoll(
        {
          event_type: 'morale_checked',
          code: 'combat.morale.held',
          visibility: 'referee',
          subject,
        } as LooseEvent,
        ctx,
      )?.label;
    expect(morale('group-0001')).toBe("The goblins' morale");
    expect(morale('group-0002')).toBe("Mag Corrie's morale");
    expect(morale('party')).toBe("The party's morale");
  });

  it("names the trap's chance to spring, and gives a kind it doesn't know a plain label", () => {
    const detection = (kind: string, character_id?: string) =>
      describeRoll(
        {
          event_type: 'detection_rolled',
          code: 'exploration.detection.rolled',
          visibility: 'referee',
          kind,
          chance: 2,
          roll: 3,
          passed: false,
          ...(character_id === undefined ? {} : { character_id }),
        } as LooseEvent,
        context(),
      )?.label;
    expect(detection('trap_spring')).toBe("The trap's chance to spring");
    expect(detection('listening', 'character-0001')).toBe("Mazpar's roll to listen at the door");
    expect(detection('read_runes', 'character-0001')).toBe('Hidden roll');
    expect(detection('listening')).toBe('Hidden roll');
  });
});
