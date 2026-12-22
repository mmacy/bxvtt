import type { MemberView, PlayerView, SuppliesView } from '@bxvtt/shared/bxapi';
import { contextFromPlayerView } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { shortClassLine } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { cartCount, cartLines, cartTotal, purchaseItemIds } from './cartLines';
import { gaps, readinessChecklist } from './checklist';
import { describeItem, lotSentence, type ShopItem } from './equipment';
import { serviceReason } from './hooks';
import { describeChanges } from './RestAndPrepare';
import { summarizeEntry } from './Glance';
import { spellAdvice, spellAdviceStatus, spellAdviceText } from './SpellAdvice';
import { makeCaster } from './testKit';
import { readInventory } from './inventory';
import { neediestFirst, memberStatus } from './members';
import { buildCommand, missingRequired, readFields } from './schemaForm';
import { parseService, placeName, sectionOf, townCards, townListsService } from './services';

function shopItem(id: string, name: string, cost: number, lotSize = 1): ShopItem {
  const detail = {
    item_type: 'gear',
    id,
    name,
    cost_gp: cost,
    lot_size: lotSize,
    capacity_coins: null,
    combat: null,
    params: {},
    overrides_applied: [],
  } as unknown as ShopItem['detail'];
  return { summary: { id, name, item_type: 'gear', cost_gp: cost }, detail };
}

const CTX = contextFromPlayerView(fixtureSnapshot('town', 'player').game?.view as PlayerView);

describe('the cart', () => {
  const torch = shopItem('torch', 'Torches (6)', 1, 6);
  const rope = shopItem('rope', 'Rope (50’)', 1, 1);
  const items = [torch, rope];

  it('prices each line and repeats an item once for each lot', () => {
    const lines = cartLines({ torch: 2, rope: 1, gone: 3 }, items);
    expect(lines.map((line) => [line.item.summary.id, line.lots, line.costGp])).toEqual([
      ['torch', 2, 2],
      ['rope', 1, 1],
    ]);
    expect(cartTotal(lines)).toBe(3);
    expect(purchaseItemIds(lines)).toEqual(['torch', 'torch', 'rope']);
    expect(cartCount({ torch: 2, rope: 1 })).toBe(3);
  });

  it('explains a purchase lot in plain words', () => {
    expect(lotSentence(torch, 1, CTX)).toBe('Comes as 6 torches');
    expect(lotSentence(torch, 3, CTX)).toBe('Comes as 18 torches');
    expect(lotSentence(rope, 1, CTX)).toBeNull();
    expect(lotSentence(shopItem('rations_standard', 'Rations (standard, 7 days)', 5, 7), 1, CTX)).toBe(
      'Comes as 7 standard rations',
    );
  });
});

describe('the readiness checklist', () => {
  it('names who carries a light and what is missing', () => {
    const party = fixtureSnapshot('town', 'player').game?.view.party ?? [];
    const checklist = readinessChecklist(party);
    const light = checklist.find((line) => line.key === 'light');
    expect(light?.covered).toBe(true);
    expect(light?.detail).toBe('Brenna and Tamsin carry torches or a lantern.');
    expect(gaps(checklist).map((line) => line.key)).toEqual(['tinder', 'rations', 'rope']);
  });
});

function packWith(party: MemberView[], names: string[], ids: string[]): MemberView[] {
  const copy = structuredClone(party);
  for (const member of copy) {
    const inventory = member.inventory as { items: unknown[] };
    inventory.items = names.includes(member.name)
      ? ids.map((id) => ({
          instance_type: 'item',
          template: { item_type: 'gear', id, name: id },
          quantity: 1,
        }))
      : [];
  }
  return copy;
}

