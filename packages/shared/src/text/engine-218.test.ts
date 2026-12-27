import { describe, expect, it } from 'vitest';
import {
  describeEvent,
  describeEvents,
  describeGameEntry,
  describeRejection,
  emptyContext,
  extendContextWithReferee,
  humanizeMessage,
  type LooseEvent,
  type TextContext,
  describeRoll,
} from './index';

/** Brenna and Tinks, a group of two zombies, one zombie alone, and two goblins. */
function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Brenna' };
  ctx.members['character-0002'] = { name: 'Tinks' };
  ctx.groups['group-0001'] = { label: 'zombie', labelPlural: 'zombies', count: 2, size: 2 };
  ctx.groups['group-0002'] = { label: 'zombie', labelPlural: 'zombies', count: 1, size: 1 };
  ctx.groups['group-0003'] = { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2 };
  ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 1' };
  ctx.monsters['monster-0003'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin 3' };
  ctx.monsters['monster-0009'] = { label: 'manticore', labelPlural: 'manticores' };
  return ctx;
}

const event = (fields: Record<string, unknown>): LooseEvent =>
  ({ visibility: 'player', ...fields }) as unknown as LooseEvent;
const line = (fields: Record<string, unknown>, ctx = context()) => describeEvent(event(fields), ctx).text;
const lines = (events: Array<Record<string, unknown>>, ctx = context()) =>
  describeEvents(events.map(event), ctx).map((l) => l.text);

