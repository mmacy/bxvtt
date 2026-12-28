import { describe, expect, it } from 'vitest';
import type { GameEvent, PlayerView } from '@bxvtt/shared/protocol';
import { entryNames, itemNames, learnLabels, newLabelBook, townNames } from './labels';

/** A player view that names some items. */
function view(names: Record<string, string>, plurals: Record<string, string> = {}): PlayerView {
  return { item_names: names, item_names_plural: plurals } as unknown as PlayerView;
}

/** An `item_identified` event, as osrlib 2.8 writes it, or as an older save stored it without display names. */
function identified(fields: Record<string, unknown> = {}): GameEvent {
  return {
    event_type: 'item_identified',
    code: 'items.item.identified',
    visibility: 'player',
    instance_id: 'magic-item-0001',
    template_id: 'potion_of_healing',
    ...fields,
  } as unknown as GameEvent;
}

describe('valuable phrases for a feed entry', () => {
  /** A player view that names valuables, with the phrases osrlib 2.10 states. */
  function named(names: Record<string, string>, phrases: Record<string, string> | undefined): PlayerView {
    return {
      item_names: { 'valuable-0001': 'piece of jewellery' },
      item_names_plural: {},
      valuable_names: names,
      ...(phrases === undefined ? {} : { valuable_phrases: phrases }),
    } as unknown as PlayerView;
  }

  it("records each named valuable's phrase from the view", () => {
    const names = itemNames(named({ 'valuable-0001': "Ossor's Eye" }, { 'valuable-0001': "Ossor's Eye" }));
    expect(names.one.get('valuable-0001')).toBe("Ossor's Eye");
    expect(names.phrases.get('valuable-0001')).toBe("Ossor's Eye");
  });

  it('records no phrase for a view that osrlib 2.9.0 built', () => {
    const names = itemNames(named({ 'valuable-0001': 'Moonstone' }, undefined));
    expect(names.one.get('valuable-0001')).toBe('Moonstone');
    expect(names.phrases.has('valuable-0001')).toBe(false);
  });

  it("writes the phrase into the entry's names only for an ID the events name", () => {
    const items = itemNames(named({ 'valuable-0001': 'Moonstone' }, { 'valuable-0001': 'a moonstone' }));
    const book = newLabelBook();
    const events = [{ event_type: 'item_acquired', item_ids: ['valuable-0001'] }] as unknown as GameEvent[];
    expect(entryNames(events, book, items).valuable_phrases).toEqual({ 'valuable-0001': 'a moonstone' });
    expect(entryNames([], book, items).valuable_phrases).toEqual({});
  });
});

/** An event that names the items it lists, as osrlib 2.12 writes it. */
function consumed(names: Record<string, string>, plurals: Record<string, string> = {}): GameEvent {
  return {
    event_type: 'item_consumed',
    code: 'items.potion.consumed',
    visibility: 'player',
    character_id: 'character-0001',
    item_id: Object.keys(names)[0],
    item_names: names,
    item_names_plural: plurals,
  } as unknown as GameEvent;
}

