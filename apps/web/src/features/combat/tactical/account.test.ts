import type { GameEvent } from '@bxvtt/shared/protocol';
import { emptyContext, type TextContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { monstersAccount, times } from './account';

/** The account of one entry's events, without the hit points before it. */
const account = (events: readonly GameEvent[], context: TextContext) =>
  monstersAccount([{ events }], context)?.lines ?? [];

const ctx = emptyContext();
ctx.members['character-0001'] = { name: 'Wren' };
ctx.members['character-0002'] = { name: 'Tomas' };
ctx.members['character-0003'] = { name: 'Brenna' };
ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 2 };
ctx.groups['group-0002'] = { label: 'Mag Corrie', labelPlural: 'Mag Corrie', count: 1 };
ctx.monsters['monster-0001'] = { label: 'goblin', tableName: 'Goblin 1', groupId: 'group-0001' };
ctx.monsters['monster-0002'] = { label: 'goblin', tableName: 'Goblin 2', groupId: 'group-0001' };
ctx.monsters['monster-0003'] = { label: 'Mag Corrie', tableName: 'Mag Corrie', groupId: 'group-0002' };
ctx.monsters['npc-0001'] = { label: 'adventurer', name: 'Aldric' };

function attack(hit: boolean, defender = 'character-0001', attacker = 'monster-0001'): GameEvent {
  return {
    event_type: 'attack_rolled',
    code: hit ? 'combat.attack.hit' : 'combat.attack.missed',
    attacker_id: attacker,
    defender_id: defender,
  } as GameEvent;
}
const turn = {
  event_type: 'tactical_turn',
  code: 'tactical.turn.started',
  combatant_id: 'monster-0001',
} as GameEvent;
const moved = {
  event_type: 'combatant_moved',
  code: 'tactical.moved',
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
      account([{ event_type: 'tactical_round', code: 'tactical.round.opened' } as GameEvent], ctx),
    ).toEqual([]);
  });

  it('says no one in the party was hurt when the monsters moved and nothing happened to the party', () => {
    expect(account([turn, moved], ctx)).toEqual(['No one in the party was hurt.']);
  });

  it('says that monsters who neither moved nor attacked did nothing', () => {
    expect(account([turn], ctx)).toEqual(['Goblin 1 did nothing.']);
  });

  it('says that a blow which can harm no one had no effect', () => {
    const absorbed = {
      event_type: 'damage_absorbed',
      target_id: 'character-0001',
      attacker_id: 'monster-0001',
    } as GameEvent;
    expect(account([turn, attack(true), absorbed], ctx)[0]).toBe('Goblin 1 attacked and had no effect.');
    expect(account([turn, attack(true), absorbed, attack(true), absorbed], ctx)[0]).toBe(
      'Goblin 1 attacked twice and had no effect.',
    );
  });

  it('names the one attacker, and counts attacks and hits by the groups that attacked', () => {
    expect(account([turn, attack(true)], ctx)[0]).toBe('Goblin 1 attacked and hit.');
    expect(account([turn, attack(false)], ctx)[0]).toBe('Goblin 1 attacked and missed.');
    expect(account([turn, attack(false), attack(false)], ctx)[0]).toBe(
      'Goblin 1 attacked twice and missed every time.',
    );
    expect(account([turn, attack(true), attack(true)], ctx)[0]).toBe(
      'Goblin 1 attacked twice and hit every time.',
    );
    expect(
      account([turn, attack(true), attack(false), attack(false, 'character-0001', 'monster-0002')], ctx)[0],
    ).toBe('The goblins attacked 3 times and hit once.');
  });

  it('names only the groups whose creatures attacked', () => {
    const corrie = attack(false, 'character-0001', 'monster-0003');
    expect(account([turn, corrie, corrie], ctx)[0]).toBe('Mag Corrie attacked twice and missed every time.');
    expect(account([turn, attack(true), corrie], ctx)[0]).toBe(
      'The goblins and Mag Corrie attacked twice and hit once.',
    );
  });

  describe('the heading', () => {
    const title = (events: readonly GameEvent[], context = ctx) =>
      monstersAccount([{ events }], context)?.title;
    const second = attack(false, 'character-0001', 'monster-0002');

    it('names whoever acted, as the report names them', () => {
      expect(title([turn, attack(true)])).toBe('What Goblin 1 did');
      expect(title([turn, attack(true), second])).toBe('What the goblins did');
      expect(title([turn, moved, attack(false, 'character-0001', 'monster-0003')])).toBe(
        'What the goblins and Mag Corrie did',
      );
    });

    it('counts a creature that fell after it acted', () => {
      const after = structuredClone(ctx);
      after.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 1 };
      const events = [turn, attack(false), second];
      expect(title(events, after)).toBe('What the goblins did');
      expect(account(events, after)[0]).toBe('The goblins attacked twice and missed every time.');
    });
  });

  it('counts a blow on a helpless member as a hit', () => {
    const blow = { ...attack(true), code: 'combat.attack.auto_hit' } as GameEvent;
    expect(account([turn, blow], ctx)[0]).toBe('Goblin 1 attacked and hit.');
    expect(account([turn, blow, attack(false)], ctx)[0]).toBe('Goblin 1 attacked twice and hit once.');
  });

  it('counts an NPC adventurer on the monsters side as a monster', () => {
    const npcTurn = { ...turn, combatant_id: 'npc-0001' } as GameEvent;
    const npcAttack = { ...attack(true), attacker_id: 'npc-0001' } as GameEvent;
    expect(account([npcTurn, npcAttack, damage('character-0001', 2)], ctx)).toEqual([
      'Aldric attacked and hit.',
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
    const lines = account(events, ctx);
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
      {
        event_type: 'monster_fled',
        group_id: 'group-0001',
        label: 'goblin',
        label_plural: 'goblins',
        count: 2,
      } as GameEvent,
      {
        event_type: 'monster_escaped',
        group_id: 'group-0002',
        label: 'goblin',
        label_plural: 'goblins',
        count: 1,
      } as GameEvent,
    ];
    expect(account(events, ctx)).toEqual([
      "Wren's spell was disrupted.",
      'Wren falls asleep.',
      "The goblins' morale broke.",
      'The goblin got away.',
    ]);
  });

  it('names a group that left by a proper name or a "the" label without another "the"', () => {
    const events = [
      turn,
      {
        event_type: 'monster_fled',
        group_id: 'group-0001',
        label: 'Mag Corrie',
        label_plural: 'Mag Corrie',
        count: 1,
      } as GameEvent,
      { event_type: 'monster_escaped', label: 'The warden', label_plural: 'wardens', count: 1 } as GameEvent,
    ];
    expect(account(events, ctx)).toEqual(["Mag Corrie's morale broke.", 'The warden got away.']);
  });

  describe('a group that means to flee', () => {
    const fled = (fields: Record<string, unknown>) =>
      ({
        event_type: 'monster_fled',
        code: 'battle.side.fled',
        group_id: 'group-0001',
        label: 'goblin',
        label_plural: 'goblins',
        ...fields,
      }) as unknown as GameEvent;
    const started = {
      ...turn,
      code: 'tactical.turn.started',
      combatant_id: 'monster-0002',
      group_id: 'group-0001',
    } as GameEvent;

    it('names the monster when it is the last of its group, and the group otherwise', () => {
      expect(account([started, fled({ count: 1 })], ctx)).toEqual(["Goblin 2's morale broke."]);
      expect(account([started, fled({ count: 3 })], ctx)).toEqual(["The goblins' morale broke."]);
      expect(account([started, fled({ count: 1, group_id: 'group-0002' })], ctx)).toEqual([
        "The goblin's morale broke.",
      ]);
    });

    it('says nothing of morale for monsters who are turned or afraid', () => {
      const split = { group_id: 'group-0002', source_group_id: 'group-0001' };
      expect(account([started, fled({ ...split, count: 1 })], ctx)).toEqual([
        'One of the goblins had to flee.',
      ]);
      expect(account([started, fled({ ...split, count: 2 })], ctx)).toEqual([
        '2 of the goblins had to flee.',
      ]);
    });

    it('says only that a group got away when it never fights', () => {
      const escaped = { ...fled({ count: 2 }), event_type: 'monster_escaped' } as unknown as GameEvent;
      expect(account([started, fled({ count: 2 }), escaped], ctx)).toEqual(['The goblins got away.']);
    });
  });

  it('counts one hit point as one hit point', () => {
    expect(account([turn, attack(true), damage('character-0001', 1)], ctx)[1]).toBe('Wren lost 1 hit point.');
  });

  describe("with the players' reports of hit points", () => {
    const report = (target: string, current: number, max = 8) =>
      ({
        event_type: 'hit_points_reported',
        code: 'combat.state.hit_points',
        target_id: target,
        current_hp: current,
        max_hp: max,
      }) as GameEvent;
    const death = (target: string) => ({ event_type: 'death', target_id: target }) as GameEvent;
    const had = (current: number, max = 8) => ({ 'character-0001': { current_hp: current, max_hp: max } });

    it('counts what a member had left, not the damage past 0 (#227)', () => {
      // Wren has 6. A bite for 2 leaves 4, and a bite for 6 takes the last 4.
      const events = [
        turn,
        attack(true),
        damage('character-0001', 2),
        report('character-0001', 4),
        attack(true),
        damage('character-0001', 6),
        report('character-0001', 0),
        death('character-0001'),
        report('character-0001', 0),
      ];
      const lines = monstersAccount([{ events, hitPointsBefore: had(6) }], ctx)?.lines ?? [];
      expect(lines[1]).toBe('Wren lost 6 hit points and died.');
      // Without the hit points before the entry, the first loss is the damage and the next one comes from the reports.
      expect(account(events, ctx)[1]).toBe('Wren lost 6 hit points and died.');
    });

    it('counts a first blow past 0 from the hit points before the entry', () => {
      const events = [turn, attack(true), damage('character-0001', 9), report('character-0001', 0)];
      expect(monstersAccount([{ events, hitPointsBefore: had(3) }], ctx)?.lines[1]).toBe(
        'Wren lost 3 hit points.',
      );
    });

    it('starts each entry from its own hit points, so healing between entries counts', () => {
      const first = [turn, attack(true), damage('character-0001', 3), report('character-0001', 5)];
      const second = [turn, attack(true), damage('character-0001', 10), report('character-0001', 0)];
      const lines = monstersAccount(
        [
          { events: first, hitPointsBefore: had(8) },
          { events: second, hitPointsBefore: had(8) },
        ],
        ctx,
      );
      expect(lines?.lines).toEqual([
        'Goblin 1 attacked twice and hit every time.',
        'Wren lost 11 hit points.',
      ]);
    });

    it("leaves out a level drain without damage and a party member's blow", () => {
      const drain = [turn, attack(true), report('character-0001', 1, 1)];
      expect(monstersAccount([{ events: drain, hitPointsBefore: had(7, 7) }], ctx)?.lines).toEqual([
        'Goblin 1 attacked and hit.',
      ]);
      const ally = {
        event_type: 'damage_dealt',
        target_id: 'character-0001',
        attacker_id: 'character-0002',
        amount: 2,
      } as GameEvent;
      const events = [
        turn,
        ally,
        report('character-0001', 6),
        damage('character-0001', 1),
        report('character-0001', 5),
      ];
      expect(monstersAccount([{ events, hitPointsBefore: had(8) }], ctx)?.lines).toEqual([
        'Wren lost 1 hit point.',
      ]);
    });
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
      expect(account([started(true, false), turn, attack(true), damage('character-0001', 3)], ctx)).toEqual([
        surprise,
        'Goblin 1 attacked and hit.',
        'Wren lost 3 hit points.',
      ]);
    });

    it('still says the monsters harmed nobody when they only moved', () => {
      expect(account([started(true, false), turn, moved], ctx)).toEqual([
        surprise,
        'No one in the party was hurt.',
      ]);
    });

    it('says nothing of surprise when both sides were surprised or the party was not', () => {
      expect(account([started(true, true), turn, attack(false)], ctx)).toEqual([
        'Goblin 1 attacked and missed.',
      ]);
      expect(account([started(false, false), turn, attack(false)], ctx)).toEqual([
        'Goblin 1 attacked and missed.',
      ]);
    });
  });
});