describe('the checklist under the hunger rule', () => {
  const base = fixtureSnapshot('town', 'player').game?.view.party ?? [];
  const party = packWith(base, ['Brenna'], ['torch', 'tinder_box', 'rations_standard', 'rope', 'waterskin']);
  // Brenna carries one ration and a waterskin, which waters the whole party, and the party of four shares the ration.
  const supplies: SuppliesView = {
    light_burning_rounds: 0,
    light_permanent: false,
    light_reserve_rounds: 360,
    light_reserve_usable: true,
    torches: 1,
    oil_flasks: 0,
    lanterns: 0,
    rations: 1,
    rations_standard: 1,
    rations_iron: 0,
    food_days: 0,
    food_days_shared: 0,
    food_short_first_ids: ['character-0002', 'character-0003', 'character-0004'],
    waterskins: 1,
    water_short_ids: [],
  };
  const line = (list: ReturnType<typeof readinessChecklist>, key: string) =>
    list.find((candidate) => candidate.key === key);

  it('with the rule on, names who goes hungry when the rations are too few, and the leave list names the row', () => {
    const list = readinessChecklist(party, undefined, { supplies, hunger: true });
    expect(list.map((candidate) => candidate.key)).toEqual(['light', 'tinder', 'rations', 'water', 'rope']);
    expect(line(list, 'rations')).toEqual({
      key: 'rations',
      title: 'Rations',
      covered: false,
      detail: 'Wren, Osric, and Tamsin go hungry on the first day out of town.',
      status: 'too few',
      search: 'rations',
    });
    expect(gaps(list).map((candidate) => candidate.title)).toEqual(['Rations']);
  });

  it('with the rule on, covers the rations for as many days as they last, and names who carries a waterskin', () => {
    const full = { ...supplies, rations: 8, food_days: 2, food_short_first_ids: ['character-0001'] };
    const list = readinessChecklist(party, undefined, { supplies: full, hunger: true });
    expect(line(list, 'rations')).toMatchObject({
      covered: true,
      detail: "The party's rations last 2 days.",
    });
    expect(line(list, 'water')).toMatchObject({
      title: 'Waterskin',
      covered: true,
      detail: 'Brenna carries a waterskin.',
    });
    const two = packWith(base, ['Brenna', 'Wren'], ['waterskin']);
    const twoLines = readinessChecklist(two, undefined, { supplies: full, hunger: true });
    expect(line(twoLines, 'water')?.detail).toBe('Brenna and Wren carry waterskins.');
  });

  it('with the rule on, says everyone goes thirsty when no one carries a waterskin', () => {
    const dry = { ...supplies, waterskins: 0, water_short_ids: base.map((member) => member.id) };
    const list = readinessChecklist(party, undefined, { supplies: dry, hunger: true });
    expect(line(list, 'water')).toEqual({
      key: 'water',
      title: 'Waterskin',
      covered: false,
      detail: 'Everyone goes thirsty on the first day out of town.',
      search: 'waterskin',
    });
    expect(gaps(list).map((candidate) => candidate.title)).toEqual(['Rations', 'Waterskin']);
  });

  it('with the rule on, covers the waterskin with no detail when no living pack shows one', () => {
    const list = readinessChecklist(base, undefined, { supplies, hunger: true });
    expect(line(list, 'water')).toMatchObject({ covered: true, detail: '' });
  });

  it('with the rule off, keeps the rations line as it was and adds no water line', () => {
    const list = readinessChecklist(party, undefined, { supplies, hunger: false });
    expect(list.map((candidate) => candidate.key)).toEqual(['light', 'tinder', 'rations', 'rope']);
    expect(line(list, 'rations')).toMatchObject({ covered: true, detail: 'Brenna carries rations.' });
  });
});

describe('the checklist wording', () => {
  const base = fixtureSnapshot('town', 'player').game?.view.party ?? [];
  const kit = ['torch', 'tinder_box', 'rations_standard', 'rope'];
  const details = (party: MemberView[]) => readinessChecklist(party).map((line) => line.detail);

  it('uses carries for one member', () => {
    expect(details(packWith(base, ['Brenna'], kit))).toEqual([
      'Brenna carries torches or a lantern.',
      'Brenna carries a tinder box.',
      'Brenna carries rations.',
      'Brenna carries rope.',
    ]);
  });

  it('uses carry for two or more members', () => {
    expect(details(packWith(base, ['Brenna', 'Wren'], kit))).toEqual([
      'Brenna and Wren carry torches or a lantern.',
      'Brenna and Wren carry a tinder box.',
      'Brenna and Wren carry rations.',
      'Brenna and Wren carry rope.',
    ]);
    expect(details(packWith(base, ['Brenna', 'Wren', 'Osric'], ['rope']))[3]).toBe(
      'Brenna, Wren, and Osric carry rope.',
    );
  });

  it('leaves out what a dead member carries', () => {
    const party = packWith(base, ['Brenna', 'Wren'], kit);
    const dead = (name: string) => {
      const member = party.find((candidate) => candidate.name === name);
      if (!member) throw new Error('The fixture party changed.');
      member.conditions = ['dead'];
    };
    dead('Brenna');
    expect(details(party)).toEqual([
      'Wren carries torches or a lantern.',
      'Wren carries a tinder box.',
      'Wren carries rations.',
      'Wren carries rope.',
    ]);
    dead('Wren');
    expect(gaps(readinessChecklist(party)).map((line) => line.key)).toEqual([
      'light',
      'tinder',
      'rations',
      'rope',
    ]);
  });

  it('reads as a suggestion when nobody carries the item', () => {
    expect(details(packWith(base, [], kit))).toEqual([
      'Bring torches or a lantern to see underground.',
      'You need a tinder box to light torches and lanterns.',
      'Pack food for multi-day expeditions.',
      'Bring rope for pits, ledges, and climbing.',
    ]);
  });
});