describe('item names for a feed entry', () => {
  it('names an item the command used up from the event, which no view after it shows', () => {
    const names = itemNames(view({}), [
      consumed({ 'magic-item-0001': 'potion of healing' }, { 'magic-item-0001': 'potions of healing' }),
    ]);
    expect(names.one.get('magic-item-0001')).toBe('potion of healing');
    expect(names.many.get('magic-item-0001')).toBe('potions of healing');
  });

  it("takes the event's name over the view's, and the view's for an item no event names", () => {
    const names = itemNames(view({ 'magic-item-0001': 'potion of healing', torch: 'torch' }), [
      consumed({ 'magic-item-0001': 'potion' }),
    ]);
    expect(names.one.get('magic-item-0001')).toBe('potion');
    expect(names.one.get('torch')).toBe('torch');
  });

  it('reads the saved items of destroyed equipment, and ignores the list of destroyed names', () => {
    const event = {
      event_type: 'equipment_destroyed',
      code: 'combat.equipment.destroyed',
      visibility: 'player',
      target_id: 'character-0001',
      item_names: ['Torches (6)'],
      saved_items: ['magic-item-0002'],
      saved_item_names: { 'magic-item-0002': 'ring' },
      saved_item_names_plural: { 'magic-item-0002': 'rings' },
    } as unknown as GameEvent;
    const names = itemNames(view({}), [event]);
    expect(names.one.get('magic-item-0002')).toBe('ring');
    expect([...names.one.keys()]).toEqual(['magic-item-0002']);
  });

  it('names an item from the view after the command when an event stored before osrlib 2.12 names nothing', () => {
    const old = {
      ...consumed({}),
      item_names: undefined,
      item_names_plural: undefined,
    } as unknown as GameEvent;
    const names = itemNames(view({ 'magic-item-0001': 'potion' }, { 'magic-item-0001': 'potions' }), [old]);
    expect(names.one.get('magic-item-0001')).toBe('potion');
    expect(names.many.get('magic-item-0001')).toBe('potions');
  });

  it('names an identified template by the event', () => {
    const event = identified({
      display_name: 'potion of healing',
      display_name_plural: 'potions of healing',
    });
    const names = itemNames(view({}), [event]);
    expect(names.one.get('potion_of_healing')).toBe('potion of healing');
    expect(names.many.get('potion_of_healing')).toBe('potions of healing');
  });

  it('names nothing from an event stored before osrlib 2.8, which has no display names', () => {
    const names = itemNames(view({}), [identified()]);
    expect(names.one.has('magic-item-0001')).toBe(false);
    expect(names.one.has('potion_of_healing')).toBe(false);
    expect([...names.one.values()]).not.toContain(undefined);
  });

  it('keeps the own name of a valuable the command sold from the view before it', () => {
    const before = {
      item_names: { 'valuable-0001': 'gem' },
      valuable_names: { 'valuable-0001': "Ossor's Eye" },
      valuable_phrases: { 'valuable-0001': "Ossor's Eye" },
    } as unknown as PlayerView;
    const sold = {
      event_type: 'treasure_sold',
      code: 'town.treasure.sold',
      visibility: 'player',
      character_id: 'character-0001',
      instance_ids: ['valuable-0001'],
      gp_value: 500,
      item_names: { 'valuable-0001': 'gem' },
      item_names_plural: { 'valuable-0001': 'gems' },
    } as unknown as GameEvent;
    const names = itemNames(view({}), [sold], before);
    expect(names.one.get('valuable-0001')).toBe("Ossor's Eye");
    expect(names.many.has('valuable-0001')).toBe(false);
    expect(names.phrases.get('valuable-0001')).toBe("Ossor's Eye");
  });

  it("takes a valuable's own name and phrase from the event that lists it, with no view before it", () => {
    // Since osrlib 2.17.0, a sale or a hand-over states them, so the entry names a piece that has left both views.
    const sold = {
      event_type: 'treasure_sold',
      code: 'town.treasure.sold',
      visibility: 'player',
      character_id: 'character-0001',
      instance_ids: ['valuable-0001'],
      gp_value: 500,
      item_names: { 'valuable-0001': 'gem' },
      item_names_plural: { 'valuable-0001': 'gems' },
      valuable_names: { 'valuable-0001': "Ossor's Eye" },
      valuable_phrases: { 'valuable-0001': "Ossor's Eye" },
    } as unknown as GameEvent;
    const names = itemNames(view({}), [sold]);
    expect(names.one.get('valuable-0001')).toBe("Ossor's Eye");
    expect(names.many.has('valuable-0001')).toBe(false);
    expect(names.phrases.get('valuable-0001')).toBe("Ossor's Eye");
  });
});

