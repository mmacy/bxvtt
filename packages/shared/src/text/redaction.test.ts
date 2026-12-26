import { describe, expect, it } from 'vitest';
import { memberTest, redactEvent, redactForPlayers, type GameEvent } from '../protocol';
import { EVENT_SAMPLES } from './fixtures/event-samples';
import { describeEvents, describeRoll, emptyContext, type TextContext } from './index';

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
  it('keeps the damage total and drops the dice from a monster’s damage, for the player alone', () => {
    const [, damage] = goblinHits;
    if (damage === undefined) throw new Error('no damage');
    const player = redactForPlayers(
      [damage],
      ['character-0001 takes 3 damage from monster-0001.'],
      memberTest([]),
    );
    expect(player.events[0]).toMatchObject({ amount: 3, rolls: [] });
    expect(player.messages).toEqual(['character-0001 takes 3 damage from monster-0001.']);
    expect(describeEvents(player.events, context())[0]).toMatchObject({
      text: 'Flarg takes 3 damage from Goblin 1.',
    });
    expect(describeEvents(player.events, context())[0]?.detail).toBeUndefined();
    expect(describeEvents([damage], context())[0]?.detail).toBe('Damage dice: 3.');
    expect(damage).toHaveProperty('rolls', [3]);
  });

  it('keeps the dice of a member’s damage and of damage with no attacker', () => {
    const [, damage] = goblinHits;
    if (damage === undefined) throw new Error('no damage');
    const memberDamage = { ...damage, target_id: 'monster-0001', attacker_id: 'character-0001' } as GameEvent;
    const trapDamage = { ...damage, attacker_id: null } as unknown as GameEvent;
    for (const event of [memberDamage, trapDamage]) {
      const [line] = describeEvents(redactForPlayers([event], [''], memberTest([])).events, context());
      expect(line?.detail).toBe('Damage dice: 3.');
    }
  });

  it('reads a monster’s attack', () => {
    expect(read(goblinHits, false)).toEqual([
      [
        'Goblin 1 hits Flarg for 3 damage.',
        'Rolled 14 +1 = 15, needed 13 against armour class 6. Damage dice: 3.',
      ],
    ]);
    expect(read(goblinHits, true)).toEqual([['Goblin 1 hits Flarg for 3 damage.', undefined]]);
  });

  it('reads a member’s attack on a monster', () => {
    expect(read(flargHits, false)).toEqual([
      ['Flarg hits Goblin 1 with a sword.', 'Rolled 16 −1 = 15, needed 13 against armour class 6.'],
    ]);
    expect(read(flargHits, true)).toEqual([['Flarg hits Goblin 1 with a sword.', 'Rolled 16 −1 = 15.']]);
  });

  it('leaves out a natural 1 on a member’s attack, which would say the total was enough to hit', () => {
    const [attack] = flargHits;
    if (attack === undefined) throw new Error('no attack');
    const fumble = [
      { ...attack, code: 'combat.attack.missed', roll: 1, total: 14, natural: 1 },
    ] as GameEvent[];
    expect(read(fumble, false)[0]?.[1]).toBe(
      'Rolled 1 −1 = 14, needed 13 against armour class 6, a natural 1.',
    );
    expect(read(fumble, true)[0]?.[1]).toBe('Rolled 1 −1 = 14.');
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
    expect(player.events[0]).not.toHaveProperty('template_id');
    expect(player.messages).toEqual(['monster-0001 is slain.']);
    // The referee's copy keeps both, and the line reads from the names the player's context already has.
    expect(defeat).toHaveProperty('template_id', 'doppelganger');
    expect(describeEvents(player.events, context())[0]?.text).toBe('The party defeats a goblin.');
    expect(describeEvents([defeat], context())[0]?.text).toBe(
      'The party defeats a goblin, worth 125 experience points.',
    );
  });

  it('reads a defeat the same without the template, by the names the player has', () => {
    const defeats = ['monster-0001', 'monster-0002'].map(
      (monster_id) =>
        ({
          event_type: 'monster_defeated',
          code: 'battle.monster.defeated',
          visibility: 'player',
          monster_id,
          template_id: 'goblin',
          outcome: 'slain',
          xp: 5,
        }) as unknown as GameEvent,
    );
    const ctx = context();
    ctx.monsters['monster-0002'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 2' };
    const player = redactForPlayers(defeats, ['', ''], memberTest([])).events;
    expect(describeEvents(player, ctx).map((line) => line.text)).toEqual(['The party defeats 2 goblins.']);
    expect(describeEvents(defeats, ctx).map((line) => line.text)).toEqual([
      'The party defeats 2 goblins, worth 10 experience points.',
    ]);
  });

  it('names a defeated monster by the label of its group when no other name covers it', () => {
    const defeat = {
      event_type: 'monster_defeated',
      code: 'battle.monster.defeated',
      visibility: 'player',
      monster_id: 'monster-0009',
      template_id: 'doppelganger',
      outcome: 'slain',
      xp: 125,
      family_id: 'goblin',
      group_id: 'group-0001',
    } as unknown as GameEvent;
    const player = redactForPlayers([defeat], [''], memberTest([])).events;
    // The engine's copy keeps what the players saw, and bxvtt's copy keeps it too.
    expect(player[0]).toMatchObject({ family_id: 'goblin', group_id: 'group-0001' });
    expect(player[0]).not.toHaveProperty('template_id');
    expect(player[0]).not.toHaveProperty('xp');
    expect(describeEvents(player, context())[0]?.text).toBe('The party defeats a goblin.');
    // Once the group has left the view, the family says what the players saw.
    expect(describeEvents(player, emptyContext())[0]?.text).toBe('The party defeats a goblin.');
    // An event with neither, as an older engine wrote it, has nothing to name a creature that nobody named.
    const bare = { ...player[0], family_id: null, group_id: null } as unknown as GameEvent;
    expect(describeEvents([bare], emptyContext())[0]?.text).toBe('The party defeats a monster.');
  });

  describe('an initiative roll', () => {
    const ctx = () => {
      const c = context();
      c.members['character-0002'] = { name: 'Brenna' };
      return c;
    };
    const side = {
      event_type: 'initiative_rolled',
      code: 'combat.initiative.rolled',
      visibility: 'player',
      mode: 'side',
      entries: [
        { key: 'party', rolls: [2], modifier: 0, total: 2 },
        { key: 'monsters', rolls: [4], modifier: 0, total: 4 },
      ],
      order: ['group-0001', 'character-0001'],
    } as unknown as GameEvent;
    const individual = {
      event_type: 'initiative_rolled',
      code: 'combat.initiative.rolled',
      visibility: 'player',
      mode: 'individual',
      entries: [
        { key: 'character-0002', rolls: [4, 5], modifier: 1, total: 5 },
        { key: 'monster-0001', rolls: [5, 2], modifier: 0, total: 5 },
        { key: 'character-0001', rolls: [3], modifier: 0, total: 3 },
      ],
      order: ['character-0002', 'monster-0001', 'character-0001'],
    } as unknown as GameEvent;

    it('leaves the monsters’ side’s roll out of side initiative for a player, and keeps the outcome', () => {
      const player = redactForPlayers(
        [side],
        ['Initiative (side): party 2, monsters 4. Order: …'],
        memberTest([]),
      );
      expect(player.events[0]).toEqual({
        ...side,
        winner: 'monsters',
        entries: [{ key: 'party', rolls: [2], modifier: 0, total: 2 }, { key: 'monsters' }],
      });
      expect(player.messages[0]).toBe('Initiative (side): party 2. Order: group-0001, character-0001.');
      expect(describeEvents(player.events, ctx())[0]).toMatchObject({
        text: 'The goblin wins initiative.',
        detail: 'Party rolled 2.',
      });
      expect(describeEvents([side], ctx())[0]?.detail).toBe('Party rolled 2. The goblin rolled 4.');
    });

    it('names the winner of side initiative although a slow weapon puts the winner last in the order', () => {
      const slow = {
        ...side,
        entries: [
          { key: 'party', rolls: [5], modifier: 0, total: 5 },
          { key: 'monsters', rolls: [3], modifier: 0, total: 3 },
        ],
      } as unknown as GameEvent;
      const player = redactForPlayers([slow], [''], memberTest([])).events;
      expect(JSON.stringify(player)).not.toMatch(/"(rolls|total)":(\[3\]|3)/);
      for (const events of [[slow], player, redactForPlayers(player, [''], memberTest([])).events]) {
        expect(describeEvents(events, ctx())[0]?.text).toBe('The party wins initiative.');
        expect(events.map((event) => describeRoll(event, ctx())?.badge)).toEqual(['Party won']);
      }
    });

    it('names no winner in a player’s copy that was stored without one, because the order can’t say it', () => {
      const stored = {
        ...side,
        entries: [{ key: 'party', rolls: [5], modifier: 0, total: 5 }, { key: 'monsters' }],
      } as unknown as GameEvent;
      const [player] = redactForPlayers([stored], [''], memberTest([])).events;
      if (player === undefined) throw new Error('The copy has no roll.');
      expect(player).not.toHaveProperty('winner');
      expect(describeEvents([player], ctx())[0]).toMatchObject({
        text: 'The party rolls initiative.',
        detail: 'Party rolled 5.',
      });
      const row = describeRoll(player, ctx());
      expect(row?.label).toBe('Initiative');
      expect(row?.badge).toBeUndefined();
    });

    it('never says that monsters the party can’t see won or lost', () => {
      const grid = {
        ...side,
        event_type: 'tactical_initiative_rolled',
        order: ['monster-0001', 'character-0001'],
        fixed: [],
        unseen: ['monster-0001'],
      } as unknown as GameEvent;
      const [player] = redactForPlayers([grid], [''], memberTest([])).events;
      expect(player).not.toHaveProperty('winner');
      // The entry for the monsters' side would say that something the party can't see rolled.
      const party = { key: 'party', rolls: [2], modifier: 0, total: 2 };
      expect(player).toHaveProperty('entries', [party]);
      // Nor does a visible monster that has a fixed place, such as a zombie, stand for the unseen one that rolled.
      const [beside] = redactForPlayers(
        [
          {
            ...grid,
            order: ['monster-0001', 'character-0001', 'monster-0002'],
            fixed: [{ key: 'monster-0002', place: 'last' }],
          } as unknown as GameEvent,
        ],
        [''],
        memberTest([]),
      ).events;
      expect(beside).toMatchObject({ entries: [party], order: ['character-0001', 'monster-0002'] });
      expect(beside).not.toHaveProperty('winner');
      if (beside === undefined) throw new Error('The copy has no roll.');
      expect(describeEvents([beside], ctx())[0]).toMatchObject({
        text: 'A goblin comes last in the order without rolling.',
        detail: 'Party rolled 2.',
      });
      const row = describeRoll(beside, ctx());
      expect(row).toMatchObject({ label: 'Initiative', detail: 'Party rolled 2.' });
      expect(row?.badge).toBeUndefined();
      const [seen] = redactForPlayers([{ ...grid, unseen: [] } as GameEvent], [''], memberTest([])).events;
      expect(seen).toHaveProperty('winner', 'monsters');
    });

    it('lists only the party’s rolls in a player’s individual initiative, with the order unchanged', () => {
      const player = redactForPlayers([individual], [''], memberTest([]));
      const [line] = describeEvents(player.events, ctx());
      const [refereeLine] = describeEvents([individual], ctx());
      expect(line?.text).toBe(refereeLine?.text);
      // Brenna's roll-off was against the goblin, whose total was hers, so her roll-off roll is left out too.
      expect(line?.detail).toBe('Brenna rolled 4 +1 = 5. Flarg rolled 3.');
      expect(refereeLine?.detail).toBe(
        'Brenna rolled 4 +1 = 5, then 5 in the roll-off. Goblin 1 rolled 5, then 2 in the roll-off. Flarg rolled 3.',
      );
    });

    it('keeps only the party’s last roll when a player’s side initiative tied the monsters', () => {
      // Both sides rolled 3 and rolled again, so the party's first roll is the monsters' first roll.
      const tied = {
        ...side,
        entries: [
          { key: 'party', rolls: [3, 5], modifier: 0, total: 5 },
          { key: 'monsters', rolls: [3, 2], modifier: 0, total: 2 },
        ],
        order: ['character-0001', 'group-0001'],
      } as unknown as GameEvent;
      const player = redactForPlayers(
        [tied],
        ['Initiative (side): party 5, monsters 2. Order: …'],
        memberTest([]),
      );
      expect(player.events[0]).toEqual({
        ...tied,
        winner: 'party',
        entries: [{ key: 'party', rolls: [5], modifier: 0, total: 5 }, { key: 'monsters' }],
      });
      expect(player.messages[0]).toBe('Initiative (side): party 5. Order: character-0001, group-0001.');
      expect(describeEvents(player.events, ctx())[0]?.detail).toBe('Party rolled 5.');
      expect(describeEvents([tied], ctx())[0]?.detail).toBe(
        'Party rolled 3, then 5. The goblin rolled 3, then 2.',
      );
      // A copy stored before the tie was redacted has no monsters' rolls left to show the tie, and is trimmed too.
      const stored = {
        ...tied,
        entries: [{ key: 'party', rolls: [3, 5], modifier: 0, total: 5 }, { key: 'monsters' }],
      } as unknown as GameEvent;
      const { winner: _winner, ...kept } = player.events[0] as { winner?: string };
      expect(redactForPlayers([stored], [''], memberTest([])).events[0]).toEqual(kept);
    });

    it('keeps a roll-off among members alone in a player’s individual initiative', () => {
      const tiedMembers = [
        { key: 'character-0002', rolls: [4, 5], modifier: 1, total: 5 },
        { key: 'character-0001', rolls: [5, 2], modifier: 0, total: 5 },
      ];
      const members = {
        ...individual,
        entries: [...tiedMembers, { key: 'monster-0001', rolls: [3], modifier: 0, total: 3 }],
        order: ['character-0002', 'character-0001', 'monster-0001'],
      } as unknown as GameEvent;
      const player = redactForPlayers([members], [''], memberTest([]));
      expect(describeEvents(player.events, ctx())[0]?.detail).toBe(
        'Brenna rolled 4 +1 = 5, then 5 in the roll-off. Flarg rolled 5, then 2 in the roll-off.',
      );
      // When a monster had the same total, the roll-off was against it too, and both members keep their first roll.
      const three = {
        ...members,
        entries: [...tiedMembers, { key: 'monster-0001', rolls: [5, 1], modifier: 0, total: 5 }],
      } as unknown as GameEvent;
      expect(describeEvents(redactForPlayers([three], [''], memberTest([])).events, ctx())[0]?.detail).toBe(
        'Brenna rolled 4 +1 = 5. Flarg rolled 5.',
      );
    });

    it('trims a stored player’s copy of individual initiative whose monsters’ totals are already gone', () => {
      // A copy redacted before the tie rule kept Brenna's roll-off, and no other member has her total.
      const stored = {
        ...individual,
        entries: [
          { key: 'character-0002', rolls: [4, 5], modifier: 1, total: 5 },
          { key: 'monster-0001' },
          { key: 'character-0001', rolls: [3], modifier: 0, total: 3 },
        ],
      } as unknown as GameEvent;
      const player = redactForPlayers([stored], ['old line'], memberTest([]));
      expect(describeEvents(player.events, ctx())[0]?.detail).toBe('Brenna rolled 4 +1 = 5. Flarg rolled 3.');
      expect(player.messages[0]).toBe(
        'Initiative (individual): character-0002 5, character-0001 3. Order: character-0002, monster-0001, character-0001.',
      );
    });

    it('leaves an initiative roll with no monster entries as it is', () => {
      const party = { ...side, entries: [{ key: 'party', rolls: [2], modifier: 0, total: 2 }] } as GameEvent;
      expect(redactForPlayers([party], ['line'], memberTest([])).events[0]).toBe(party);
    });
  });

  describe('a turning attempt', () => {
    const turn = {
      event_type: 'undead_turned',
      code: 'magic.turning.turned',
      visibility: 'player',
      caster_id: 'character-0001',
      roll: 9,
      hd_pool: 4,
      types: [
        {
          template_id: 'skeleton',
          family_id: 'skeleton',
          group_ids: ['group-0001'],
          column: '1',
          outcome: 'turn',
          threshold: 7,
        },
        {
          template_id: 'ghoul',
          family_id: 'ghoul',
          group_ids: ['group-0002'],
          column: null,
          outcome: 'fail',
          threshold: null,
        },
      ],
      affected_ids: [],
    } as unknown as GameEvent;
    /** The view's groups, as the players saw them. */
    const turningContext = () => {
      const ctx = context();
      ctx.groups['group-0001'] = { label: 'skeleton', labelPlural: 'skeletons', count: 2, size: 2 };
      ctx.groups['group-0002'] = { label: 'ghoul', labelPlural: 'ghouls', count: 1, size: 1 };
      return ctx;
    };

    it('leaves the template, the turning table’s column, and the roll needed out of every kind, and keeps what the players saw and its outcome', () => {
      const player = redactForPlayers([turn], ['x'], memberTest([]));
      const kinds = (player.events[0] as unknown as { types: object[] }).types;
      for (const kind of kinds) {
        expect(kind).not.toHaveProperty('template_id');
        expect(kind).not.toHaveProperty('column');
        expect(kind).not.toHaveProperty('threshold');
      }
      expect(kinds[0]).toMatchObject({ family_id: 'skeleton', group_ids: ['group-0001'], outcome: 'turn' });
      expect(player.messages).toEqual([
        'character-0001 presents the holy symbol (rolled 9, 4 HD affected): the undead are turned.',
      ]);
      // The referee's copy is unchanged.
      expect(turn).toMatchObject({
        types: [
          { template_id: 'skeleton', column: '1', threshold: 7 },
          { template_id: 'ghoul', column: null },
        ],
      });
    });

    it('reads the cleric’s roll and each outcome to a player, and the number needed to the referee', () => {
      const player = redactForPlayers([turn], ['x'], memberTest([]));
      expect(describeEvents(player.events, turningContext())[0]?.detail).toBe(
        'Rolled 9 on 2d6. Affected up to 4 Hit Dice. Skeleton: turned; Ghoul: not turned.',
      );
      expect(describeEvents([turn], turningContext())[0]?.detail).toBe(
        'Rolled 9 on 2d6. Affected up to 4 Hit Dice. Skeleton: turned, needed 7; Ghoul: not turned.',
      );
    });

    it('names a kind by the label the players saw for its group, even when the template is a disguise', () => {
      const disguised = {
        ...turn,
        types: [
          {
            template_id: 'drowned_prior',
            family_id: 'skeleton',
            group_ids: ['group-0001'],
            column: '1',
            outcome: 'turn',
            threshold: 7,
          },
        ],
      } as unknown as GameEvent;
      const player = redactForPlayers([disguised], ['x'], memberTest([]));
      expect(describeEvents(player.events, turningContext())[0]?.detail).toBe(
        'Rolled 9 on 2d6. Affected up to 4 Hit Dice. Skeleton: turned.',
      );
    });

    it('falls back to the family, and for an event from an older engine to a built-in template', () => {
      const types = (entry: Record<string, unknown>) =>
        ({
          ...turn,
          types: [{ outcome: 'turn', column: null, threshold: null, ...entry }],
        }) as unknown as GameEvent;
      // The group has left the view, so the family says what the players saw.
      expect(
        describeEvents([types({ family_id: 'ghoul', group_ids: ['group-0009'] })], context())[0]?.detail,
      ).toContain('Ghoul: turned');
      // An event stored before osrlib 2.16.0 has only the template, and a built-in one names the kind.
      expect(describeEvents([types({ template_id: 'skeleton' })], context())[0]?.detail).toContain(
        'Skeleton: turned',
      );
      // A template of the adventure's own never names the kind.
      expect(describeEvents([types({ template_id: 'drowned_prior' })], context())[0]?.detail).toContain(
        'Undead: turned',
      );
    });
  });

  describe('a level drain', () => {
    const drain = (target: string, extra: Record<string, unknown> = {}) =>
      ({
        event_type: 'level_drained',
        code: 'combat.drain.slain',
        visibility: 'player',
        target_id: target,
        levels_lost: 1,
        xp_after: null,
        spawn_consequence: 'Rises as a wight in a day.',
        ...extra,
      }) as unknown as GameEvent;

    it('leaves the spawn consequence out of a drain of a member or a monster, and keeps it for the referee', () => {
      for (const target of ['character-0001', 'monster-0001']) {
        const event = drain(target);
        const player = redactForPlayers([event], ['bxapi line'], memberTest(['character-0001']));
        expect(player.events[0]).not.toHaveProperty('spawn_consequence');
        expect(event).toMatchObject({ spawn_consequence: 'Rises as a wight in a day.' });
        expect(describeEvents(player.events, context())[0]?.detail).toBeUndefined();
        expect(describeEvents([event], context())[0]?.detail).toBe('Rises as a wight in a day.');
      }
    });

    it('still leaves a drained monster’s new level and hit points out', () => {
      const event = drain('monster-0001', { new_level: 2, hp_lost: 4 });
      const [player] = redactForPlayers([event], ['x'], memberTest(['character-0001'])).events;
      expect(player).not.toHaveProperty('new_level');
      expect(player).not.toHaveProperty('hp_lost');
    });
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

describe('a player’s copy of a trap event', () => {
  const trap = (fields: Record<string, unknown>) =>
    ({
      event_type: 'trap',
      code: 'exploration.trap.sprung',
      visibility: 'player',
      character_id: 'character-0001',
      direction: null,
      ...fields,
    }) as unknown as GameEvent;
  const treasure = trap({ trap_ref: 'priory:1:iron_chest', feature_id: 'feature:3f2a', area_handle: null });
  const room = trap({ trap_ref: 'hollow:1:pit_room', feature_id: null, area_handle: 'area:7c1d' });

  it('has no authored ID for a treasure trap or a room trap, and keeps the handles that stand in for it', () => {
    const messages = [
      'A trap springs (priory:1:iron_chest) on character-0001!',
      'A trap springs (hollow:1:pit_room) on character-0001!',
    ];
    const player = redactForPlayers([treasure, room], messages, memberTest([]));
    expect(player.events[0]).not.toHaveProperty('trap_ref');
    expect(player.events[0]).toHaveProperty('feature_id', 'feature:3f2a');
    expect(player.events[1]).not.toHaveProperty('trap_ref');
    expect(player.events[1]).toHaveProperty('area_handle', 'area:7c1d');
    expect(player.messages).toEqual([
      'A trap springs on character-0001!',
      'A trap springs on character-0001!',
    ]);
    expect(treasure).toHaveProperty('trap_ref', 'priory:1:iron_chest');
    expect(room).toHaveProperty('trap_ref', 'hollow:1:pit_room');
  });

  it('words each code without the reference', () => {
    const word = (code: string, fields: Record<string, unknown> = {}) =>
      redactForPlayers(
        [trap({ code, trap_ref: 'priory:1:iron_chest', feature_id: 'feature:3f2a', ...fields })],
        ['x'],
        memberTest([]),
      ).messages[0];
    expect(word('exploration.trap.safe')).toBe('The known trap does not go off.');
    expect(word('exploration.trap.found', { direction: 'north' })).toBe(
      'character-0001 finds a trap beyond the north door.',
    );
    expect(word('exploration.trap.removed')).toBe('character-0001 removes the trap.');
    expect(word('exploration.trap.removal_failed', { character_id: null })).toBe(
      'The party fails to remove the trap.',
    );
  });

  it('names no area the view does not name, and names the room by its handle once the view does', () => {
    const lines = (events: GameEvent[]) =>
      describeEvents(events, context()).map((line) => [line.text, line.detail, line.refereeDetail]);
    const [playerTreasure, playerRoom] = redactForPlayers([treasure, room], ['', ''], memberTest([])).events;
    if (playerTreasure === undefined || playerRoom === undefined) throw new Error('no events');
    expect(lines([playerTreasure])).toEqual([['A trap springs on Flarg.', undefined, undefined]]);
    expect(lines([playerRoom])).toEqual([['A trap springs on Flarg.', undefined, undefined]]);
    // The view lists the area under its handle, once the party has entered it.
    const named = context();
    named.areas['area:7c1d'] = 'The sunken hall';
    expect(describeEvents([playerRoom], named)[0]?.detail).toBe('Trap: The sunken hall.');
    // The referee's copy and an event from before osrlib 2.16.0 name the area by the reference.
    const old = trap({ trap_ref: 'hollow:1:pit_room', feature_id: null });
    const byReference = context();
    byReference.areas['hollow:1:pit_room'] = 'The sunken hall';
    expect(describeEvents([room], byReference)[0]?.detail).toBe('Trap: The sunken hall.');
    expect(describeEvents([old], byReference)[0]?.detail).toBe('Trap: The sunken hall.');
  });
});

describe('the events of osrlib 2.15.0 that the party causes', () => {
  // None of these carries a monster's number or a referee's secret. Each holds only what the player view already
  // shows every player: a member's purse and load, the referee's carrying-treasure judgment (in
  // `MemberView.encumbrance`), and the name, class, and level of a member who joined.
  const events = [
    {
      event_type: 'coins_exchanged',
      code: 'town.coins.exchanged',
      visibility: 'player',
      character_id: 'character-0001',
      given: { gp: 13 },
      received: { pp: 2, gp: 3 },
    },
    {
      event_type: 'carrying_treasure_set',
      code: 'session.encumbrance.carrying_treasure',
      visibility: 'player',
      character_id: 'character-0001',
      carrying: true,
    },
    {
      event_type: 'member_added',
      code: 'session.member.added',
      visibility: 'player',
      character_id: 'character-0002',
      name: 'Tomas',
      class_id: 'cleric',
      level: 1,
    },
  ] as unknown as GameEvent[];

  it("reach a player as they are, with bxapi's line", () => {
    const lines = events.map((_event, index) => `line ${index}`);
    const redacted = redactForPlayers(events, lines, memberTest(['character-0001', 'character-0002']));
    expect(redacted.events).toEqual(events);
    expect(redacted.messages).toEqual(lines);
  });
});

describe('a player’s copy of a search', () => {
  const search = (code: string, fields: Record<string, unknown>) =>
    ({
      event_type: 'search_completed',
      code,
      visibility: 'player',
      character_id: 'character-0001',
      kind: 'room_traps',
      feature_ids: [],
      ...fields,
    }) as unknown as GameEvent;
  const found = search('exploration.search.found', {
    found: ['room_trap:pit_room:north', 'secret_door:east', 'construction:rope_bridge'],
    finds: [
      { kind: 'room_trap', direction: 'north', area_handle: 'area:7c1d', feature_id: null },
      { kind: 'secret_door', direction: 'east', area_handle: null, feature_id: null },
      { kind: 'construction', direction: null, area_handle: null, feature_id: 'feature:91ab' },
    ],
  });
  const nothing = search('exploration.search.nothing', { found: [], finds: [] });

  it('has no list of authored IDs, and keeps the finds that stand in for it', () => {
    const player = redactForPlayers([found, nothing], ['x', 'y'], memberTest([]));
    for (const event of player.events) expect(event).not.toHaveProperty('found');
    expect(player.events[0]).toHaveProperty('finds');
    expect(player.messages).toEqual([
      'character-0001 searches (room_traps) and finds: room_trap:north, secret_door:east, construction.',
      'character-0001 searches (room_traps) and finds nothing.',
    ]);
    expect(found).toHaveProperty('found');
  });

  it('reads a find by its kind, its door, and the area the view names by handle', () => {
    const player = redactForPlayers([found], ['x'], memberTest([])).events;
    const text = (events: GameEvent[], ctx = context()) => describeEvents(events, ctx)[0]?.text;
    expect(text(player)).toBe(
      'Flarg searches for room traps and finds a trap beyond the north side, a secret door to the east, and a construction trick.',
    );
    const named = context();
    named.areas['area:7c1d'] = 'The sunken hall';
    expect(text(player, named)).toContain('a trap in the sunken hall beyond the north side');
    // The referee's copy has both lists and reads the same, and an event stored before osrlib 2.16.0 has `found`.
    const old = search('exploration.search.found', {
      found: ['room_trap:pit_room:north', 'secret_door:east'],
    });
    named.areas.pit_room = 'The pit room';
    expect(text([old], named)).toBe(
      'Flarg searches for room traps and finds a trap in the pit room beyond the north side and a secret door to the east.',
    );
  });

  it('says a search found something even when no list says what', () => {
    const bare = search('exploration.search.found', {});
    expect(describeEvents([bare], context())[0]?.text).toBe(
      'Flarg searches for room traps and finds something.',
    );
  });
});

describe('an event type from an engine newer than bxvtt', () => {
  const newer = {
    event_type: 'omen_revealed',
    code: 'adventure.omen.revealed',
    visibility: 'player',
    omen_id: 'bleeding_altar',
    monster_id: 'monster-0001',
    hit_points: 31,
  } as unknown as GameEvent;

  it('keeps only its type, code, and visibility in a player’s copy, with no line from bxapi', () => {
    const player = redactForPlayers(
      [newer],
      ['The bleeding_altar omen wakes monster-0001 (31 hp).'],
      memberTest(['character-0001']),
    );
    expect(player.events).toEqual([
      { event_type: 'omen_revealed', code: 'adventure.omen.revealed', visibility: 'player' },
    ]);
    expect(player.messages).toEqual(['']);
    expect(newer).toHaveProperty('omen_id', 'bleeding_altar');
  });

  it('reads the player’s copy from its code', () => {
    const player = redactForPlayers(
      [newer],
      ['The bleeding_altar omen wakes monster-0001 (31 hp).'],
      memberTest([]),
    );
    const [line] = describeEvents(player.events, context(), { messages: player.messages });
    expect(line?.text).toBe('Adventure omen revealed.');
  });

  it('leaves a known event type that needs nothing left out as it was', () => {
    const known = {
      event_type: 'parley_unanswered',
      code: 'encounter.parley.unanswered',
      visibility: 'player',
      character_id: 'character-0001',
    } as unknown as GameEvent;
    const player = redactForPlayers([known], ['x'], memberTest(['character-0001']));
    expect(player.events[0]).toBe(known);
    expect(player.messages).toEqual(['x']);
  });
});

describe("a player's copy of a report of hit points", () => {
  const report = (target: string, current: number, max: number) =>
    ({
      event_type: 'hit_points_reported',
      code: 'combat.state.hit_points',
      visibility: 'player',
      target_id: target,
      current_hp: current,
      max_hp: max,
    }) as unknown as GameEvent;
  const step = {
    event_type: 'tactical_turn',
    code: 'tactical.turn.started',
    visibility: 'player',
    combatant_id: 'monster-0001',
  } as unknown as GameEvent;

  it("keeps a member's report and leaves out a monster's, with its line, so each line stays with its event", () => {
    const member = report('character-0001', 3, 8);
    const player = redactForPlayers(
      [step, report('monster-0001', 2, 9), member],
      ['Goblin 1 acts.', 'monster-0001 has 2/9 hp.', 'character-0001 has 3/8 hp.'],
      memberTest(['character-0001']),
    );
    expect(player.events).toEqual([step, member]);
    expect(player.messages).toEqual(['Goblin 1 acts.', 'character-0001 has 3/8 hp.']);
  });
});

describe('a player’s copy of what osrlib 2.37 and 2.38 added', () => {
  const nobody = () => false;
  const sample = (event_type: string, fields: object) =>
    ({
      ...EVENT_SAMPLES[event_type]?.base,
      event_type,
      code: '',
      visibility: 'player',
      ...fields,
    }) as GameEvent;

  it('leaves out the authored ID of a use and of a lasting effect', () => {
    expect(redactEvent(sample('feature_used', { use_id: 'ask_about_the_well' }), nobody)).toMatchObject({
      use_id: '',
    });
    expect(redactEvent(sample('lasting_modifier', { modifier_id: 'idol_curse' }), nobody)).toMatchObject({
      modifier_id: '',
    });
  });

  it('leaves out whether a spell lifted a curse from a companion with a hidden sheet', () => {
    const hidden = sample('spell_cast', { manual: true, target_sheet_hidden: true });
    expect(redactEvent(hidden, nobody)).toMatchObject({ manual: false });
    const cast = sample('spell_cast', { manual: true, target_sheet_hidden: false });
    expect(redactEvent(cast, nobody)).toBe(cast);
  });
});

describe('a player’s copy of a feature_used event', () => {
  const used = {
    event_type: 'feature_used',
    code: 'exploration.feature.used',
    visibility: 'player',
    feature_id: 'lever',
    feature_handle: 'feature:7c61',
    dungeon_id: 'sluice',
    level_number: 1,
    area_id: 'wheel_room',
    label: 'Pull the lever',
    narrative: null,
  } as unknown as GameEvent;

  it('blanks the authored ID as the engine’s copy does, and keeps the handle', () => {
    const player = redactForPlayers([used], ['The party acts: Pull the lever.'], memberTest([]));
    expect(player.events[0]).toMatchObject({ feature_id: '', feature_handle: 'feature:7c61' });
    expect(used).toHaveProperty('feature_id', 'lever');
  });
});

describe('intros in a player copy', () => {
  it("empties each group's intro in an opening or a joining group, which an older engine took from the referee's text", () => {
    const started = {
      event_type: 'encounter_started',
      code: 'encounter.started',
      visibility: 'player',
      monster_name: 'robed corpse',
      monster_name_plural: 'robed corpses',
      count: 1,
      distance_feet: 30,
      party_surprised: false,
      monsters_surprised: false,
      group_labels: ['robed corpse'],
      group_labels_plural: ['robed corpses'],
      group_counts: [1],
      group_intros: ['Prior Hadric Vole, who drowned with his treasure.'],
      monster_ids: ['monster-0001'],
      area_ref: null,
    } as unknown as GameEvent;
    expect(redactEvent(started, memberTest([]))).toMatchObject({ group_intros: [''] });
    const joined = {
      event_type: 'encounter_group_joined',
      code: 'encounter.group.joined',
      visibility: 'player',
      group_id: 'group-0002',
      label: 'zombie',
      label_plural: 'zombies',
      count: 2,
      distance_feet: 30,
      monster_ids: [],
      intro: 'Listless corpses.',
    } as unknown as GameEvent;
    expect(redactEvent(joined, memberTest([]))).toMatchObject({ intro: '' });
  });
});
