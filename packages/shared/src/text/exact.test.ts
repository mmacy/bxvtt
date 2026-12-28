import { describe, expect, it } from 'vitest';
import { memberTest, redactForPlayers, type GameEvent } from '../protocol';
import {
  commandFieldOptionLabel,
  commandFieldText,
  commandInfo,
  contextFromPlayerView,
  describeEvent,
  describeEvents,
  describeRejection,
  describeRejections,
  emptyContext,
  extendContextWithCatalog,
  extendContextWithEvents,
  extendContextWithReferee,
  humanizeMessage,
  itemName,
  type TextContext,
} from './index';

const party = {
  party: [
    { id: 'character-0001', name: 'Brenna', class_id: 'fighter', level: 1 },
    { id: 'character-0002', name: 'Tomas', class_id: 'cleric', level: 1 },
    {
      id: 'character-0003',
      name: 'Wren',
      class_id: 'thief',
      level: 1,
      inventory: {
        items: [
          {
            instance_type: 'magic_item',
            instance_id: 'magic-item-0001',
            display: 'a potion',
            quantity: 1,
            identified: false,
          },
        ],
        valuables: [
          {
            instance_type: 'valuable',
            instance_id: 'valuable-0001',
            kind: 'gem',
            name: 'Ruby',
            value_gp: 100,
          },
        ],
      },
    },
    { id: 'character-0004', name: 'Ilsa', class_id: 'magic_user', level: 1 },
  ],
  encounter: { groups: [{ id: 'group-0001', label: 'goblin', label_plural: 'goblins', count: 3 }] },
  town_name: 'Startingdale',
  item_names: { 'valuable-0001': 'gem' },
  item_names_plural: { 'valuable-0001': 'gems' },
  valuable_names: { 'valuable-0001': 'Ruby' },
};

const ctx: TextContext = contextFromPlayerView(party);
const refCtx = extendContextWithReferee(ctx, {
  monsters: [
    {
      id: 'monster-0001',
      template: { id: 'goblin', name: 'Goblin', display_name: 'goblin', display_name_plural: 'goblins' },
    },
  ],
  npcs: [{ id: 'npc-0001', name: 'Aldric', class_id: 'fighter', level: 2 }],
  adventure: {
    town: { name: 'Startingdale' },
    dungeons: [
      {
        id: 'barrow',
        name: 'The Barrow',
        levels: [{ number: 1, areas: [{ id: 'guard_room', name: 'Guard room' }] }],
      },
    ],
    items: [{ id: 'jade-idol', name: 'Jade idol' }],
  },
});

const rej = (
  code: string,
  params: Record<string, string | number | Array<string | number>> = {},
  context = ctx,
) => describeRejection({ code, params }, context);

describe('rejections', () => {
  it('names the member and says what to do', () => {
    expect(rej('battle.declaration.not_in_front_rank', { character: 'character-0003' })).toBe(
      "Wren isn't in the front rank.",
    );
  });

  it.each([
    ['exploration.move.blocked', { direction: 'north' }, 'No way north.'],
    ['exploration.door.no_door', { direction: 'east' }, "There's no door to the east."],
    ['exploration.door.stuck', {}, 'The door is stuck.'],
    ['exploration.action.requires_light', { character: 'character-0003' }, "It's too dark for Wren."],
    ['items.equip.armour_forbidden', { class: 'magic_user' }, "Magic-users can't wear armour."],
    [
      'items.equip.weapon_not_allowed',
      { class: 'magic_user', item: 'sword' },
      "Magic-users can't wield a sword.",
    ],
    [
      'items.equip.armour_not_allowed',
      { class: 'thief', item: 'chainmail' },
      "Thieves can't wear a suit of chainmail.",
    ],
    [
      'items.equip.two_handed_with_shield',
      { item: 'two_handed_sword' },
      "A two-handed sword is a two-handed weapon, so you can't wield it with a shield.",
    ],
    ['items.purchase.insufficient_funds', { cost_gp: 1500 }, "You don't have 1,500 gp."],
    ['exploration.item.not_carried', { item: 'gp' }, "That character doesn't have enough gold pieces."],
    ['exploration.item.not_carried', { item: 'magic-item-0001' }, "That character doesn't have a potion."],
    [
      'magic.cast.not_memorized',
      { spell: 'sleep', reversed: 0 },
      "That caster doesn't have Sleep memorized.",
    ],
    [
      'magic.cast.not_memorized',
      { spell: 'cure_light_wounds', reversed: 1 },
      "That caster doesn't have Cure Light Wounds memorized in its reversed form.",
    ],
    [
      'magic.cast.not_memorized',
      { character: 'character-0002', spell: 'sleep', reversed: 0 },
      "Tomas doesn't have Sleep memorized.",
    ],
    ['magic.book.not_arcane', { class: 'fighter' }, "Fighters don't keep spell books."],
    [
      'magic.memorize.divine_reverses_at_cast',
      { spell: 'cure_light_wounds' },
      "Cure Light Wounds is reversed only when it's cast.",
    ],
    [
      'magic.cast.unknown_target',
      { character: 'character-0002', target: 'monster-0099' },
      "Tomas's target has fallen or isn't here.",
    ],
    ['magic.cast.unknown_target', { target: 'monster-0099' }, "That target has fallen or isn't here."],
    [
      'items.use.unknown_target',
      { character: 'character-0002', target: 'monster-0099' },
      "Tomas's target isn't here.",
    ],
    ['items.use.unknown_target', { target: 'monster-0099' }, "That target isn't here."],
    [
      'exploration.feature.emptied',
      { feature: 'feature:cache_7' },
      'The party has already taken that treasure.',
    ],
    ['exploration.feature.unknown', { feature: 'feature:cache_7' }, "The party can't do that here."],
    [
      'magic.cast.out_of_range',
      { spell: 'magic_missile', distance_feet: 180, range_feet: 150 },
      'The target is 180 feet away, but Magic Missile reaches only 150 feet.',
    ],
    [
      'combat.attack.out_of_reach',
      { distance_feet: 20 },
      'The target is 20 feet away, too far to attack in melee.',
    ],
    [
      'combat.attack.attacker_incapacitated',
      { attacker: 'character-0001', condition: 'paralysed' },
      "Brenna can't attack while paralysed.",
    ],
    [
      'battle.declaration.roster_mismatch',
      { expected: ['character-0001', 'character-0002', 'character-0003'], declared: ['character-0001'] },
      'Declare an action for Brenna, Tomas, and Wren this round. You declared for Brenna.',
    ],
    [
      'creation.class.requirements_not_met',
      { class: 'elf', ability: 'int', minimum: 9, score: 5 },
      'Elves require Intelligence 9 or higher, but this character has 5.',
    ],
    [
      'creation.adjustment.below_floor',
      { ability: 'wis', score: 11, amount: 8 },
      'Lowering Wisdom by 8 takes it below the lowest score a trade allows.',
    ],
    [
      'session.command.wrong_mode',
      { command: 'move_party', mode: 'town' },
      "You can't move the party while in town.",
    ],
    [
      'session.command.wrong_mode',
      { command: 'enter_dungeon', mode: 'battle' },
      "You can't enter a dungeon during a battle.",
    ],
    [
      'session.command.quest_state',
      { quest: 'the-idol', objective: 'recover-idol', state: 'complete' },
      'That objective is already complete.',
    ],
    ['session.command.quest_state', { quest: 'the-idol', state: 'failed' }, 'That quest has already failed.'],
    [
      'exploration.door.gate_refused',
      { direction: 'east', refusal: 'The door will not move.' },
      'The door will not move.',
    ],
    ['exploration.door.gate_refused', { direction: 'east' }, "The door to the east won't open."],
    ['items.scroll.no_such_spell', { spell: 'sleep' }, "That scroll doesn't contain Sleep."],
    [
      'items.scroll.unknown_spell',
      { item: 'magic-item-0001', character: 'character-0003' },
      "No one can cast the spell on a potion, so Wren can't read it.",
    ],
    [
      'items.scroll.unknown_spell',
      { item: 'magic-item-0001' },
      "No one can cast the spell on a potion, so it can't be read.",
    ],
    [
      'town.exchange.inexact',
      { character: 'character-0001', into: 'pp', remainder_cp: 300, coin: 'gp', exact_amount: 10 },
      "Brenna can't exchange that into platinum pieces exactly. Brenna can exchange 10 gold pieces.",
    ],
    [
      'town.exchange.inexact',
      { character: 'character-0001', into: 'pp', remainder_cp: 300, coin: 'gp', exact_amount: 0 },
      "Brenna can't exchange those gold pieces into platinum pieces exactly.",
    ],
    [
      'town.exchange.inexact',
      { character: 'character-0001', into: 'gp', remainder_cp: 5 },
      "Those coins don't exchange into gold pieces exactly. 5 cp would be left over.",
    ],
    [
      'town.healing.no_effect',
      { item: 'cure_disease', character: 'character-0001' },
      "Brenna doesn't need cure disease right now.",
    ],
  ] as const)('%s', (code, params, expected) => {
    expect(rej(code, params as Record<string, string | number>)).toBe(expected);
  });

  it('names an unknown member as a party member, never as an ID', () => {
    expect(rej('battle.declaration.not_in_front_rank', { character: 'character-0099' }, emptyContext())).toBe(
      "A party member isn't in the front rank.",
    );
  });

  it('drops repeated sentences when it describes a list', () => {
    expect(
      describeRejections(
        [
          { code: 'combat.attack.out_of_reach', params: { distance_feet: 20 } },
          { code: 'combat.attack.out_of_reach', params: { distance_feet: 20 } },
        ],
        ctx,
      ),
    ).toEqual(['The target is 20 feet away, too far to attack in melee.']);
  });

  it("words the temple's refusal by its reason, and falls back without a reason it knows", () => {
    const noEffect = (reason?: string) =>
      rej('town.healing.no_effect', {
        character: 'character-0003',
        item: 'cure_light_wounds',
        ...(reason === undefined ? {} : { reason }),
      });
    expect(noEffect('dead')).toBe('Wren is dead.');
    expect(noEffect('not_paralysed')).toBe("Wren isn't paralysed.");
    expect(noEffect('full_hit_points')).toBe('Wren already has all their hit points.');
    expect(noEffect('a_new_reason')).toBe("Wren doesn't need cure light wounds right now.");
    expect(noEffect()).toBe("Wren doesn't need cure light wounds right now.");
  });

  it('names who holds the party in a web when it refuses to flee', () => {
    expect(rej('encounter.evade.cannot_move', { character: 'character-0003' })).toBe('Wren is held.');
    // osrlib 2.13.0 sends the reason with the member who is held.
    expect(rej('encounter.evade.cannot_move', { character: 'character-0003', reason: 'entangled' })).toBe(
      'Wren is held.',
    );
    expect(rej('encounter.evade.cannot_move', { reason: 'overloaded' })).toBe(
      'A party member is carrying too much to run.',
    );
    expect(rej('encounter.evade.cannot_move', { character: 'character-0003', reason: 'overloaded' })).toBe(
      'Wren is carrying too much to run.',
    );
    expect(rej('encounter.evade.nothing_to_drop', { drop: 'treasure' })).toBe(
      'No living party member has any coins.',
    );
    expect(rej('encounter.evade.nothing_to_drop', { drop: 'food' })).toBe(
      'No living party member carries food.',
    );
  });
});