describe('counted words', () => {
  it('uses the singular for one', () => {
    const torch = {
      summary: { id: 'torch', name: 'Torches (6)', item_type: 'gear', cost_gp: 1 },
      detail: {
        item_type: 'gear',
        id: 'torch',
        name: 'Torches (6)',
        cost_gp: 1,
        lot_size: 6,
        capacity_coins: 1,
        combat: null,
        params: { light_radius_feet: 1, burn_turns: 1 },
        overrides_applied: [],
      },
    } as unknown as ShopItem;
    const facts = describeItem(torch, CTX);
    expect(facts.notes).toContain('Light reaches 1 foot. Burns for 1 turn.');
    expect(facts.facts).toContainEqual({ label: 'Capacity', value: '1 coin' });
  });

  it('says one hit point, not one hit points', () => {
    const before = structuredClone(fixtureSnapshot('town', 'player').game?.view) as PlayerView;
    const after = structuredClone(before);
    const wren = after.party.find((member) => member.name === 'Wren');
    const was = before.party.find((member) => member.name === 'Wren');
    if (!wren || !was) throw new Error('No Wren.');
    was.current_hp = wren.max_hp - 1;
    wren.current_hp = wren.max_hp;
    expect(describeChanges(before, after)).toEqual([
      `Wren recovered 1 hit point and has ${wren.max_hp} of ${wren.max_hp}.`,
    ]);
  });

  it('reads the game time a rest took as the time of day, or as the time since the start with no hour (162)', () => {
    const before = structuredClone(fixtureSnapshot('town', 'player').game?.view) as PlayerView;
    before.clock_rounds = 0;
    const after = { ...structuredClone(before), clock_rounds: 2880 };
    expect(describeChanges(before, { ...after, hour: 16 })[0]).toBe(
      'Game time moved from Day 1, 08:00 to Day 1, 16:00.',
    );
    expect(describeChanges(before, { ...after, hour: null })[0]).toBe(
      'Game time moved from the start to 8 hours in.',
    );
    expect(
      describeChanges({ ...before, clock_rounds: 2880 }, { ...after, clock_rounds: 5760, hour: null })[0],
    ).toBe('Game time moved from 8 hours in to 16 hours in.');
  });
});

describe('members', () => {
  it('puts the dead, then the afflicted, then the hurt before everyone else', () => {
    const party = structuredClone(fixtureSnapshot('town', 'player').game?.view.party ?? []);
    const [brenna, wren, osric, tamsin] = party;
    if (!brenna || !wren || !osric || !tamsin) throw new Error('The fixture party changed.');
    wren.current_hp = 1;
    osric.conditions = ['poisoned'];
    tamsin.conditions = ['dead'];
    expect(neediestFirst(party).map((member) => member.name)).toEqual(['Tamsin', 'Osric', 'Wren', 'Brenna']);
    expect(memberStatus(wren)).toMatchObject({ hurt: true, dead: false });
    expect(memberStatus(osric).afflictions).toEqual(['Poisoned']);
  });

  it('names a member’s class as the view states it, and from the catalog for an older view', () => {
    const brenna = structuredClone(fixtureSnapshot('town', 'player').game?.view.party[0]);
    if (!brenna) throw new Error('No Brenna.');
    expect(shortClassLine({ ...brenna, class_id: 'fighter', class_name: '', level: 3 })).toBe('Fighter 3');
    expect(
      shortClassLine({ ...brenna, class_id: 'hollow_knight', class_name: 'Hollow knight', level: 3 }),
    ).toBe('Hollow knight 3');
  });

  it('reads the purse, the worn gear, and the pack', () => {
    const brenna = fixtureSnapshot('town', 'player').game?.view.party[0];
    if (!brenna) throw new Error('No Brenna.');
    const inventory = readInventory(brenna);
    expect(inventory.purse.gp).toBe(59);
    expect(inventory.items.map((item) => [item.name, item.equipped, item.quantity])).toEqual([
      ['Leather', true, 1],
      ['Sword', true, 1],
      ['Torches (6)', false, 6],
    ]);
  });
});