describe('osrlib 2.18.0 feed lines', () => {
  describe('an attack at range', () => {
    const attack = (fields: Record<string, unknown>) => ({
      event_type: 'attack_rolled',
      code: 'combat.attack.hit',
      attacker_id: 'character-0002',
      defender_id: 'monster-0003',
      attack_name: 'Sling',
      back_stab: false,
      ...fields,
    });

    it('adds "at range" to a shot, a throw, and a monster’s missile, merged with the damage', () => {
      expect(
        lines([
          attack({ missile: true }),
          {
            event_type: 'damage_dealt',
            code: 'combat.damage.dealt',
            target_id: 'monster-0003',
            attacker_id: 'character-0002',
            amount: 3,
            rolls: [],
            keys: [],
          },
        ]),
      ).toEqual(['Tinks hits Goblin 3 with a sling at range for 3 damage.']);
      expect(line(attack({ missile: true, code: 'combat.attack.missed' }))).toBe(
        'Tinks misses Goblin 3 with a sling at range.',
      );
      expect(
        line(
          attack({
            attacker_id: 'monster-0009',
            defender_id: 'character-0001',
            attack_name: 'tail spikes',
            missile: true,
            code: 'combat.attack.missed',
          }),
        ),
      ).toMatch(/misses Brenna .*at range\.$/);
    });

    it('reads a blow, and an event stored before osrlib 2.18.0, without it', () => {
      expect(line(attack({ missile: false, attack_name: 'Sword' }))).toBe(
        'Tinks hits Goblin 3 with a sword.',
      );
      expect(line(attack({ attack_name: 'Sword' }))).toBe('Tinks hits Goblin 3 with a sword.');
    });

    it('names the monster the event says was struck', () => {
      expect(line(attack({ defender_id: 'monster-0001', missile: true }))).toBe(
        'Tinks hits Goblin 1 with a sling at range.',
      );
    });
  });

  it('reads a flask’s second die as the flask’s for the referee, and as plain damage for a player', () => {
    const expired = {
      event_type: 'effect_expired',
      code: 'effects.effect.expired',
      visibility: 'referee',
      kind: 'splash_douse',
      target_ref: 'monster-0001',
    };
    const second = {
      event_type: 'damage_dealt',
      code: 'combat.damage.dealt',
      target_id: 'monster-0001',
      attacker_id: null,
      amount: 4,
      rolls: [],
      keys: ['fire'],
    };
    expect(lines([expired, second])).toEqual([
      "Goblin 1 takes 4 more damage as the flask's liquid drips off.",
    ]);
    expect(lines([second])).toEqual(['Goblin 1 takes 4 damage.']);
    // The effect alone has no line.
    expect(lines([{ ...expired, event_type: 'effect_attached', code: 'effects.effect.attached' }])).toEqual(
      [],
    );
    expect(lines([expired])).toEqual([]);
  });

  describe('initiative with a fixed place', () => {
    const MEMBERS = ['character-0001', 'character-0002'];
    const initiative = (fields: Record<string, unknown>) => ({
      event_type: 'initiative_rolled',
      code: 'combat.initiative.rolled',
      mode: 'side',
      order: ['character-0001', 'character-0002', 'group-0001'],
      entries: [{ key: 'party', rolls: [4], modifier: 0, total: 4 }],
      fixed: [{ key: 'group-0001', place: 'last' }],
      winner: 'party',
      ...fields,
    });

    it('says who won the roll, and names each fixed group by its place', () => {
      const described = describeEvent(
        event(initiative({ order: [...MEMBERS, 'group-0003', 'group-0001'] })),
        context(),
      );
      expect(described.text).toBe("The party wins initiative. The zombies don't roll for initiative.");
      expect(described.detail).toBe('Party rolled 4.');
      // The zombie leads the order without a roll, and the party still won.
      expect(
        line(
          initiative({
            order: ['group-0002', ...MEMBERS, 'group-0003'],
            fixed: [{ key: 'group-0002', place: 'first' }],
          }),
        ),
      ).toBe('The party wins initiative. The zombie comes first in the order without rolling.');
      expect(
        line(
          initiative({
            order: ['group-0002', ...MEMBERS, 'group-0003', 'group-0001'],
            fixed: [
              { key: 'group-0001', place: 'last' },
              { key: 'group-0002', place: 'first' },
            ],
          }),
        ),
      ).toBe(
        "The party wins initiative. The zombie comes first in the order without rolling. The zombies don't roll for initiative.",
      );
    });

    it('names only the groups that rolled as the winners', () => {
      for (const mode of ['side', 'individual']) {
        const won = (order: string[], fixed: { key: string; place: string }[] = []) =>
          line(
            initiative({
              mode,
              order,
              fixed,
              entries: [],
              winner: mode === 'side' ? 'monsters' : undefined,
            }),
          );
        expect(won(['group-0003', ...MEMBERS])).toBe('The goblins win initiative.');
        expect(won(['group-0002', 'character-0001'])).toBe('The zombie wins initiative.');
        expect(won(['group-0002', 'character-0001', 'group-0003'])).toBe(
          'The zombie and the goblins win initiative.',
        );
        expect(
          won(['group-0003', 'character-0001', 'group-0001'], [{ key: 'group-0001', place: 'last' }]),
        ).toBe("The goblins win initiative. The zombies don't roll for initiative.");
        expect(
          won(['group-0002', 'group-0003', 'character-0001'], [{ key: 'group-0002', place: 'first' }]),
        ).toBe('The goblins win initiative. The zombie comes first in the order without rolling.');
      }
      // The referee's copy has the monsters' roll, which is the goblins'.
      expect(
        describeEvent(
          event(
            initiative({
              order: ['group-0003', 'character-0001', 'group-0001'],
              entries: [
                { key: 'party', rolls: [2], modifier: 0, total: 2 },
                { key: 'monsters', rolls: [5], modifier: 0, total: 5 },
              ],
            }),
          ),
          context(),
        ).detail,
      ).toBe('Party rolled 2. The goblins rolled 5.');
    });

    it('names no winner when a side has nobody who rolled', () => {
      for (const mode of ['side', 'individual']) {
        // Zombies alone: the party's roll beats nobody.
        const zombies = event(initiative({ mode }));
        expect(describeEvent(zombies, context()).text).toBe("The zombies don't roll for initiative.");
        expect(describeRoll(zombies, context())?.badge).toBeUndefined();
        // Nobody in the party could act, so the goblins rolled alone, and there is nothing to say.
        const goblins = event(initiative({ mode, order: ['group-0003'], entries: [], fixed: [] }));
        expect(describeEvents([goblins], context())).toEqual([]);
        expect(describeRoll(goblins, context())?.badge).toBeUndefined();
        // Nobody rolled at all.
        const nobody = event(initiative({ mode, order: ['group-0001'], entries: [] }));
        expect(describeEvent(nobody, context()).text).toBe("The zombies don't roll for initiative.");
        expect(describeRoll(nobody, context())).toBeNull();
      }
    });

    it('names the creatures with a fixed place on a grid by their own IDs', () => {
      const ctx = context();
      ctx.monsters['monster-0011'] = { label: 'zombie', tableName: 'Zombie 1', groupId: 'group-0001' };
      ctx.monsters['monster-0012'] = { label: 'zombie', tableName: 'Zombie 2', groupId: 'group-0001' };
      ctx.monsters['monster-0013'] = { label: 'goblin', tableName: 'Goblin 1', groupId: 'group-0003' };
      const zombie = (id: string) => ({ key: id, place: 'last' });
      const grid = (fields: Record<string, unknown>) =>
        describeEvent(
          event(initiative({ event_type: 'tactical_initiative_rolled', unseen: [], ...fields })),
          ctx,
        ).text;
      expect(
        grid({
          winner: 'monsters',
          order: ['monster-0013', 'character-0001', 'monster-0011', 'monster-0012'],
          fixed: [zombie('monster-0011'), zombie('monster-0012')],
        }),
      ).toBe("The goblins win initiative. Zombie 1 and Zombie 2 don't roll for initiative.");
      expect(
        grid({
          order: ['character-0001', 'monster-0013', 'monster-0011'],
          fixed: [zombie('monster-0011')],
        }),
      ).toBe("The party wins initiative. Zombie 1 doesn't roll for initiative.");
      expect(grid({ order: ['character-0001', 'monster-0011'], fixed: [zombie('monster-0011')] })).toBe(
        "Zombie 1 doesn't roll for initiative.",
      );
    });

    it('tells two groups of one creature each apart by the creatures’ names', () => {
      const ctx = context();
      ctx.groups = {
        'group-0004': { label: 'goblin', labelPlural: 'goblins', count: 1, size: 1 },
        'group-0005': { label: 'goblin', labelPlural: 'goblins', count: 1, size: 1 },
      };
      ctx.monsters = {
        'monster-0021': { label: 'goblin', tableName: 'Goblin 1', groupId: 'group-0004' },
        'monster-0022': { label: 'goblin', tableName: 'Goblin 2', groupId: 'group-0005' },
      };
      const roll = event(
        initiative({
          mode: 'individual',
          winner: undefined,
          order: ['group-0005', 'group-0004', 'character-0001'],
          fixed: [],
          entries: [
            { key: 'group-0004', rolls: [3], modifier: 0, total: 3 },
            { key: 'group-0005', rolls: [4], modifier: 0, total: 4 },
          ],
        }),
      );
      expect(describeEvent(roll, ctx)).toMatchObject({
        text: 'Goblin 2 and Goblin 1 win initiative.',
        detail: 'Goblin 2 rolled 4. Goblin 1 rolled 3.',
      });
      expect(describeRoll(roll, ctx)?.label).toBe('Initiative against Goblin 2 and Goblin 1');
      // On a grid, the event lists the creatures.
      const grid = event(
        initiative({
          event_type: 'tactical_initiative_rolled',
          order: ['character-0001', 'monster-0021', 'monster-0022'],
          entries: [
            { key: 'party', rolls: [4], modifier: 0, total: 4 },
            { key: 'monsters', rolls: [2], modifier: 0, total: 2 },
          ],
          fixed: [],
          unseen: [],
        }),
      );
      expect(describeRoll(grid, ctx)?.label).toBe('Initiative against Goblin 1 and Goblin 2');
      // One goblin alone needs no number.
      delete ctx.groups['group-0005'];
      expect(describeRoll(grid, ctx)?.label).toBe('Initiative against the goblin');
    });

    describe('with two groups that read alike', () => {
      const pair = (first: { count: number; size: number }, second = first) => {
        const ctx = context();
        ctx.groups = {
          'group-0004': { label: 'goblin', labelPlural: 'goblins', ...first },
          'group-0005': { label: 'goblin', labelPlural: 'goblins', ...second },
        };
        ctx.monsters = {
          'monster-0021': { label: 'goblin', tableName: 'Goblin 1', groupId: 'group-0004' },
          'monster-0022': { label: 'goblin', tableName: 'Goblin 2', groupId: 'group-0004' },
          'monster-0023': { label: 'goblin', tableName: 'Goblin 3', groupId: 'group-0005' },
        };
        return ctx;
      };
      const roll = event(
        initiative({
          mode: 'individual',
          winner: undefined,
          order: ['group-0005', 'group-0004', 'character-0001'],
          fixed: [],
          entries: [
            { key: 'group-0004', rolls: [3], modifier: 0, total: 3 },
            { key: 'group-0005', rolls: [4], modifier: 0, total: 4 },
          ],
        }),
      );

      it.each([
        ['groups of several', { count: 2, size: 2 }, { count: 2, size: 2 }],
        ['a survivor and a lone goblin', { count: 1, size: 2 }, { count: 1, size: 1 }],
      ])('numbers the groups (%s)', (_name, first, second) => {
        const ctx = pair(first, second);
        expect(describeEvent(roll, ctx)).toMatchObject({
          text: 'The second group of goblins and the first group of goblins win initiative.',
          detail: 'The second group of goblins rolled 4. The first group of goblins rolled 3.',
        });
        expect(describeRoll(roll, ctx)?.label).toBe(
          'Initiative against the second group of goblins and the first group of goblins',
        );
      });

      it('gives each group the same number in every roll, by its place in the encounter', () => {
        const ctx = pair({ count: 2, size: 2 });
        ctx.groups = {
          'group-0006': { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2 },
          'group-0001': { label: 'zombie', labelPlural: 'zombies', count: 2, size: 2 },
          'group-0002': { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2, fled: true },
          ...ctx.groups,
        };
        const entry = (id: string, total: number) => ({ key: id, rolls: [total], modifier: 0, total });
        const detail = (...entries: { key: string }[]) =>
          describeEvent(
            event(
              initiative({
                mode: 'individual',
                winner: undefined,
                order: entries.map(({ key }) => key),
                fixed: [],
                entries,
              }),
            ),
            ctx,
          ).detail;
        // The first group has fled, and rolls no more.
        expect(detail(entry('group-0004', 3), entry('group-0005', 4), entry('group-0006', 5))).toBe(
          'The second group of goblins rolled 3. The third group of goblins rolled 4. The fourth group of goblins rolled 5.',
        );
        expect(detail(entry('group-0006', 3), entry('group-0005', 4))).toBe(
          'The fourth group of goblins rolled 3. The third group of goblins rolled 4.',
        );
        // Pairs and lone goblins share the count, so no two groups have one number.
        for (const id of ['group-0002', 'group-0005'])
          ctx.groups[id] = { label: 'goblin', labelPlural: 'goblins', count: 1, size: 2 };
        expect(
          detail(
            entry('group-0002', 3),
            entry('group-0004', 4),
            entry('group-0005', 5),
            entry('group-0006', 6),
          ),
        ).toBe(
          'The first group of goblins rolled 3. The second group of goblins rolled 4. The third group of goblins rolled 5. The fourth group of goblins rolled 6.',
        );
      });

      it('credits no slain goblin with its group’s roll', () => {
        const ctx = pair({ count: 0, size: 1 }, { count: 1, size: 1 });
        delete ctx.monsters['monster-0022'];
        expect(describeEvent(roll, ctx).detail).toBe(
          'The second group of goblins rolled 4. The first group of goblins rolled 3.',
        );
      });

      it('leaves a group of several and a lone goblin as they read', () => {
        expect(describeEvent(roll, pair({ count: 2, size: 2 }, { count: 1, size: 1 })).detail).toBe(
          'The goblin rolled 4. The goblins rolled 3.',
        );
      });

      it('numbers the groups that don’t roll', () => {
        const fixed = (places: string[]) =>
          line(
            initiative({
              order: [...MEMBERS, 'group-0004', 'group-0005'],
              fixed: places.map((place, index) => ({ key: `group-000${index + 4}`, place })),
            }),
            pair({ count: 2, size: 2 }),
          );
        expect(fixed(['last', 'last'])).toBe(
          "The first group of goblins and the second group of goblins don't roll for initiative.",
        );
        expect(fixed(['first', 'last'])).toBe(
          "The first group of goblins comes first in the order without rolling. The second group of goblins doesn't roll for initiative.",
        );
      });
    });

    it('reads an event stored before osrlib 2.18.0', () => {
      expect(line(initiative({ fixed: undefined }))).toBe('The party wins initiative.');
    });
  });

  describe('doors', () => {
    const door = (code: string, fields: Record<string, unknown> = {}) => ({
      event_type: 'door',
      code,
      x: 2,
      y: 19,
      direction: 'north',
      character_id: 'character-0002',
      ...fields,
    });

    const knock = {
      event_type: 'spell_cast',
      code: 'magic.cast.cast',
      caster_id: 'character-0002',
      spell_id: 'knock',
      mode: 'cast',
      reversed: false,
      target_ids: ['door:priory:1:2,19:north'],
      manual: false,
    };

    it('words each new door code', () => {
      expect(line(door('exploration.door.pick_failed'))).toBe(
        'Tinks fails to pick the lock on the door to the north.',
      );
      expect(line(door('exploration.door.knocked'))).toBe('The door to the north swings open.');
      expect(line(door('exploration.door.held'))).toBe('Magic holds the door to the north shut.');
      expect(line(door('exploration.door.hold_broken'))).toBe(
        'Tinks breaks the hold and forces the door to the north open.',
      );
      expect(line(door('exploration.door.hold_ended', { dungeon_id: 'priory', level_number: 1 }))).toBe(
        'The magic holding a door shut ends.',
      );
      expect(line(door('exploration.door.wizard_locked'))).toBe('A wizard lock seals the door to the north.');
      expect(line(door('exploration.door.wizard_lock_passed'))).toBe(
        'Tinks passes the wizard lock on the door to the north.',
      );
      expect(line(door('exploration.door.wizard_lock_dispelled'))).toBe(
        'Dispel magic ends the wizard lock on a door.',
      );
    });

    it('names only the caster on the cast line before the door line, never the door’s reference', () => {
      const cast = {
        event_type: 'spell_cast',
        code: 'magic.cast.cast',
        caster_id: 'character-0002',
        spell_id: 'hold_portal',
        mode: 'cast',
        reversed: false,
        target_ids: ['door:priory:1:2,19:north'],
        manual: false,
      };
      const ctx = context();
      ctx.spells.hold_portal = 'Hold Portal';
      expect(lines([cast, door('exploration.door.held')], ctx)).toEqual([
        'Tinks casts Hold Portal.',
        'Magic holds the door to the north shut.',
      ]);
    });

    it('names only the caster when a gate’s toll comes between the cast and the door line', () => {
      const ctx = context();
      ctx.spells.knock = 'Knock';
      const toll = {
        event_type: 'item_consumed',
        code: 'exploration.item.consumed',
        character_id: 'character-0002',
        item_id: 'iron_key',
        item_names: { iron_key: 'iron key' },
      };
      const text = lines([knock, toll, door('exploration.door.knocked')], ctx);
      expect(text[0]).toBe('Tinks casts Knock.');
      expect(text.at(-1)).toBe('The door to the north swings open.');
      for (const one of text) expect(one).not.toContain('door:');
    });

    it('calls a door target the door when no door line follows the cast', () => {
      const ctx = context();
      ctx.spells.knock = 'Knock';
      expect(lines([knock], ctx)).toEqual(['Tinks casts Knock at the door.']);
      expect(
        lines([{ ...knock, target_ids: ['door:priory:1:2,19:north', 'door:priory:1:2,19:east'] }], ctx),
      ).toEqual(['Tinks casts Knock at 2 doors.']);
    });

    it('words a door or cell reference in an engine message that a line falls back to', () => {
      expect(humanizeMessage('Tinks targets door:priory:1:2,19:north.', context())).toBe(
        'Tinks targets the door.',
      );
      expect(humanizeMessage('Tinks searches cell:priory:1:2,3:secret_doors.', context())).toBe(
        'Tinks searches.',
      );
      expect(humanizeMessage('Tinks casts Light at cell:priory:1:2,3.', context())).toBe(
        'Tinks casts Light.',
      );
      expect(
        humanizeMessage(
          'Tinks targets door:priory:1:2,19:north, cell:priory:1:2,3, and portal:priory:1:2,4.',
          context(),
        ),
      ).toBe('Tinks targets the door.');
      expect(
        humanizeMessage('Tinks targets cell:priory:1:2,3 and door:priory:1:2,19:north.', context()),
      ).toBe('Tinks targets the door.');
    });

    it('never shows a reference of a kind the text doesn’t know', () => {
      const ctx = context();
      ctx.spells.knock = 'Knock';
      expect(lines([{ ...knock, target_ids: ['portal:priory:1:2,19'] }], ctx)).toEqual([
        'Tinks casts Knock.',
      ]);
      expect(lines([{ ...knock, target_ids: ['cell:priory:1:2,3'] }], ctx)).toEqual(['Tinks casts Knock.']);
    });

    it('drops an unnamed target from a list and keeps the sentence whole', () => {
      const ctx = context();
      ctx.spells.knock = 'Knock';
      const cast = (target_ids: string[]) => lines([{ ...knock, target_ids }], ctx);
      expect(cast(['door:priory:1:2,19:north', 'cell:priory:1:2,3'])).toEqual([
        'Tinks casts Knock at the door.',
      ]);
      expect(cast(['cell:priory:1:2,3', 'monster-0003', 'portal:priory:1:2,4'])).toEqual([
        'Tinks casts Knock at Goblin 3.',
      ]);
      const selected = (target_ids: string[]) =>
        line({ event_type: 'targets_selected', code: 'magic.targets.selected', mode: 'single', target_ids });
      expect(selected(['monster-0003', 'cell:priory:1:2,3'])).toBe('The spell reaches Goblin 3.');
      expect(selected(['cell:priory:1:2,3'])).toBe('The spell reaches its target.');
      expect(selected(['cell:priory:1:2,3', 'portal:priory:1:2,4'])).toBe('The spell reaches its targets.');
    });

    it('leaves an unnamed place out of an effect line', () => {
      const effect = (target_ref: string) =>
        line({
          event_type: 'effect_attached',
          code: 'effects.effect.attached',
          kind: 'light',
          target_ref,
          expires_round: null,
        });
      expect(effect('portal:priory:1:2,4')).toBe('A light effect begins.');
    });

    it('words the referee’s holds and wizard locks as the referee’s', () => {
      const referee = { visibility: 'referee', character_id: null };
      expect(line(door('exploration.door.held', referee))).toBe('The referee holds a door shut by magic.');
      expect(line(door('exploration.door.wizard_locked', referee))).toBe(
        'The referee seals a door with a wizard lock.',
      );
      expect(line(door('exploration.door.wizard_lock_lifted', referee))).toBe(
        'The referee lifts the wizard lock on a door.',
      );
    });
  });

  it('words a trap found beyond a side as the side, which can be an opening', () => {
    expect(
      line({
        event_type: 'trap',
        code: 'exploration.trap.found',
        character_id: 'character-0002',
        direction: 'east',
      }),
    ).toBe('Tinks finds a trap beyond the east side.');
  });

  describe('a search', () => {
    const search = (finds: Array<Record<string, unknown>>) => ({
      event_type: 'search_completed',
      code: 'exploration.search.found',
      character_id: 'character-0002',
      kind: 'secret_doors',
      finds,
    });

    it('finds hidden treasure and hidden ways', () => {
      expect(line(search([{ kind: 'treasure_cache', feature_id: 'feature:1a2b' }]))).toBe(
        'Tinks searches for secret doors and finds hidden treasure.',
      );
      expect(
        line(
          search([
            { kind: 'secret_door', direction: 'north' },
            { kind: 'treasure_cache', feature_id: 'x' },
          ]),
        ),
      ).toBe('Tinks searches for secret doors and finds a secret door to the north and hidden treasure.');
      const way = (transition_kind: string | null, direction: string | null = null) =>
        line(search([{ kind: 'transition', transition_kind, direction }]));
      expect(way('stairs_down')).toBe('Tinks searches for secret doors and finds hidden stairs down.');
      expect(way('stairs_up')).toContain('finds hidden stairs up.');
      expect(way('trapdoor')).toContain('finds a hidden trapdoor.');
      expect(way('chute')).toContain('finds a hidden chute.');
      expect(way('passage', 'east')).toContain('finds a hidden passage to the east.');
      expect(way(null)).toContain('finds a hidden way.');
    });

    it('writes a room trap’s side as a side, which can be an opening', () => {
      expect(line({ ...search([{ kind: 'room_trap', direction: 'east' }]), kind: 'room_traps' })).toBe(
        'Tinks searches for room traps and finds a trap beyond the east side.',
      );
    });
  });

  describe('speakers (mmacy/bxvtt#108)', () => {
    it('attributes a quest’s narrative to its speaker with the speaker as written and no added quotation marks', () => {
      expect(
        line({
          event_type: 'quest_activated',
          code: 'session.quest.activated',
          quest_id: 'silence_the_bell',
          name: 'Silence the bell',
          narrative: 'The bell has rung for three nights.',
          speaker: 'Sister Halda',
        }),
      ).toBe('New quest: Silence the bell. From Sister Halda: The bell has rung for three nights.');
      expect(
        line({
          event_type: 'quest_completed',
          code: 'session.quest.completed',
          quest_id: 'q',
          name: 'Silence the bell',
          narrative: '“It is quiet at last.”',
          speaker: 'the abbot',
        }),
      ).toBe('Quest complete: Silence the bell. From the abbot: “It is quiet at last.”');
    });

    it('leaves the line as it was with no speaker or no narrative', () => {
      const quest = {
        event_type: 'quest_activated',
        code: 'session.quest.activated',
        quest_id: 'q',
        name: 'Silence the bell',
      };
      expect(line({ ...quest, narrative: 'The bell rings.' })).toBe(
        'New quest: Silence the bell. The bell rings.',
      );
      expect(line({ ...quest, speaker: 'Sister Halda', narrative: null })).toBe(
        'New quest: Silence the bell.',
      );
    });

    it('attributes a journal entry and a trigger’s text', () => {
      const journal = { event_type: 'journal_entry_added', code: 'session.journal.entry_added', rounds: 0 };
      expect(line({ ...journal, text: 'Meet me at the ferry.', speaker: 'Sister Halda' })).toBe(
        'Journal entry: From Sister Halda: Meet me at the ferry.',
      );
      expect(line({ ...journal, text: 'Meet me at the ferry.', speaker: null })).toBe(
        'Journal entry: Meet me at the ferry.',
      );
      expect(
        line({
          event_type: 'trigger_fired',
          code: 'session.trigger.fired',
          visibility: 'referee',
          trigger_id: 'sentinel_wakes',
          name: 'The sentinel wakes',
          speaker: 'the bronze sentinel',
          narrative: 'Who walks here?',
        }),
      ).toBe('Trigger fired: The sentinel wakes. From the bronze sentinel: Who walks here?');
    });
  });

  it('tells an unanswered parley in one line, with no lead before it (S-1)', () => {
    const entry = {
      command_type: 'parley',
      actor_id: 'character-0001',
      events: [
        event({
          event_type: 'parley_unanswered',
          code: 'encounter.parley.unanswered',
          character_id: 'character-0001',
        }),
      ],
    };
    expect(describeGameEntry(entry, context()).map((l) => l.text)).toEqual([
      "Brenna talks to the zombies, the zombie, and the goblins, who won't listen.",
    ]);
  });

  it('words a parley that the monsters don’t answer, a referee’s placement, and a payment with change', () => {
    expect(
      line({
        event_type: 'parley_unanswered',
        code: 'encounter.parley.unanswered',
        character_id: 'character-0001',
      }),
    ).toBe("Brenna talks to the zombies, the zombie, and the goblins, who won't listen.");
    expect(
      line({ event_type: 'party_moved', code: 'exploration.party.placed', x: 1, y: 1, facing: 'east' }),
    ).toBe('The referee places the party, facing east.');
    const paid = {
      event_type: 'items_removed',
      code: 'session.items.removed',
      character_id: 'character-0001',
      item_ids: [],
      coins_gp_value: 1,
      coins: { pp: 0, gp: 1, ep: 0, sp: 0, cp: 0 },
    };
    expect(line({ ...paid, change: { pp: 0, gp: 0, ep: 1, sp: 0, cp: 0 } })).toBe(
      'Brenna pays 1 gold piece and gets 1 electrum piece in change.',
    );
    expect(
      line({ ...paid, item_ids: ['torch', 'torch'], change: { pp: 0, gp: 0, ep: 1, sp: 0, cp: 0 } }),
    ).toBe('Brenna pays 2 torches and 1 gold piece and gets 1 electrum piece in change.');
    expect(line({ ...paid, change: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 } })).toBe(
      'Brenna loses 1 gold piece.',
    );
  });

  describe('the referee’s lines', () => {
    const adventure = {
      dungeons: [
        {
          id: 'priory',
          name: 'The priory',
          levels: [
            {
              number: 1,
              areas: [
                {
                  id: 'crypt',
                  name: 'Crypt',
                  cells: [[4, 2]],
                  features: [{ id: 'urn', kind: 'treasure_cache', hidden: true }],
                },
              ],
              features: [{ id: 'loose_stone', kind: 'treasure_cache', hidden: true, cell: [4, 2] }],
              transitions: [
                { kind: 'stairs_down', position: [4, 2], hidden: true },
                { kind: 'passage', position: [9, 9], side: 'east', hidden: true },
              ],
            },
          ],
        },
      ],
    };
    const referee = () => extendContextWithReferee(context(), { adventure } as never);
    const ref = (fields: Record<string, unknown>) => line({ visibility: 'referee', ...fields }, referee());

    it('words a hit effect due as a ruling', () => {
      const due = {
        event_type: 'hit_effect_due',
        code: 'battle.hit_effect.due',
        monster_id: 'monster-0001',
        target_id: 'character-0001',
        attack_name: 'Bite',
        effect: 'blood_sucking',
      };
      expect(ref(due)).toBe("Ruling due: Goblin 1's bite on Brenna carries blood sucking.");
      expect(ref({ ...due, attack_name: 'weapon', effect: 'curse' })).toBe(
        "Ruling due: Goblin 1's hit on Brenna carries curse.",
      );
    });

    it('names the room a referee clears', () => {
      const cleared = {
        event_type: 'area_resolved',
        code: 'session.area.resolved',
        area_ref: 'priory:1:crypt',
        forgotten_monster_ids: [],
      };
      expect(ref(cleared)).toBe('The referee clears the crypt of its monsters.');
      expect(ref({ ...cleared, area_ref: 'priory:1:nowhere' })).toBe(
        'The referee clears a room of its monsters.',
      );
    });

    it('names the hidden thing a referee reveals or hides, and where it is', () => {
      const set = (ref: string, kind: string, found: boolean) => ({
        event_type: 'hidden_state_set',
        code: 'session.hidden.state_set',
        ref,
        kind,
        found,
      });
      expect(ref(set('priory:1:urn', 'treasure_cache', true))).toBe(
        'The referee reveals the hidden treasure in the crypt.',
      );
      expect(ref(set('priory:1:loose_stone', 'treasure_cache', false))).toBe(
        'The referee hides the hidden treasure in the crypt again.',
      );
      expect(ref(set('cell:priory:1:4,2', 'transition', true))).toBe(
        'The referee reveals the hidden stairs down in the crypt.',
      );
      expect(ref(set('cell:priory:1:9,9:east', 'transition', true))).toBe(
        'The referee reveals the hidden passage at cell 9, 9.',
      );
      expect(ref(set('cell:priory:2:1,1', 'transition', true))).toBe('The referee reveals the hidden way.');
    });
  });
});