describe('events', () => {
  const hit = {
    event_type: 'attack_rolled',
    code: 'combat.attack.hit',
    visibility: 'player',
    attacker_id: 'character-0001',
    defender_id: 'monster-0001',
    attack_name: 'Sword',
    roll: 16,
    modifier: 1,
    total: 17,
    required: 13,
    defender_ac: 6,
    natural: null,
    back_stab: false,
  };
  const damage = {
    event_type: 'damage_dealt',
    code: 'combat.damage.dealt',
    visibility: 'player',
    target_id: 'monster-0001',
    attacker_id: 'character-0001',
    amount: 5,
    rolls: [5],
    keys: [],
    non_regenerable: false,
  };

  it('describes a hit and its damage as one line with the dice in the detail', () => {
    const [line, ...rest] = describeEvents([hit, damage], refCtx);
    expect(rest).toEqual([]);
    expect(line).toMatchObject({
      text: 'Brenna hits a goblin with a sword for 5 damage.',
      detail: 'Rolled 16 +1 = 17, needed 13 against armour class 6. Damage dice: 5.',
      category: 'damage',
      tone: 'good',
      icon: 'sword',
      actorIds: ['character-0001', 'monster-0001'],
      amount: 5,
      visibility: 'player',
    });
  });

  it('describes a hit alone, a miss, and a monster that hits a party member', () => {
    expect(describeEvent(hit, refCtx).text).toBe('Brenna hits a goblin with a sword.');
    expect(describeEvent({ ...hit, code: 'combat.attack.missed', roll: 4, total: 5 }, refCtx).text).toBe(
      'Brenna misses a goblin with a sword.',
    );
    const monsterHit = {
      ...hit,
      attacker_id: 'monster-0001',
      defender_id: 'character-0002',
      attack_name: 'claw',
    };
    const line = describeEvent(monsterHit, refCtx);
    expect(line.text).toBe('A goblin hits Tomas with its claw.');
    expect(line.tone).toBe('bad');
  });

  it('describes a monster the player cannot resolve by the one kind in the fight', () => {
    expect(
      describeEvent(
        { ...hit, attacker_id: 'monster-0009', defender_id: 'character-0002', attack_name: 'weapon' },
        ctx,
      ).text,
    ).toBe('A goblin hits Tomas.');
    const mixed = contextFromPlayerView({
      ...party,
      encounter: {
        groups: [
          ...party.encounter.groups,
          { id: 'group-0002', label: 'skeleton', label_plural: 'skeletons', count: 2 },
        ],
      },
    });
    expect(
      describeEvent(
        { ...hit, attacker_id: 'monster-0009', defender_id: 'character-0002', attack_name: 'weapon' },
        mixed,
      ).text,
    ).toBe('A monster hits Tomas.');
  });

  it('learns which monster an ID was from a defeat in the same outcome', () => {
    const defeated = {
      event_type: 'monster_defeated',
      code: 'battle.monster.defeated',
      visibility: 'player',
      monster_id: 'monster-0007',
      template_id: 'skeleton',
      outcome: 'slain',
      xp: 10,
    };
    const lines = describeEvents([{ ...hit, defender_id: 'monster-0007' }, defeated], emptyContext());
    expect(lines.map((line) => line.text)).toEqual([
      'A party member hits a skeleton with a sword.',
      'The party defeats a skeleton, worth 10 experience points.',
    ]);
    expect(extendContextWithEvents(emptyContext(), [defeated]).monsters['monster-0007']?.label).toBe(
      'skeleton',
    );
  });

  it.each([
    [
      { event_type: 'death', code: 'combat.death.died', visibility: 'player', target_id: 'character-0003' },
      'Wren dies.',
      'danger',
      'death',
    ],
    [
      { event_type: 'death', code: 'combat.death.died', visibility: 'player', target_id: 'monster-0001' },
      'A goblin dies.',
      'good',
      'death',
    ],
    [
      {
        event_type: 'condition_gained',
        code: 'effects.condition.gained',
        visibility: 'player',
        target_id: 'character-0001',
        condition: 'asleep',
        effect_id: null,
      },
      'Brenna falls asleep.',
      'bad',
      'battle',
    ],
    [
      {
        event_type: 'saving_throw_rolled',
        code: 'combat.save.failed',
        visibility: 'player',
        target_id: 'character-0001',
        category: 'paralysis',
        roll: 4,
        modifier: 0,
        required: 14,
      },
      'Brenna fails a saving throw versus paralysis or turn to stone.',
      'bad',
      'battle',
    ],
    [
      {
        event_type: 'healing_applied',
        code: 'combat.healing.applied',
        visibility: 'player',
        target_id: 'character-0002',
        amount: 4,
        source: 'magical',
      },
      'Tomas regains 4 hit points.',
      'good',
      'healing',
    ],
    [
      {
        event_type: 'party_moved',
        code: 'exploration.party.moved',
        visibility: 'player',
        x: 2,
        y: 0,
        facing: 'east',
        narrative: null,
      },
      'The party moves east.',
      'neutral',
      'movement',
    ],
    [
      {
        event_type: 'door',
        code: 'exploration.door.forced',
        visibility: 'player',
        x: 2,
        y: 0,
        direction: 'east',
        character_id: 'character-0001',
        narrative: null,
      },
      'Brenna forces the door to the east open.',
      'good',
      'door',
    ],
    [
      {
        event_type: 'light',
        code: 'exploration.light.expired',
        visibility: 'player',
        character_id: 'character-0001',
        source: 'torch',
      },
      'The torch that Brenna carries burns out.',
      'bad',
      'light',
    ],
    [
      {
        event_type: 'encounter_started',
        code: 'encounter.started',
        visibility: 'player',
        monster_name: 'goblin',
        monster_name_plural: 'goblins',
        count: 2,
        distance_feet: 20,
        party_surprised: true,
        monsters_surprised: false,
      },
      'The party meets 2 goblins, 20 feet away. The party is surprised.',
      'danger',
      'encounter',
    ],
    [
      {
        event_type: 'stance_changed',
        code: 'encounter.stance.changed',
        visibility: 'player',
        stance: 'hostile',
      },
      'The goblins are hostile.',
      'danger',
      'encounter',
    ],
    [
      { event_type: 'monster_fled', code: 'battle.side.fled', visibility: 'player', group_id: 'group-0001' },
      "The goblins' morale breaks.",
      'good',
      'battle',
    ],
    [
      {
        event_type: 'member_moved',
        code: 'battle.member.moved',
        visibility: 'player',
        character_id: 'character-0001',
        move: 'fighting_withdrawal',
        advance_feet: -10,
        group_id: 'group-0001',
        distance_feet: 15,
      },
      'Brenna falls back to 15 feet from the goblins.',
      'neutral',
      'battle',
    ],
    [
      { event_type: 'battle_ended', code: 'battle.ended.victory', visibility: 'player' },
      'The party wins the battle.',
      'good',
      'battle',
    ],
    [
      {
        event_type: 'spell_cast',
        code: 'magic.cast.cast',
        visibility: 'player',
        caster_id: 'character-0004',
        spell_id: 'sleep',
        mode: 'hd_budget',
        reversed: false,
        target_ids: ['monster-0001', 'monster-0002', 'monster-0003'],
        manual: false,
      },
      'Ilsa casts Sleep at 3 goblins.',
      'info',
      'magic',
    ],
    [
      {
        event_type: 'spell_cast',
        code: 'magic.cast.cast',
        visibility: 'player',
        caster_id: 'town-cleric',
        spell_id: 'cure_light_wounds',
        mode: 'heal',
        reversed: false,
        target_ids: ['character-0001'],
        manual: false,
      },
      'The temple cleric casts cure light wounds on Brenna.',
      'info',
      'magic',
    ],
    [
      {
        event_type: 'undead_turned',
        code: 'magic.turning.failed',
        visibility: 'player',
        caster_id: 'character-0002',
        roll: 5,
        hd_pool: null,
        types: [],
        affected_ids: [],
      },
      'Tomas presents the holy symbol, but the turning fails.',
      'bad',
      'magic',
    ],
    [
      {
        event_type: 'item_acquired',
        code: 'exploration.item.acquired',
        visibility: 'player',
        character_id: 'character-0003',
        item_ids: ['torch', 'torch', 'rope', 'jade-idol', 'magic-item-0001'],
        coins_gp_value: 30,
        origin: 'treasure',
      },
      'Wren takes 2 torches, a 50’ coil of rope, a jade idol, a potion, and coins worth 30 gp.',
      'good',
      'treasure',
    ],
    [
      {
        event_type: 'item_consumed',
        code: 'exploration.item.consumed',
        visibility: 'player',
        character_id: 'character-0001',
        item_id: 'iron_spikes',
      },
      'Brenna uses up an iron spike.',
      'neutral',
      'item',
    ],
    [
      {
        event_type: 'xp_awarded',
        code: 'session.xp.awarded',
        visibility: 'player',
        character_id: 'character-0001',
        award: 2200,
        modified_award: 2310,
        level_after: 2,
      },
      'Brenna gains 2,310 XP.',
      'good',
      'xp',
    ],
    [
      {
        event_type: 'leveled_up',
        code: 'session.level.gained',
        visibility: 'player',
        character_id: 'character-0001',
        level_before: 1,
        level_after: 2,
        hp_gained: 4,
        hp_roll: 3,
        con_applied: true,
        title: 'Warrior',
      },
      "Brenna reaches level 2 and gains 4 hit points. Brenna's title is now Warrior.",
      'good',
      'xp',
    ],
    [
      {
        event_type: 'level_drained',
        code: 'combat.drain.drained',
        visibility: 'player',
        target_id: 'character-0001',
        levels_lost: 1,
        new_level: 2,
        hp_lost: 4,
        xp_after: 1000,
        spawn_consequence: null,
      },
      'Brenna loses a level and is now level 2.',
      'danger',
      'damage',
    ],
    [
      {
        event_type: 'time_advanced',
        code: 'session.time.advanced',
        visibility: 'referee',
        n: 3,
        unit: 'turn',
        rounds_total: 3780,
      },
      'The referee moves the clock forward 3 turns, or 30 minutes.',
      'info',
      'time',
    ],
    [
      {
        event_type: 'journal_entry_added',
        code: 'session.journal.entry_added',
        visibility: 'player',
        text: 'The party found a rusted key.',
        rounds: 12240,
      },
      'Journal entry: The party found a rusted key.',
      'info',
      'journal',
    ],
    [
      {
        event_type: 'quest_completed',
        code: 'session.quest.completed',
        visibility: 'player',
        quest_id: 'the-idol',
        name: 'The Jade Idol',
        narrative: 'The idol is home.',
      },
      'Quest complete: The Jade Idol. The idol is home.',
      'good',
      'quest',
    ],
    [
      {
        event_type: 'quest_failed',
        code: 'session.quest.failed',
        visibility: 'player',
        quest_id: 'the-idol',
        name: 'The Jade Idol',
        narrative: 'The idol is dust.',
        speaker: 'the abbot',
      },
      'Quest failed: The Jade Idol. From the abbot: The idol is dust.',
      'danger',
      'quest',
    ],
    [
      {
        event_type: 'healing_purchased',
        code: 'town.healing.purchased',
        visibility: 'player',
        character_id: 'character-0002',
        service: 'cure_light_wounds',
        cost_gp: 25,
        payers: ['character-0002', 'character-0001'],
        payments_gp: [19, 6],
      },
      'Tomas buys cure light wounds at the temple for 25 gp. Tomas pays 19 gp and Brenna pays 6 gp.',
      'info',
      'town',
    ],
    [
      {
        event_type: 'game_over',
        code: 'session.game_over',
        visibility: 'player',
        cause: 'party_fallen',
      },
      'The party has fallen.',
      'danger',
      'system',
    ],
  ] as const)('describes %#', (event, text, tone, category) => {
    const line = describeEvent(event as never, refCtx);
    expect(line.text).toBe(text);
    expect(line.tone).toBe(tone);
    expect(line.category).toBe(category);
  });

  it('describes a referee-only event for a referee', () => {
    const line = describeEvent(
      {
        event_type: 'wandering_check',
        code: 'exploration.wandering.checked',
        visibility: 'referee',
        chance: 2,
        roll: 5,
        encounter: false,
      },
      refCtx,
    );
    expect(line).toMatchObject({
      text: 'No wandering monsters come.',
      detail: 'Rolled 5 on d6 against 2 in 6.',
      category: 'encounter',
      visibility: 'referee',
    });
  });

  it('describes the hidden roll of a failed lock pick, which the players never see', () => {
    const line = describeEvent(
      {
        event_type: 'detection_rolled',
        code: 'exploration.detection.rolled',
        visibility: 'referee',
        character_id: 'character-0003',
        kind: 'open_locks',
        chance: 55,
        roll: 56,
        passed: false,
      },
      refCtx,
    );
    expect(line.text).toBe('Wren tries to pick the lock and fails.');
    expect(line.detail).toBe('Rolled 56 on d100 against 55%.');
  });

  it('describes place names that the referee view supplies, and degrades without them', () => {
    const event = {
      event_type: 'location_entered',
      code: 'exploration.location.entered',
      visibility: 'player',
      location_kind: 'area',
      location_id: 'guard_room',
      level_number: 1,
      dungeon_id: 'barrow',
      narrative: null,
      via: null,
      transition_ref: null,
    };
    expect(describeEvent(event, refCtx).text).toBe('The party enters the guard room.');
    expect(describeEvent(event, refCtx).detail).toBe('Level 1 of the Barrow.');
    expect(describeEvent(event, ctx).text).toBe('The party enters the guard room.');
    const stairs = {
      ...event,
      location_kind: 'level',
      location_id: 'barrow',
      via: 'stairs_down',
      level_number: 2,
    };
    expect(describeEvent(stairs, refCtx).text).toBe('The party descends to level 2 of the Barrow.');
    const town = {
      ...event,
      location_kind: 'town',
      location_id: 'town',
      level_number: null,
      dungeon_id: null,
    };
    expect(describeEvent(town, ctx).text).toBe('The party arrives in Startingdale.');
  });

  it('collapses a run of empty wandering checks into one line', () => {
    const check = {
      event_type: 'wandering_check',
      code: 'exploration.wandering.checked',
      visibility: 'referee',
      chance: 1,
      roll: 4,
      encounter: false,
    };
    const lines = describeEvents([check, check, check, check], ctx);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.text).toBe('No wandering monsters come in 4 checks.');
  });

  it('drops the dead condition that a death event repeats', () => {
    const lines = describeEvents(
      [
        {
          event_type: 'condition_gained',
          code: 'effects.condition.gained',
          visibility: 'player',
          target_id: 'character-0001',
          condition: 'dead',
          effect_id: null,
        },
        {
          event_type: 'hit_points_reported',
          code: 'combat.state.hit_points',
          visibility: 'referee',
          target_id: 'character-0001',
          current_hp: 0,
          max_hp: 4,
        },
        { event_type: 'death', code: 'combat.death.died', visibility: 'player', target_id: 'character-0001' },
      ],
      ctx,
    );
    expect(lines.map((line) => line.text)).toEqual(['Brenna has 0 of 4 hit points.', 'Brenna dies.']);
  });

  it('names the potion before and after it is identified', () => {
    const used = {
      event_type: 'item_used',
      code: 'items.potion.drunk',
      visibility: 'player',
      character_id: 'character-0003',
      instance_id: 'magic-item-0001',
      manual: [],
      target_id: null,
    };
    const identified = {
      event_type: 'item_identified',
      code: 'items.item.identified',
      visibility: 'player',
      instance_id: 'magic-item-0001',
      template_id: 'potion_of_healing',
    };
    const lines = describeEvents([identified, used], ctx);
    expect(lines.map((line) => line.text)).toEqual([
      'The potion turns out to be a potion of healing.',
      'Wren drinks a potion of healing.',
    ]);
  });
});