describe('what a confused member did to a fellow member', () => {
  const blow = (target: string) =>
    ({
      event_type: 'damage_dealt',
      target_id: target,
      attacker_id: 'character-0001',
      amount: 4,
    }) as GameEvent;
  const death = (target: string) => ({ event_type: 'death', target_id: target }) as GameEvent;

  it("isn't in the account of the monsters, death and disrupted spell included", () => {
    const disrupted = {
      event_type: 'spell_disrupted',
      caster_id: 'character-0003',
      spell_id: 'sleep',
    } as GameEvent;
    expect(
      account(
        [
          blow('character-0002'),
          death('character-0002'),
          blow('character-0003'),
          disrupted,
          turn,
          attack(false, 'character-0003'),
        ],
        ctx,
      ),
    ).toEqual(['Goblin 1 attacked and missed.']);
  });

  it("doesn't let the account say that no one was hurt", () => {
    expect(account([blow('character-0002'), turn], ctx)).toEqual([]);
  });

  it('leaves a death to the monsters when their blow came last', () => {
    expect(
      account(
        [
          blow('character-0002'),
          turn,
          attack(true, 'character-0002'),
          damage('character-0002', 2),
          death('character-0002'),
        ],
        ctx,
      ),
    ).toEqual(['Goblin 1 attacked and hit.', 'Tomas lost 2 hit points and died.']);
  });
});