describe('stacks in the pack', () => {
  it('reads stacks of one item as one stack, so the outfitter lists it once', () => {
    const brenna = structuredClone(fixtureSnapshot('town', 'player').game?.view.party[0]);
    if (!brenna) throw new Error('No Brenna.');
    const inventory = brenna.inventory as { items: unknown[] };
    const torches = inventory.items.find(
      (item) => (item as { template?: { id?: string } }).template?.id === 'torch',
    );
    if (!torches) throw new Error('No torches.');
    inventory.items = [...inventory.items, structuredClone(torches)];
    expect(
      readInventory(brenna)
        .items.filter((item) => item.id === 'torch')
        .map((item) => item.quantity),
    ).toEqual([12]);
  });
});

describe('valuables in the pack', () => {
  it('shows a valuable by its name as written, and a piece with no name by its kind', () => {
    const brenna = structuredClone(fixtureSnapshot('town', 'player').game?.view.party[0]);
    if (!brenna) throw new Error('No Brenna.');
    (brenna.inventory as Record<string, unknown>).valuables = [
      { instance_id: 'valuable-0001', kind: 'jewellery', name: 'A unicorn-horn cup', value_gp: 80 },
      { instance_id: 'valuable-0002', kind: 'gem', name: "ossor's Eye", value_gp: 500 },
      { instance_id: 'valuable-0003', kind: 'gem', name: '', value_gp: 50 },
    ];
    expect(readInventory(brenna).valuables.map((valuable) => valuable.name)).toEqual([
      'A unicorn-horn cup',
      "ossor's Eye",
      'Gem',
    ]);
  });
});

describe('the schema form', () => {
  const giveItems = {
    required: ['character_id', 'recipient_id'],
    properties: {
      command_type: { const: 'give_items' },
      source: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      character_id: { type: 'string' },
      recipient_id: { type: 'string' },
      item_ids: { type: 'array', items: { type: 'string' } },
      coins: { $ref: '#/$defs/Coins' },
    },
    $defs: {
      Coins: { type: 'object', properties: { pp: {}, gp: {}, ep: {}, sp: {}, cp: {} } },
    },
  };

  it('reads fields, required first, and resolves references', () => {
    const fields = readFields(giveItems);
    expect(fields.map((field) => [field.name, field.kind, field.required])).toEqual([
      ['character_id', 'text', true],
      ['recipient_id', 'text', true],
      ['item_ids', 'list', false],
      ['coins', 'coins', false],
    ]);
  });

  it('reads an enum behind an optional anyOf and a service choice', () => {
    const fields = readFields({
      required: ['service'],
      properties: {
        service: { enum: ['a', 'b'], type: 'string' },
        caster_level: { anyOf: [{ type: 'integer' }, { type: 'null' }], default: null },
      },
    });
    expect(fields).toEqual([
      { name: 'service', kind: 'enum', required: true, options: ['a', 'b'] },
      { name: 'caster_level', kind: 'integer', required: false, options: [] },
    ]);
  });

  it('builds a command from the values and leaves out empty fields', () => {
    const fields = readFields(giveItems);
    const built = buildCommand('give_items', fields, {
      character_id: 'character-0001',
      recipient_id: 'character-0002',
      item_ids: ['torch', 'torch'],
      coins: { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 },
    });
    expect(built).toEqual({
      command: {
        command_type: 'give_items',
        character_id: 'character-0001',
        recipient_id: 'character-0002',
        item_ids: ['torch', 'torch'],
        coins: { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 },
      },
    });
    expect(missingRequired(fields, { character_id: 'x' })).toEqual(['recipient_id']);
  });

  it('refuses a JSON field that is not JSON', () => {
    const fields = readFields({ properties: { selections: { type: 'array', items: { type: 'object' } } } });
    expect(buildCommand('prepare_spells', fields, { selections: '[{' })).toEqual({
      error: 'One field is not valid JSON. Check the brackets and quotes, then try again.',
    });
  });
});