describe("a spell's mode in the feed", () => {
  const cast = (spellId: string, mode: string, reversed = false, fields: Record<string, unknown> = {}) =>
    describeEvent(
      {
        ...fields,
        event_type: 'spell_cast',
        code: 'magic.cast.cast',
        visibility: 'player',
        caster_id: 'character-0004',
        spell_id: spellId,
        mode,
        reversed,
        target_ids: [],
        manual: false,
      } as never,
      ctx,
    ).detail;

  it("names the mode by osrlib's label for the form that was cast", () => {
    expect(cast('light_mu', 'blind', true)).toBe('Spell mode: Blind a creature.');
    expect(cast('light_mu', 'cancel', true)).toBe('Spell mode: Cancel light.');
    expect(cast('sleep', 'hd_budget')).toBe('Spell mode: Put creatures of 4 Hit Dice or lower to sleep.');
  });

  it("leaves out a form's only mode, and a bundled spell's mode on an event stored before osrlib 2.12", () => {
    expect(cast('fire_ball', 'damage')).toBeUndefined();
    expect(cast('fire_ball', 'damage', false, { mode_display_name: 'Burst of flame' })).toBeUndefined();
    expect(cast('ember_dart', 'kill_green_slime')).toBeUndefined();
  });

  it("names the mode by the event's label since osrlib 2.12, for a bundled spell too", () => {
    expect(cast('ember_dart', 'kill_green_slime', false, { mode_display_name: 'Kill green slime' })).toBe(
      'Spell mode: Kill green slime.',
    );
    expect(cast('light_mu', 'blind', true, { mode_display_name: 'Blind a creature' })).toBe(
      'Spell mode: Blind a creature.',
    );
  });
});