describe('osrlib 2.18.0 refusals', () => {
  const rej = (code: string, params: Record<string, string | number>, ctx = context()) =>
    describeRejection({ code, params }, ctx);

  it('names a room by the referee’s context, or as that room', () => {
    const ctx = extendContextWithReferee(context(), {
      adventure: {
        dungeons: [
          {
            id: 'priory',
            name: 'The priory',
            levels: [{ number: 1, areas: [{ id: 'crypt', name: 'Crypt' }] }],
          },
        ],
      },
    } as never);
    expect(rej('session.area.no_encounter', { area: 'crypt' }, ctx)).toBe('Crypt has no monsters to clear.');
    expect(rej('session.area.no_encounter', { area: 'vault' })).toBe('That room has no monsters to clear.');
    expect(rej('session.area.encounter_open', { area: 'vault' })).toBe(
      "The party is facing that room's monsters now.",
    );
  });

  it('words the door and way refusals', () => {
    expect(rej('exploration.lock.wizard_locked', {})).toBe('That door is wizard locked.');
    expect(rej('magic.cast.target_must_be_door', { spell: 'knock' })).toBe(
      'Knock can be cast only at a door.',
    );
    expect(rej('session.command.no_transition', { x: 3, y: 4 })).toBe(
      "There's no stair, trapdoor, chute, or passage at cell 3, 4.",
    );
    expect(rej('session.command.flag_not_a_count', { key: 'priory.sluice' })).toBe(
      "The flag priory.sluice holds a value that isn't a count.",
    );
  });
});