describe("the town's service lines", () => {
  const lines = [
    "Ostler's store: weapons, armour, and adventuring gear",
    'Temple of the Lantern: cure light wounds, cure serious wounds, and raise dead',
    'Widow Marl, moneychanger: buys gems, jewellery, and coin',
    'The Smoked Eel: beds, hot food, and a quiet corner to study spells',
  ];

  it('splits a line into a name and what it offers', () => {
    expect(parseService(lines[0] ?? '')).toEqual({
      name: "Ostler's store",
      offer: 'weapons, armour, and adventuring gear',
    });
    expect(parseService('The ferry')).toEqual({ name: 'The ferry', offer: '' });
  });

  it('matches each line to the part of town that does the job', () => {
    expect(lines.map(sectionOf)).toEqual(['outfitter', 'temple', 'treasure', 'rest']);
    expect(placeName('treasure', lines)).toBe('Widow Marl, moneychanger');
    expect(placeName('temple', ['Hob Tanner: weapons'])).toBeNull();
  });

  it('hides a service the town does not list, unless the lines are unreadable', () => {
    expect(townListsService('temple', [lines[0] ?? ''])).toBe(false);
    expect(townListsService('outfitter', [lines[0] ?? ''])).toBe(true);
    expect(townListsService('temple', [])).toBe(true);
    expect(townListsService('temple', ['A quiet crossroads'])).toBe(true);
  });
});

describe('spells to prepare', () => {
  function party(mutate: (snapshot: ReturnType<typeof fixtureSnapshot>) => void) {
    const snapshot = fixtureSnapshot('town', 'player');
    mutate(snapshot);
    return snapshot.game?.view.party ?? [];
  }

  it('warns about a magic-user with a book and nothing memorized, by name', () => {
    const members = party((s) => makeCaster(s, 'Tamsin', 'magic_user', { book: 1 }));
    const advice = spellAdvice(members);
    expect(advice.needRest.map((m) => m.name)).toEqual(['Tamsin']);
    expect(spellAdviceText(advice)).toBe("Tamsin needs a night's rest before preparing spells.");
  });

  it('says have for two casters, and can prepare once the view says they can', () => {
    const asleep = party((s) => {
      makeCaster(s, 'Tamsin', 'magic_user', { book: 1 });
      makeCaster(s, 'Wren', 'magic_user', { book: 2 });
    });
    expect(spellAdviceText(spellAdvice(asleep))).toBe(
      "Wren and Tamsin need a night's rest before preparing spells.",
    );
    const rested = party((s) => {
      makeCaster(s, 'Tamsin', 'magic_user', { book: 1, slept: true });
      makeCaster(s, 'Wren', 'magic_user', { book: 2, slept: true });
    });
    expect(spellAdviceText(spellAdvice(rested))).toBe('Wren and Tamsin can prepare spells now.');
  });

  it("leaves out a caster who neither needs to sleep nor can prepare now, such as one who can't act", () => {
    const members = party((s) => {
      makeCaster(s, 'Tamsin', 'magic_user', { book: 1, slept: true });
      const tamsin = s.game?.view.party.find((m) => m.name === 'Tamsin');
      if (tamsin) tamsin.can_prepare_now = false;
    });
    expect(spellAdvice(members)).toEqual({ needRest: [], canPrepare: [] });
  });

  it('gives no warning to a first-level cleric, a mage with an empty book, or a member with spells memorized', () => {
    expect(spellAdvice(party((s) => makeCaster(s, 'Osric', 'cleric')))).toEqual({
      needRest: [],
      canPrepare: [],
    });
    expect(spellAdvice(party((s) => makeCaster(s, 'Tamsin', 'magic_user', { book: 0 })))).toEqual({
      needRest: [],
      canPrepare: [],
    });
    const memorized = party((s) => {
      makeCaster(s, 'Tamsin', 'magic_user', { book: 1 });
      const tamsin = s.game?.view.party.find((m) => m.name === 'Tamsin');
      if (tamsin) tamsin.memorized_spells = [{ spell_id: 'sleep' }];
    });
    expect(spellAdvice(memorized)).toEqual({ needRest: [], canPrepare: [] });
  });

  it('warns about a second-level cleric, who has slots and no book', () => {
    const members = party((s) => makeCaster(s, 'Osric', 'cleric', { level: 2 }));
    expect(spellAdvice(members).needRest.map((m) => m.name)).toEqual(['Osric']);
  });

  it('includes a caster of a custom class from the view alone, beside a 1st-level cleric it leaves out', () => {
    const members = party((s) => {
      makeCaster(s, 'Tamsin', 'hedge_mage', {
        level: 2,
        book: 1,
        slots: [2, 0, 0, 0, 0, 0],
        className: 'Hedge Mage',
      });
      makeCaster(s, 'Osric', 'cleric');
    });
    const advice = spellAdvice(members);
    expect(advice.needRest.map((m) => m.name)).toEqual(['Tamsin']);
    expect(spellAdviceText(advice)).toBe("Tamsin needs a night's rest before preparing spells.");
  });

  it('reads both groups for a screen reader, joined with and', () => {
    const members = party((s) => {
      makeCaster(s, 'Tamsin', 'magic_user', { book: 1, slept: true });
      makeCaster(s, 'Osric', 'cleric', { level: 2 });
    });
    expect(spellAdviceStatus(spellAdvice(members))).toBe(
      "Osric needs a night's rest, and Tamsin can prepare now",
    );
  });
});