describe('humanizeMessage', () => {
  it.each([
    ["character-0001 closes to 5' from group-0001.", "Brenna closes to 5' from the goblins."],
    [
      'monster-0001 hits character-0002 with claw: rolled 19+0 = 19, needing 12.',
      'A goblin hits Tomas with claw: rolled 19+0 = 19, needing 12.',
    ],
    ['monster-0007 (skeleton) is slain.', 'A skeleton is slain.'],
    ['character-0001 uses up iron_spikes.', 'Brenna uses up iron spike.'],
    [
      'town-cleric casts cure_light_wounds [heal] at character-0001.',
      'The temple cleric casts Cure Light Wounds [heal] at Brenna.',
    ],
    [
      'character-0001 fumbles with the tinder box \u2014 no flame.',
      'Brenna fumbles with the tinder box, no flame.',
    ],
    ['The party enters dungeon barrow (level 1).', 'The party enters the Barrow, level 1.'],
    ['The party enters area guard_room (level 1).', 'The party enters the guard room.'],
    [
      'A trap springs (hollow:1:pit_room) on character-0003!',
      'A trap springs (the trap in the pit room) on Wren!',
    ],
    [
      'character-0003 acquires magic-item-0001, valuable-0001 and 30 gp in coin.',
      'Wren acquires a potion, a ruby and 30 gp in coin.',
    ],
    ['npc-0001 hits character-0001 with Sword.', 'Aldric hits Brenna with Sword.'],
    // osrlib 2.7 writes a serial comma, names every group of an encounter, and uses no dashes.
    [
      'character-0003 acquires valuable-0001, 18 pp, and 6 cp in coin.',
      'Wren acquires a ruby, 18 pp, and 6 cp in coin.',
    ],
    [
      "Encounter: 2 goblins, 1 Mag Corrie, and 1 ogre at 40'; the party is surprised.",
      "Encounter: 2 goblins, Mag Corrie, and an ogre at 40'; the party is surprised.",
    ],
    [
      'character-0001 gains 3999 XP (base 5000), now level 2. The rest is lost to the one-level limit.',
      'Brenna gains 3999 XP (base 5000), now level 2. The rest is lost to the one-level limit.',
    ],
    [
      'character-0003 back-stabs monster-0001 with Dagger: rolled 15+4 = 19, needing 10.',
      'Wren back-stabs a goblin with Dagger: rolled 15+4 = 19, needing 10.',
    ],
    [
      'Detection roll (listening, character-0003): 1 vs 2-in-6. Success.',
      'Detection roll (listening, Wren): 1 vs 2-in-6. Success.',
    ],
    ['Effect effect-0001 (haste) attached to character-0001.', 'The haste effect attached to Brenna.'],
  ])('%s', (message, expected) => {
    expect(humanizeMessage(message, refCtx)).toBe(expected);
  });

  it('never prints an ID when the context knows nothing', () => {
    const text = humanizeMessage(
      'monster-0003 misses character-0009 with group-0004 and magic-item-0002.',
      emptyContext(),
    );
    expect(text).toBe('A monster misses a party member with the monsters and a magic item.');
  });
});

describe('contexts', () => {
  it('reads members, groups, magic item displays, valuables, and the town from a player view', () => {
    expect(ctx.members['character-0003']).toEqual({ name: 'Wren', classId: 'thief', level: 1 });
    expect(ctx.groups['group-0001']).toEqual({ label: 'goblin', labelPlural: 'goblins', count: 3, size: 3 });
    expect(ctx.items['magic-item-0001']).toBe('potion');
    expect(ctx.items['valuable-0001']).toBe('ruby');
    expect(ctx.townName).toBe('Startingdale');
  });

  it('keeps names from earlier views when a new view adds more', () => {
    const next = contextFromPlayerView(
      { party: [{ id: 'character-0005', name: 'Corwin', class_id: 'fighter' }] },
      ctx,
    );
    expect(Object.keys(next.members)).toHaveLength(5);
    expect(next.groups['group-0001']).toBeDefined();
  });

  it('extends a context with catalog lookups for IDs the built-in catalog lacks', () => {
    const extended = extendContextWithCatalog(ctx, {
      spells: [{ id: 'moon_bolt', name: 'Moon Bolt' }],
      equipment: [{ id: 'moon_blade', name: 'Moon Blade' }],
    });
    expect(
      describeEvent(
        {
          event_type: 'spell_declared',
          code: 'battle.spell.declared',
          visibility: 'player',
          caster_id: 'character-0004',
          spell_id: 'moon_bolt',
          reversed: false,
        },
        extended,
      ).text,
    ).toBe('Ilsa begins casting Moon Bolt.');
    expect(
      describeEvent(
        {
          event_type: 'item_consumed',
          code: 'exploration.item.consumed',
          visibility: 'player',
          character_id: 'character-0001',
          item_id: 'moon_blade',
        },
        extended,
      ).text,
    ).toBe('Brenna parts with a moon blade.');
  });
});

describe('commands', () => {
  it('gives a label, a button, and a description', () => {
    expect(commandInfo('open_door')).toEqual({
      label: 'Open a door',
      button: 'Open',
      phrase: 'open a door',
      description: 'Open an unlocked, unstuck door beside the party.',
      kind: 'play',
    });
    expect(commandInfo('award_xp')).toMatchObject({
      label: 'Award experience',
      button: 'Award XP',
      kind: 'referee',
    });
    expect(commandInfo('resolve_battle_round').button).toBe('Resolve');
  });

  it('gives a label and help text for a field, and labels for its options', () => {
    expect(commandFieldText('force_door', 'character_id')).toEqual({
      label: 'Who forces the door',
      help: 'The member who tries.',
    });
    expect(commandFieldText('rest', 'kind').label).toBe('How long');
    expect(commandFieldText('open_door', 'direction').label).toBe('Door');
    expect(commandFieldOptionLabel('rest', 'kind', 'night')).toBe('A night');
    expect(commandFieldOptionLabel('search', 'kind', 'secret_doors')).toBe('Secret doors');
    expect(commandFieldOptionLabel('evade', 'drop', 'treasure')).toBe('Treasure');
    expect(commandFieldOptionLabel('purchase_healing', 'service', 'raise_dead')).toBe('Raise dead');
  });

  it('reads an unknown command as its own words', () => {
    expect(commandInfo('juggle_torches')).toMatchObject({
      label: 'Juggle torches',
      button: 'Juggle torches',
      phrase: 'juggle torches',
    });
  });
});