describe('group counts from before a command', () => {
  /** A player view of an encounter with these groups. */
  function encounter(
    groups: Array<{ id: string; count: number; members: Array<[string, 'alive' | 'defeated']> }>,
  ): PlayerView {
    return {
      party: [],
      companions: [],
      town_applicants: [],
      encounter: {
        groups: groups.map((group) => ({
          id: group.id,
          label: 'goblin',
          label_plural: 'goblins',
          count: group.count,
          members: group.members.map(([id, status]) => ({ id, status })),
        })),
      },
    } as unknown as PlayerView;
  }

  it('records the count the players saw before the command, and each living monster’s group', () => {
    const before = encounter([
      {
        id: 'group-0001',
        count: 1,
        members: [
          ['monster-0001', 'defeated'],
          ['monster-0002', 'alive'],
        ],
      },
    ]);
    const after = encounter([
      {
        id: 'group-0001',
        count: 0,
        members: [
          ['monster-0001', 'defeated'],
          ['monster-0002', 'defeated'],
        ],
      },
    ]);
    const book = newLabelBook();
    learnLabels(book, before);
    const death = {
      event_type: 'death',
      code: 'combat.death.died',
      visibility: 'player',
      target_id: 'monster-0002',
    };
    const names = entryNames([death as unknown as GameEvent], book, itemNames(after), {
      view: after,
      before,
    });
    expect(names.groups['group-0001']).toMatchObject({ count: 0, count_before: 1 });
    expect(names.monsters['monster-0002']?.group_id).toBe('group-0001');
    expect(names.monsters['monster-0001']).toBeUndefined();
  });

  it('marks a monster that was down, and names one a split moved though no event names it', () => {
    const before = encounter([
      {
        id: 'group-0001',
        count: 2,
        members: [
          ['monster-0001', 'defeated'],
          ['monster-0002', 'alive'],
          ['monster-0003', 'alive'],
        ],
      },
    ]);
    const after = encounter([
      {
        id: 'group-0001',
        count: 2,
        members: [
          ['monster-0001', 'alive'],
          ['monster-0002', 'alive'],
        ],
      },
      { id: 'group-0002', count: 1, members: [['monster-0003', 'alive']] },
    ]);
    const book = newLabelBook();
    learnLabels(book, before);
    learnLabels(book, after);
    const revived = {
      event_type: 'monster_revived',
      code: 'effects.regeneration.revived',
      target_id: 'monster-0001',
    };
    const fled = { event_type: 'monster_fled', code: 'battle.side.fled', group_id: 'group-0002' };
    const names = entryNames([revived, fled] as unknown as GameEvent[], book, itemNames(after), {
      view: after,
      before,
    });
    expect(names.monsters['monster-0001']).toMatchObject({ group_id: 'group-0001', defeated_before: true });
    expect(names.monsters['monster-0003']).toMatchObject({
      group_id: 'group-0001',
      group_after: 'group-0002',
    });
    expect(names.monsters['monster-0003']).not.toHaveProperty('defeated_before');
    expect(names.monsters['monster-0002']).toBeUndefined();
  });

  it('adds nothing for a group the entry does not name, or without the view from before', () => {
    const before = encounter([{ id: 'group-0002', count: 3, members: [['monster-0005', 'alive']] }]);
    const book = newLabelBook();
    const names = entryNames([], book, itemNames(encounter([])), { view: encounter([]), before });
    expect(names.groups).toEqual({});
    expect(names.monsters).toEqual({});
    const without = entryNames([], book, itemNames(before), { view: before });
    expect(without.groups['group-0002']?.count_before).toBeUndefined();
  });
});

describe('the groups and the stance of an encounter for a feed entry', () => {
  const groups = [{ id: 'group-0001', label: 'guard', label_plural: 'guards', count: 2, members: [] }];

  it('records the stance of the open encounter', () => {
    const open = { party: [], encounter: { groups, stance: 'hostile' } } as unknown as PlayerView;
    expect(entryNames([], newLabelBook(), itemNames(open), { view: open }).stance).toBe('hostile');
  });

  it('records the groups open before a command that ended the encounter, without a count', () => {
    const before = { party: [], encounter: { groups, stance: 'friendly' } } as unknown as PlayerView;
    const after = { party: [], encounter: null } as unknown as PlayerView;
    const names = entryNames([], newLabelBook(), itemNames(after), { view: after, before });
    expect(names.groups['group-0001']).toEqual({
      label: 'guard',
      label_plural: 'guards',
      size: 2,
      count_before: 2,
    });
    expect(names.stance).toBeUndefined();
  });
});

describe('the towns for a feed entry', () => {
  const hex = (at: string, town_id: string | null, town_name: string) => ({ at, town_id, town_name });
  /** A player view in a game with a map, in a town or on a hex. */
  function placed(kind: 'town' | 'wilderness', at: string, here: string | null): PlayerView {
    return {
      location: { kind },
      // Out of town the view keeps the name of the last town.
      town_name: 'Alder',
      travel: {
        at,
        town_id: here,
        chart: { hexes: [hex('0404', 'alder', 'Alder'), hex('0407', 'rushford', 'Rushford')] },
      },
    } as unknown as PlayerView;
  }

  it('names the town that the party leaves and the one it comes to, each by its hex', () => {
    const before = placed('town', '0404', 'alder');
    const after = placed('wilderness', '0407', 'rushford');
    expect(townNames(before, after)).toEqual({ '0404': 'Alder', '0407': 'Rushford' });
  });

  it('names no town that the map has at the hex when the party is somewhere else', () => {
    const lost = placed('wilderness', '0407', null);
    expect(townNames(lost, lost)).toBeUndefined();
  });

  it('is left out in a game with no map', () => {
    const plain = { location: { kind: 'town' }, town_name: 'Alder', travel: null } as unknown as PlayerView;
    expect(townNames(plain, plain)).toBeUndefined();
    expect(townNames(undefined, plain)).toBeUndefined();
  });
});