describe('summarizing a town action', () => {
  const line = (eventType: string, text: string, amount?: number) => ({ eventType, text, amount });
  it('headlines the rest, and the hit points it healed, ahead of a burnt-out torch', () => {
    const summary = summarizeEntry('rest', [
      line('effect_expired', 'The torch that Brenna carries burns out.'),
      line('healing_applied', 'Wren regains no hit points.', 0),
      line('rested', 'The party rests for a full day.'),
      line('healing_applied', 'Brenna regains 3 hit points.', 3),
      line('provisions', 'Brenna eats the day’s food.'),
    ]);
    expect(summary.headline).toBe('The party rests for a full day. Brenna regains 3 hit points.');
    expect(summary.rest).toEqual([
      'The torch that Brenna carries burns out.',
      'Wren regains no hit points.',
      'Brenna eats the day’s food.',
    ]);
  });

  it('falls back to the first line for a command it has no headline for', () => {
    expect(summarizeEntry('equip_item', [line('x', 'One.'), line('y', 'Two.')])).toEqual({
      headline: 'One.',
      rest: ['Two.'],
    });
  });
});

describe('why a town service is unavailable', () => {
  const town = 'Nobody in Hollin Ferry sells equipment.';

  it('gives the permission reason when the command is not legal, even if the town offers the service', () => {
    expect(serviceReason(false, true, 'You can buy equipment only in town.', town)).toBe(
      'You can buy equipment only in town.',
    );
  });

  it("names the town when the command is legal but the town doesn't offer the service", () => {
    expect(serviceReason(true, false, null, town)).toBe(town);
  });

  it('gives no reason when the service is available', () => {
    expect(serviceReason(true, true, null, town)).toBeNull();
  });
});

describe('the cards on the town square', () => {
  const none = { outfitter: null, temple: null, treasure: null, rest: null, retainers: null };

  it('keeps a named place without a button when it is unavailable and there is no reason to give', () => {
    const cards = townCards(['The Smoked Eel: beds'], {
      outfitter: false,
      temple: false,
      treasure: false,
      rest: false,
      retainers: false,
      reasons: none,
    });
    expect(cards).toEqual([
      {
        name: 'The Smoked Eel',
        offer: 'beds',
        section: 'rest',
        visit: 'Visit The Smoked Eel',
        button: false,
        reason: null,
      },
    ]);
  });

  it("adds an unnamed service after the lines, and leaves out an unnamed one the party can't use", () => {
    const cards = townCards(['Guild hall', "Ostler's store: gear"], {
      outfitter: true,
      temple: false,
      treasure: true,
      rest: true,
      retainers: true,
      reasons: { ...none, temple: 'Hollin Ferry has no temple that offers healing.' },
    });
    expect(cards.map((card) => [card.name, card.button])).toEqual([
      ['Guild hall', false],
      ["Ostler's store", true],
      ['Treasure buyers', true],
      ['Inn', true],
      ['Retainers', true],
    ]);
  });

  it('matches a line about people for hire before any other place, and never lets it hide a shop', () => {
    const line = 'The notice board: hirelings and help wanted, by the market';
    expect(sectionOf(line)).toBe('retainers');
    expect(townListsService('outfitter', [line])).toBe(true);
    const cards = townCards([line, "Ostler's store: gear"], {
      outfitter: true,
      temple: false,
      treasure: false,
      rest: false,
      retainers: true,
      reasons: none,
    });
    expect(cards.map((card) => [card.name, card.section])).toEqual([
      ['The notice board', 'retainers'],
      ["Ostler's store", 'outfitter'],
    ]);
  });
});