describe('trap events', () => {
  it('says a known trap stays quiet without calling it known', () => {
    const safe = describeEvent(
      {
        event_type: 'trap',
        code: 'exploration.trap.safe',
        visibility: 'player',
        character_id: 'character-0001',
        trap_ref: 'priory:1:iron_chest',
      } as never,
      ctx,
    );
    expect(safe?.text).toBe("The trap doesn't go off.");
  });

  it("tells a trap in its author's words, beside the search's line and the trap's area", () => {
    const named = emptyContext();
    named.members['character-0001'] = { name: 'Brenna' };
    named.areas['area:3'] = 'Scriptorium';
    const trap = (code: string, narrative: string) => ({
      event_type: 'trap',
      code: `exploration.trap.${code}`,
      visibility: 'player',
      character_id: 'character-0001',
      area_handle: 'area:3',
      narrative,
    });
    const search = {
      event_type: 'search_completed',
      code: 'exploration.search.found',
      visibility: 'player',
      character_id: 'character-0001',
      kind: 'room_traps',
      finds: [{ kind: 'room_trap', area_handle: 'area:3' }],
    };
    const lines = (...events: Record<string, unknown>[]) =>
      describeEvents(events as never, named).map((line) => line.text);
    expect(lines(trap('found', 'A wire crosses the aisle.'), search)).toEqual([
      'Brenna searches for room traps and finds a trap in the scriptorium.',
      'A wire crosses the aisle.',
    ]);
    const [sprung] = describeEvents([trap('sprung', 'The shelves topple.')] as never, named);
    expect(sprung).toMatchObject({ text: 'The shelves topple.', detail: 'Trap: Scriptorium.' });
  });

  it('gives a hazard a line only when its author wrote one', () => {
    const lines = (narrative: string | null) =>
      describeEvents(
        [
          {
            event_type: 'hazard_applied',
            code: 'party.hazard.applied',
            visibility: 'player',
            character_ids: ['character-0001'],
            narrative,
          },
        ],
        ctx,
      ).map((line) => line.text);
    expect(lines('The idol’s eyes flare.')).toEqual(['The idol’s eyes flare.']);
    expect(lines(null)).toEqual([]);
    expect(lines(' ')).toEqual([]);
  });

  it('names a sprung room trap by its area only when the view names it, and never reads an authored id', () => {
    const named = emptyContext();
    named.members['character-0001'] = { name: 'Brenna' };
    named.areas['hollow:1:pit_room'] = 'The sunken hall';
    const sprung = (fields: Record<string, unknown>) => {
      const line = describeEvent(
        {
          event_type: 'trap',
          code: 'exploration.trap.sprung',
          visibility: 'player',
          character_id: 'character-0001',
          direction: null,
          ...fields,
        } as never,
        named,
      );
      return [line.text, line.detail, line.refereeDetail];
    };
    expect(sprung({ trap_ref: 'hollow:1:pit_room', feature_id: null })).toEqual([
      'A trap springs on Brenna.',
      'Trap: The sunken hall.',
      undefined,
    ]);
    // An area the view doesn't name has no line.
    expect(sprung({ trap_ref: 'hollow:1:lich_crypt', feature_id: null })).toEqual([
      'A trap springs on Brenna.',
      undefined,
      undefined,
    ]);
    // A treasure trap has no name in the context, so it has no line, with or without the reference.
    for (const trap_ref of ['hollow:1:iron_chest', undefined]) {
      expect(sprung({ trap_ref, feature_id: 'feature:3f2a' })).toEqual([
        'A trap springs on Brenna.',
        undefined,
        undefined,
      ]);
    }
    // An event stored before osrlib 2.12 has no feature_id, and reads by its area's name when the view has one.
    expect(sprung({ trap_ref: 'hollow:1:pit_room' })).toEqual([
      'A trap springs on Brenna.',
      'Trap: The sunken hall.',
      undefined,
    ]);
    expect(sprung({ trap_ref: 'hollow:1:iron_chest' })).toEqual([
      'A trap springs on Brenna.',
      undefined,
      undefined,
    ]);
  });

  it('words a room trap a search found without naming an area the party has not entered', () => {
    const named = emptyContext();
    named.members['character-0001'] = { name: 'Brenna' };
    named.areas['relic_vault'] = 'Relic vault';
    const found = (reference: string) =>
      describeEvent(
        {
          event_type: 'search_completed',
          code: 'exploration.search.found',
          visibility: 'player',
          character_id: 'character-0001',
          kind: 'room_traps',
          found: [reference],
        } as never,
        named,
      ).text;
    expect(found('room_trap:lich_crypt:north')).toContain('finds a trap beyond the north side');
    expect(found('room_trap:lich_crypt:north')).not.toMatch(/lich/i);
    expect(found('room_trap:relic_vault:north')).toContain(
      'finds a trap in the relic vault beyond the north side',
    );
    expect(found('room_trap:lich_crypt')).toMatch(/finds a trap\.?$/);
  });

  it('writes one line for a trap a search found, the search’s (D-11)', () => {
    const named = emptyContext();
    named.members['character-0001'] = { name: 'Flarg' };
    named.areas['area:3'] = 'Scriptorium';
    const trap = {
      event_type: 'trap',
      code: 'exploration.trap.found',
      visibility: 'player',
      character_id: 'character-0001',
      area_handle: 'area:3',
    };
    const search = {
      event_type: 'search_completed',
      code: 'exploration.search.found',
      visibility: 'player',
      character_id: 'character-0001',
      kind: 'room_traps',
      finds: [{ kind: 'room_trap', area_handle: 'area:3' }],
    };
    const texts = (events: Record<string, unknown>[]) =>
      describeEvents(events as never, named).map((line) => line.text);
    expect(texts([trap, search])).toEqual([
      'Flarg searches for room traps and finds a trap in the scriptorium.',
    ]);
    // A referee's copy stored before osrlib 2.16.0 names the trap by its reference.
    expect(
      texts([
        { ...trap, area_handle: undefined, trap_ref: 'priory:1:scriptorium' },
        { ...search, finds: undefined, found: ['room_trap:scriptorium'] },
      ]),
    ).toHaveLength(1);
    // A trap found through a door has the door's direction after the area ID.
    expect(
      texts([
        { ...trap, area_handle: undefined, trap_ref: 'priory:1:scriptorium', direction: 'north' },
        { ...search, finds: undefined, found: ['room_trap:scriptorium:north'] },
      ]),
    ).toHaveLength(1);
    // An area whose ID only begins with the trap's area ID is another area.
    expect(
      texts([
        { ...trap, area_handle: undefined, trap_ref: 'priory:1:scriptorium' },
        { ...search, finds: undefined, found: ['room_trap:scriptorium_annex'] },
      ]),
    ).toHaveLength(2);
    // A trap that no search in the entry names, such as one a thief finds on a treasure, keeps its line.
    expect(texts([{ ...trap, area_handle: null, feature_id: 'feature:abc' }])).toEqual([
      'Flarg finds a trap.',
    ]);
    expect(texts([trap, { ...search, finds: [{ kind: 'room_trap', area_handle: 'area:9' }] }])).toHaveLength(
      2,
    );
  });
});

describe('the event fields of osrlib 2.12, and the events stored before them', () => {
  const line = (event: Record<string, unknown>) => describeEvents([event as never], ctx)[0]?.text;
  const death = (fields: Record<string, unknown> = {}) => ({
    event_type: 'death',
    code: 'combat.death.died',
    visibility: 'player',
    target_id: 'character-0001',
    ...fields,
  });

  it('says when poison killed a creature, and a plain death for an older event', () => {
    expect(line(death({ poison: true }))).toBe('Brenna dies of poison.');
    expect(line(death({ poison: false }))).toBe('Brenna dies.');
    expect(line(death())).toBe('Brenna dies.');
  });

  it('names the town and the dungeon from the event, and from the view for an older event', () => {
    const entered = (fields: Record<string, unknown>) => ({
      event_type: 'location_entered',
      code: 'exploration.location.entered',
      visibility: 'player',
      ...fields,
    });
    expect(line(entered({ location_kind: 'town', location_id: 'town', display_name: 'Oakhollow' }))).toBe(
      'The party arrives in Oakhollow.',
    );
    expect(line(entered({ location_kind: 'town', location_id: 'town' }))).toBe(
      'The party arrives in Startingdale.',
    );
    expect(
      line(
        entered({
          location_kind: 'dungeon',
          location_id: 'crypt',
          level_number: 1,
          display_name: 'The Old Crypt',
        }),
      ),
    ).toBe('The party enters the Old Crypt, level 1.');
  });

  it('names an item that a command used up by the name the event states', () => {
    const consumed = {
      event_type: 'item_consumed',
      code: 'items.potion.consumed',
      visibility: 'player',
      character_id: 'character-0003',
      item_id: 'magic-item-0009',
      item_names: { 'magic-item-0009': 'potion' },
      item_names_plural: { 'magic-item-0009': 'potions' },
    };
    const learned = extendContextWithEvents(ctx, [consumed]);
    expect(itemName('magic-item-0009', learned)).toBe('a potion');
    expect(itemName('magic-item-0009', ctx)).toBe('a magic item');
    // An event stored before osrlib 2.12 has no names, and the context names the item as it did.
    const { item_names: _names, item_names_plural: _plurals, ...stored } = consumed;
    expect(extendContextWithEvents(ctx, [stored])).toBe(ctx);
    // A name the context already has wins, such as a named valuable's own name.
    const sold = { ...consumed, item_names: { 'valuable-0001': 'gem' } };
    expect(itemName('valuable-0001', extendContextWithEvents(ctx, [sold]))).toBe(
      itemName('valuable-0001', ctx),
    );
  });
});

describe('the defeats that close an encounter (D-3)', () => {
  const defeat = (monster_id: string, outcome: string, xp: number) => ({
    event_type: 'monster_defeated',
    code: 'battle.monster.defeated',
    visibility: 'player',
    monster_id,
    template_id: 'goblin',
    outcome,
    xp,
  });

  it('reads the slain as one line and the routed as another, by kind and count', () => {
    const lines = describeEvents(
      [
        { event_type: 'battle_ended', code: 'battle.ended.victory', visibility: 'player' },
        defeat('monster-0001', 'slain', 5),
        defeat('monster-0002', 'slain', 5),
        defeat('monster-0003', 'routed', 5),
      ],
      emptyContext(),
    );
    expect(lines.map((line) => [line.text, line.detail])).toEqual([
      ['The party wins the battle.', undefined],
      ['The party defeats 2 goblins, worth 10 experience points.', undefined],
      ['The party drives off a goblin, worth 5 experience points.', undefined],
    ]);
  });

  it('names each kind in a mixed run, and a monster the reader has no name for', () => {
    const ctx = emptyContext();
    ctx.monsters['monster-0004'] = { label: 'orc', labelPlural: 'orcs', tableName: 'Orc' };
    const lines = describeEvents(
      [
        defeat('monster-0001', 'slain', 5),
        { ...defeat('monster-0004', 'slain', 10), template_id: 'orc' },
        defeat('monster-0002', 'slain', 5),
        { ...defeat('monster-0009', 'slain', 0), template_id: 'adventure:robed_thing' },
      ],
      ctx,
    );
    expect(lines.map((line) => line.text)).toEqual([
      'The party defeats 2 goblins, an orc, and a monster, worth 20 experience points.',
    ]);
  });

  it("ends a player's line after the monsters, because the experience value gives away Hit Dice", () => {
    const run = [
      defeat('monster-0001', 'slain', 5),
      defeat('monster-0002', 'slain', 5),
      defeat('monster-0003', 'routed', 5),
    ];
    const player = redactForPlayers(run as unknown as GameEvent[], [], memberTest([])).events;
    expect(player.some((event) => 'xp' in event)).toBe(false);
    // A player's copy has no template, so the lines read by the names the player's context holds, which the server
    // records for every monster a player's view showed.
    const known = emptyContext();
    for (const id of ['monster-0001', 'monster-0002', 'monster-0003'])
      known.monsters[id] = { label: 'goblin', labelPlural: 'goblins', tableName: id };
    expect(describeEvents(player, known).map((line) => [line.text, line.detail, line.amount])).toEqual([
      ['The party defeats 2 goblins.', undefined, undefined],
      ['The party drives off a goblin.', undefined, undefined],
    ]);
    expect(describeEvent(player[0] as GameEvent, known).detail).toBeUndefined();
    expect(describeEvents(run, emptyContext()).map((line) => line.text)).toEqual([
      'The party defeats 2 goblins, worth 10 experience points.',
      'The party drives off a goblin, worth 5 experience points.',
    ]);
  });
});

describe('a move refused for the load, and the coin and treasure lines (osrlib 2.15.0)', () => {
  const view = (rates: Record<string, number>, dead: string[] = []) =>
    contextFromPlayerView({
      party: [
        { id: 'character-0001', name: 'Brenna', movement_rate_feet: rates['character-0001'] ?? 90 },
        { id: 'character-0002', name: 'Tomas', movement_rate_feet: rates['character-0002'] ?? 90 },
        {
          id: 'character-0003',
          name: 'Wren',
          movement_rate_feet: rates['character-0003'] ?? 90,
          conditions: dead.includes('character-0003') ? ['dead'] : [],
        },
      ],
    });
  const refusal = { reason: 'overloaded' };

  it('names the one member the view shows at a movement rate of 0', () => {
    expect(rej('exploration.move.cannot_move', refusal, view({ 'character-0002': 0 }))).toBe(
      'Tomas is carrying too much to move.',
    );
  });

  it('names two or three members with a plural verb, in marching order', () => {
    expect(
      rej('exploration.move.cannot_move', refusal, view({ 'character-0001': 0, 'character-0003': 0 })),
    ).toBe('Brenna and Wren are carrying too much to move.');
    expect(
      rej(
        'exploration.move.cannot_move',
        refusal,
        view({ 'character-0001': 0, 'character-0002': 0, 'character-0003': 0 }),
      ),
    ).toContain('Brenna, Tomas, and Wren are carrying too much');
  });

  it('skips a dead member, and falls back to the old sentence when the view shows nobody', () => {
    const old = 'A party member is carrying too much to move.';
    expect(
      rej('exploration.move.cannot_move', refusal, view({ 'character-0003': 0 }, ['character-0003'])),
    ).toBe(old);
    expect(rej('exploration.move.cannot_move', refusal, view({}))).toBe(old);
    expect(rej('exploration.move.cannot_move', refusal, emptyContext())).toBe(old);
  });

  it('builds each context on the last, and names only who the newest view shows overloaded', () => {
    const member = (id: string, name: string, rate: number) => ({
      id,
      name,
      movement_rate_feet: rate,
    });
    const first = contextFromPlayerView({
      party: [member('character-0001', 'Flarg', 0), member('character-0002', 'Tinks', 0)],
    });
    expect(rej('exploration.move.cannot_move', refusal, first)).toContain(
      'Flarg and Tinks are carrying too much to move.',
    );
    // Flarg left the party, so only Tinks is named, and the verb follows.
    const second = contextFromPlayerView({ party: [member('character-0002', 'Tinks', 0)] }, first);
    expect(rej('exploration.move.cannot_move', refusal, second)).toContain('Tinks is carrying too much');
    expect(rej('exploration.move.cannot_move', refusal, second)).not.toContain('Flarg');
    // Tinks carries less now, and nobody in the party is overloaded, so the sentence names nobody.
    const third = contextFromPlayerView({ party: [member('character-0002', 'Tinks', 90)] }, second);
    expect(rej('exploration.move.cannot_move', refusal, third)).toBe(
      'A party member is carrying too much to move.',
    );
  });

  it('names members in the marching order of the newest view, after a reorder', () => {
    const party = (order: string[]) =>
      order.map((id) => ({
        id,
        name: { 'character-0001': 'Brenna', 'character-0002': 'Tomas', 'character-0003': 'Wren' }[id] ?? id,
        movement_rate_feet: 0,
      }));
    const first = contextFromPlayerView({
      party: party(['character-0001', 'character-0002', 'character-0003']),
    });
    const reordered = contextFromPlayerView(
      { party: party(['character-0003', 'character-0001', 'character-0002']) },
      first,
    );
    expect(rej('exploration.move.cannot_move', refusal, reordered)).toContain(
      'Wren, Brenna, and Tomas are carrying too much to move.',
    );
  });

  it('words the exchange and the judgment in the feed', () => {
    const line = (event: Record<string, unknown>) => describeEvents([event as never], view({}))[0]?.text;
    expect(
      line({
        event_type: 'coins_exchanged',
        code: 'town.coins.exchanged',
        visibility: 'player',
        character_id: 'character-0001',
        given: { gp: 13 },
        received: { pp: 2, gp: 3 },
      }),
    ).toBe('Brenna exchanges 13 gold pieces for 2 platinum pieces and 3 gold pieces.');
    expect(
      line({
        event_type: 'coins_exchanged',
        code: 'town.coins.exchanged',
        visibility: 'player',
        character_id: 'character-0001',
        given: { gp: 3 },
        received: { gp: 3 },
      }),
    ).toBe("Brenna's exchange changes nothing.");
    const judged = (carrying: boolean) =>
      line({
        event_type: 'carrying_treasure_set',
        code: 'session.encumbrance.carrying_treasure',
        visibility: 'player',
        character_id: 'character-0002',
        carrying,
      });
    expect(judged(true)).toBe('Tomas is now carrying a significant amount of treasure.');
    expect(judged(false)).toBe('Tomas is no longer carrying a significant amount of treasure.');
  });
});

describe('the refusals, commands, and events of osrlib 2.16.0 and 2.17.0', () => {
  const event = (fields: Record<string, unknown>) => ({ visibility: 'player', ...fields }) as never;

  it("words a refusal of a blow at a creature that the declaration can't single out", () => {
    const unknown = (params: Record<string, string | number>, context = ctx) =>
      rej('battle.declaration.unknown_target', { character: 'character-0001', ...params }, context);
    expect(unknown({ reason: 'count', supplied: 2 })).toBe('Brenna can single out only one creature.');
    expect(unknown({ reason: 'back_stab', target: 'monster-0001' })).toBe(
      "Brenna can't back-stab a fallen creature.",
    );
    // osrlib 2.18.0: a melee blow behind the front rank, and a staff's strike at a fallen creature.
    expect(unknown({ reason: 'out_of_reach', target: 'monster-0001' }, refCtx)).toBe(
      "A goblin isn't in the front rank.",
    );
    expect(unknown({ reason: 'out_of_reach' })).toBe("That creature isn't in the front rank.");
    expect(unknown({ reason: 'fallen', target: 'monster-0001' })).toBe(
      "Brenna can't use the staff's strike on a fallen creature.",
    );
    expect(unknown({ reason: 'not_in_group', target: 'character-0002' })).toBe(
      "That creature isn't with the group Brenna is attacking.",
    );
    expect(rej('battle.declaration.unknown_target', { reason: 'elsewhere' })).toBe(
      "That creature can't be struck.",
    );
  });

  it('words the refusals of a spell around its caster, of a marching width, and of a take', () => {
    expect(
      rej('battle.declaration.area_around_caster', { character: 'character-0004', target: 'character-0001' }),
    ).toBe('Ilsa can centre this spell only on themself.');
    expect(rej('battle.declaration.area_around_caster', { target: 'character-0001' })).toBe(
      'This spell can be centred only on its caster.',
    );
    expect(rej('exploration.party.bad_columns', { columns: 9, max_columns: 4 })).toBe(
      'The party can march at most 4 abreast.',
    );
    expect(rej('exploration.party.bad_columns', {})).toBe("The party can't march that wide.");
    expect(rej('exploration.take.source_able', { character: 'character-0002' })).toBe(
      'Tomas can still act, so they can hand their own items over.',
    );
    expect(rej('exploration.take.source_petrified', { character: 'character-0002' })).toBe(
      'Tomas is turned to stone, and their gear with them.',
    );
  });

  it('words a marching width change outside play and the referee commands that name no trap', () => {
    expect(rej('session.command.wrong_mode', { command: 'set_party_columns', mode: 'encounter' })).toBe(
      "You can't set the marching width during an encounter.",
    );
    expect(rej('session.command.wrong_mode', { command: 'set_party_columns', mode: 'battle' })).toBe(
      "You can't set the marching width during a battle.",
    );
    expect(rej('session.command.no_trap', { trap: 'scriptorium' })).toBe('That has no trap to change.');
    expect(rej('session.command.unknown_area', { area: 'scriptorium' })).toBe('That level has no such room.');
    expect(rej('session.command.unknown_feature', { feature: 'iron_chest' })).toBe(
      'That level has no such treasure.',
    );
  });

  it('describes the three new commands and their fields', () => {
    expect(commandInfo('take_items')).toMatchObject({ label: 'Take items from a member', kind: 'play' });
    expect(commandInfo('set_party_columns')).toMatchObject({ label: 'Set the marching width', kind: 'play' });
    expect(commandInfo('set_trap_state')).toMatchObject({
      label: 'Change a trap',
      kind: 'referee',
      description: 'Arm, disarm, or mark as sprung a room trap or a treasure trap on any level.',
    });
    expect(commandFieldText('set_party_columns', 'columns').label).toBe('Width');
    expect(commandFieldText('light_source', 'until_lit').label).toBe('Keep trying');
  });

  it('writes a take, with and without goods', () => {
    const take = (fields: Record<string, unknown>) =>
      describeEvent(
        event({
          event_type: 'items_taken',
          code: 'exploration.item.taken',
          character_id: 'character-0001',
          from_id: 'character-0002',
          item_ids: [],
          coins_gp_value: 0,
          coins: { gp: 0 },
          ...fields,
        }),
        ctx,
      );
    expect(take({ item_ids: ['torch', 'torch'], coins_gp_value: 5, coins: { gp: 5 } }).text).toBe(
      'Brenna takes 2 torches and 5 gold pieces from Tomas.',
    );
    expect(take({}).text).toBe('Brenna takes nothing from Tomas.');
  });

  it('writes a marching width, and a door with no lock', () => {
    const columns = (value: number | null) =>
      describeEvent(
        event({ event_type: 'party_columns_set', code: 'exploration.party.columns_set', columns: value }),
        ctx,
      );
    expect(columns(2).text).toBe('The party now marches at most 2 abreast.');
    expect(columns(null).text).toBe('The party now marches as wide as the space allows.');
    const door = describeEvent(
      event({
        event_type: 'door',
        code: 'exploration.door.not_locked',
        character_id: 'character-0003',
        direction: 'east',
        x: 9,
        y: 3,
        narrative: null,
      }),
      ctx,
    );
    expect(door.text).toBe("Wren finds that the door to the east isn't locked.");
  });

  it('writes a missile that fizzles', () => {
    const fizzle = (reason: string) =>
      describeEvent(
        event({
          event_type: 'declaration_fizzled',
          code: 'battle.missile.fizzled',
          actor_id: 'character-0003',
          item_id: 'dagger',
          target_id: null,
          group_id: 'group-0001',
          reason,
        }),
        ctx,
      );
    expect(fizzle('battle.declaration.no_target').text).toBe(
      'Wren has nothing left to shoot at and holds fire.',
    );
    expect(fizzle('combat.attack.out_of_range').text).toBe(
      'The goblins are out of range, so Wren holds fire.',
    );
  });

  describe('a blow at a fallen creature', () => {
    const struck = (fields: Record<string, unknown> = {}) =>
      event({
        event_type: 'fallen_struck',
        code: 'battle.fallen.struck',
        character_id: 'character-0001',
        target_id: 'monster-0001',
        group_id: 'group-0001',
        item_id: 'sword',
        item_names: { sword: 'sword' },
        missile: false,
        ...fields,
      });
    const damage = (amount: number) =>
      event({
        event_type: 'damage_dealt',
        code: 'combat.damage.dealt',
        target_id: 'monster-0001',
        attacker_id: 'character-0001',
        amount,
        rolls: [amount],
        keys: [],
        non_regenerable: false,
      });
    const lines = (events: unknown[]) => describeEvents(events as never[], refCtx).map((line) => line.text);

    it('reads as one line with the damage that follows', () => {
      expect(lines([struck(), damage(5)])).toEqual([
        'Brenna strikes the fallen goblin with a sword for 5 damage.',
      ]);
    });

    it('names a thrown item as the one that strikes, and a bare hand as bare hands', () => {
      expect(
        lines([
          struck({ item_id: 'oil_flask', item_names: { oil_flask: 'flask of oil' }, missile: true }),
          damage(4),
        ]),
      ).toEqual(["Brenna's flask of oil strikes the fallen goblin for 4 damage."]);
      expect(lines([struck({ item_id: null }), damage(2)])).toEqual([
        'Brenna strikes the fallen goblin with bare hands for 2 damage.',
      ]);
    });

    it('reads without damage when none follows, and says a blow that did nothing had no effect', () => {
      expect(lines([struck()])).toEqual(['Brenna strikes the fallen goblin with a sword.']);
      const absorbed = event({
        event_type: 'damage_absorbed',
        code: 'combat.damage.absorbed',
        target_id: 'monster-0001',
        attacker_id: 'character-0001',
        keys: ['fire'],
      });
      expect(lines([struck(), absorbed])).toEqual([
        'Brenna strikes the fallen goblin with a sword, but it has no effect.',
      ]);
    });
  });

  it('writes the referee’s ruling on a trap, naming the room when the context does', () => {
    const ruling = (state: string, kind = 'room') =>
      describeEvent(
        event({
          event_type: 'trap_state_set',
          code: 'session.trap.state_set',
          visibility: 'referee',
          trap_ref: 'barrow:1:guard_room',
          kind,
          state,
          previous_state: 'armed',
        }),
        refCtx,
      ).text;
    expect(ruling('armed')).toBe('The referee arms the trap in the guard room.');
    expect(ruling('disarmed')).toBe('The referee disarms the trap in the guard room.');
    expect(ruling('sprung')).toBe('The referee marks the trap in the guard room as sprung.');
    expect(ruling('disarmed', 'treasure')).toBe('The referee disarms the treasure trap.');
    expect(
      describeEvent(
        event({
          event_type: 'trap_state_set',
          code: 'session.trap.state_set',
          visibility: 'referee',
          trap_ref: 'barrow:1:unknown_room',
          kind: 'room',
          state: 'armed',
          previous_state: 'sprung',
        }),
        ctx,
      ).text,
    ).toBe('The referee arms the room trap.');
  });

  it('writes a light that took several strikes, or never caught', () => {
    const light = (code: string, fields: Record<string, unknown> = {}) =>
      describeEvent(
        event({
          event_type: 'light',
          code,
          character_id: 'character-0003',
          source: 'torch',
          ...fields,
        }),
        ctx,
      ).text;
    expect(light('exploration.light.lit', { tries: 1, rounds: 1, stopped_by: null })).toBe(
      'Wren lights a torch.',
    );
    expect(light('exploration.light.lit', { tries: 4, rounds: 4, stopped_by: null })).toBe(
      'Wren lights a torch after 4 tries.',
    );
    expect(light('exploration.light.lit')).toBe('Wren lights a torch.');
    expect(light('exploration.light.failed', { tries: 3, rounds: 3, stopped_by: 'interrupted' })).toBe(
      "Wren strikes the tinder box 3 times, but it doesn't catch.",
    );
    expect(light('exploration.light.failed', { tries: 1, rounds: 1, stopped_by: 'limit' })).toBe(
      "Wren strikes the tinder box once, but it doesn't catch.",
    );
    expect(light('exploration.light.failed')).toBe("Wren can't get a flame from the tinder box.");
  });

  it('reads the side that won from `order`, and a roll-off from the rolls', () => {
    const initiative = (mode: string, entries: unknown[], order: string[]) =>
      describeEvent(
        event({
          event_type: 'initiative_rolled',
          code: 'combat.initiative.rolled',
          mode,
          entries,
          order,
        }),
        refCtx,
      );
    // Two combatants with the same total: the roll-off in `rolls` decided, and `order` says who goes first.
    const tied = initiative(
      'individual',
      [
        { key: 'character-0001', rolls: [4, 5], modifier: 1, total: 5 },
        { key: 'monster-0001', rolls: [5, 2], modifier: 0, total: 5 },
        { key: 'character-0002', rolls: [3], modifier: 0, total: 3 },
      ],
      ['character-0001', 'monster-0001', 'character-0002'],
    );
    // Without a map the best roll wins for the whole side, whatever Tomas rolled.
    expect(tied.text).toBe('The party wins initiative.');
    expect(tied.detail).toBe(
      'Brenna rolled 4 +1 = 5, then 5 in the roll-off. A goblin rolled 5, then 2 in the roll-off. Tomas rolled 3.',
    );
    // A tied side rolls again, and the last roll counts.
    expect(
      initiative(
        'side',
        [
          { key: 'party', rolls: [3, 5], modifier: 0, total: 5 },
          { key: 'monsters', rolls: [3, 2], modifier: 0, total: 2 },
        ],
        ['party', 'monsters'],
      ).detail,
    ).toBe('Party rolled 3, then 5. The goblins rolled 3, then 2.');
  });
});

describe('expeditions and return visits', () => {
  it('leaves out an unknown name when the character no longer waits in town', () => {
    const reason = { code: 'party.rejoin.not_away', params: { character: 'character-0003' } };
    expect(describeRejection(reason, emptyContext())).toBe("That character isn't waiting in town.");
    expect(describeRejection(reason, ctx)).toBe("Wren isn't waiting in town.");
  });

  it('names both characters when the employer is still in town', () => {
    const waiting = contextFromPlayerView({
      ...party,
      away: [
        { id: 'character-0005', name: 'Pim' },
        { id: 'character-0006', name: 'Elska' },
      ],
    });
    expect(
      describeRejection(
        {
          code: 'party.rejoin.employer_away',
          params: { character: 'character-0005', employer: 'character-0006' },
        },
        waiting,
      ),
    ).toBe("Pim's employer, Elska, is still in town.");
  });

  it('distinguishes an interrupted start from crossing a boundary after an earlier march', () => {
    const march = { event_type: 'march_ended', direction: 'north', rounds: 0 };
    expect(describeEvent({ ...march, code: 'travel.march.stopped' }, ctx).text).toBe(
      'The march ends before the party moves.',
    );
    expect(describeEvent({ ...march, code: 'travel.march.arrived' }, ctx).text).toBe(
      'The party crosses into the next hex.',
    );
  });

  it("uses the party's estimate on its map and the true hex in the referee log", () => {
    const arrival = {
      event_type: 'hex_entered',
      code: 'travel.hex.entered',
      at: '0403',
      terrain: 'swamp',
      name: 'Alder',
    };
    expect(describeEvent(arrival, ctx)).toMatchObject({
      text: 'The party reaches Alder.',
      detail: "Hex 0403 on the party's map, a swamp.",
    });
    expect(
      describeEvent(
        {
          event_type: 'hex_reached',
          code: 'travel.hex.reached',
          at: '0503',
          reckoned: arrival.at,
          visibility: 'referee',
        },
        refCtx,
      ).text,
    ).toBe("The party is in hex 0503 but thinks it's in hex 0403.");
  });

  it('distinguishes missed events even when both fall on the same turn', () => {
    const mark = {
      event_type: 'time_elapsed',
      code: 'session.time.elapsed',
      turns: 2,
      occurrence: 1,
      rounds_total: 120,
      visibility: 'referee',
    };
    expect(describeEvent({ ...mark, missed_for: 'once' }, refCtx).detail).toBe(
      'The party missed this one-time event.',
    );
    expect(describeEvent({ ...mark, missed_for: 'repeating' }, refCtx).detail).toBe(
      'The party missed this repeating event.',
    );
  });

  it('measures the approaching group from the spot where the party formed up', () => {
    const group = {
      event_type: 'group_approached',
      code: 'tactical.group.approached',
      group_id: 'group-0001',
      distance_feet: 240,
    };
    expect(describeEvent(group, ctx).text).toContain('240 feet from where the party formed up.');
  });

  it("tells an older ending with no cause in the game's words, and says the party fell only when it did", () => {
    const ending = (cause: string | null, message?: string) =>
      describeEvents(
        [{ event_type: 'game_over', code: 'session.game_over', visibility: 'player', cause } as never],
        refCtx,
        message === undefined ? {} : { messages: [message] },
      )[0]?.text;
    expect(ending(null, 'The tide takes the island.')).toBe('The tide takes the island.');
    expect(ending(null)).toBe('The game is over.');
    expect(ending('party_fallen', 'The party has fallen.')).toBe('The party has fallen.');
  });

  it("shows a flight's roll, and leaves the direction to the event that states it", () => {
    const rolled = {
      event_type: 'flight_rolled',
      code: 'encounter.flight.rolled',
      visibility: 'referee',
      heading: 4,
      catch_up: null,
    };
    expect(describeEvent(rolled as never, refCtx).text).toBe('Rolled 4 for flight direction.');
    const chased = describeEvent({ ...rolled, catch_up: 2 } as never, refCtx);
    expect(chased.text).toBe('Rolled 4 for direction and 2 for pursuit.');
    expect(chased.detail).toBeUndefined();
  });

  it('reports an automatic escape without claiming anyone rolled', () => {
    const escape = {
      event_type: 'evasion_rolled',
      code: 'encounter.evasion.rolled',
      chance: 100,
      roll: null,
      escaped: true,
      visibility: 'referee',
    };
    expect(describeEvent(escape, refCtx)).toMatchObject({
      text: 'The party evades pursuit.',
      detail: 'No dice rolled. The chance was 100%.',
    });
  });
});
