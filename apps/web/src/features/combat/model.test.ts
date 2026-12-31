import type { EncounterGroupView, EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import type { DeclarationBody } from '@bxvtt/shared/protocol';
import { emptyContext, contextFromPlayerView } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { composerCandidates } from './Composer';
import {
  battleSpells,
  battleUsages,
  spellRangeText,
  blockedReason,
  blockingMembers,
  describeDeclaration,
  type DeclarationScene,
  attackManner,
  attackNote,
  attackMenuVerb,
  attackOptions,
  attackVerb,
  ammunitionCatalog,
  ammunitionKinds,
  emptyLauncher,
  launcherOf,
  memberGear,
  repeatableDeclaration,
  withAmmunition,
  nearestGroup,
  refusalTexts,
  usableItems,
  indefiniteItem,
  putAwayNote,
} from './model';

function battle() {
  const snapshot = fixtureSnapshot('battle', 'player');
  const game = snapshot.game;
  if (!game?.view.encounter) throw new Error('The battle fixture has no encounter.');
  return { view: game.view, encounter: game.view.encounter, party: game.view.party };
}

function member(party: readonly MemberView[], name: string): MemberView {
  const found = party.find((m) => m.name === name);
  if (!found) throw new Error(`No ${name} in the fixture.`);
  return found;
}

function withGroup(encounter: EncounterView, patch: Partial<EncounterGroupView>): EncounterView {
  const [group, ...rest] = encounter.groups;
  if (!group) throw new Error('No group.');
  return { ...encounter, groups: [{ ...group, ...patch }, ...rest] };
}

const sling = {
  instance_type: 'item',
  template: {
    item_type: 'weapon',
    id: 'sling',
    name: 'Sling',
    qualities: ['blunt', 'missile'],
    missile_ranges: { short: { max_feet: 40 }, medium: { max_feet: 80 }, long: { max_feet: 160 } },
  },
  quantity: 1,
};

describe('attackOptions', () => {
  const dagger = {
    instance_type: 'item',
    template: { item_type: 'weapon', id: 'dagger', name: 'Dagger', qualities: ['melee', 'missile'] },
    quantity: 1,
  };

  it('tries the melee weapon from where the member stands, each missile weapon, then a close', () => {
    const { encounter, party } = battle();
    const wren = member(party, 'Wren');
    const armed = { ...wren, inventory: { ...wren.inventory, wielded: [dagger, sling] } };
    const options = attackOptions(armed, encounter, memberGear(armed, emptyContext()));
    expect(options.map((o) => o.body)).toEqual([
      { action: 'attack', weapon_id: 'dagger' },
      { action: 'attack', weapon_id: 'sling' },
      { action: 'attack', weapon_id: 'dagger', move: 'close' },
    ]);
  });

  it('tries only the chosen weapon, and no close for a member bxapi lists as immobile', () => {
    const { encounter, party } = battle();
    const wren = member(party, 'Wren');
    const armed = { ...wren, inventory: { ...wren.inventory, wielded: [dagger, sling] } };
    const stuck = { ...encounter, immobile: [wren.id] };
    const options = attackOptions(armed, stuck, memberGear(armed, emptyContext()), 'sling', true);
    expect(options.map((o) => o.body)).toEqual([{ action: 'attack', weapon_id: 'sling', back_stab: true }]);
  });

  it('words each attack from bxapi’s melee or missile answer, as the plan', () => {
    const { encounter, party } = battle();
    const wren = member(party, 'Wren');
    const armed = { ...wren, inventory: { ...wren.inventory, wielded: [dagger, sling] } };
    const [stand, shot, close] = attackOptions(armed, encounter, memberGear(armed, emptyContext()));
    if (!stand || !shot || !close) throw new Error('Missing options.');
    expect(attackNote(stand, attackManner(stand, 'melee'))).toBe('Strikes with a dagger.');
    expect(attackNote(stand, attackManner(stand, 'missile'))).toBe('Throws a dagger.');
    expect(attackNote(shot, attackManner(shot, 'missile'))).toBe('Shoots with a sling.');
    expect(attackNote(close, attackManner(close, 'missile'))).toBe('Closes in, then throws a dagger.');
    expect(attackVerb(close, attackManner(close, 'missile'))).toBe('Close in and throw');
    expect(attackVerb(close, attackManner(close, 'melee'))).toBe('Close in and attack');
    const unarmed = attackOptions(wren, encounter, { wielded: [], items: [] });
    expect(unarmed[0] && attackNote(unarmed[0], 'strike')).toBe('Strikes unarmed.');
  });

  it('tries a member’s sling before an unarmed blow when they wield no melee weapon, and names it (N-5)', () => {
    const { encounter, party } = battle();
    const wren = member(party, 'Wren');
    const slinger = { ...wren, inventory: { ...wren.inventory, wielded: [sling] } };
    const options = attackOptions(slinger, encounter, memberGear(slinger, emptyContext()));
    expect(options.map((o) => o.body)).toEqual([
      { action: 'attack', weapon_id: 'sling' },
      { action: 'attack' },
      { action: 'attack', move: 'close' },
    ]);
    const [shot] = options;
    if (!shot) throw new Error('Missing option.');
    expect(attackNote(shot, attackManner(shot, 'missile'))).toBe('Shoots with a sling.');
    expect(attackMenuVerb(shot, attackManner(shot, 'missile'))).toBe('Shoot at with a sling');
  });
});

describe('nearestGroup', () => {
  it('picks the nearer of two groups', () => {
    const { encounter, party } = battle();
    const brenna = member(party, 'Brenna');
    const far = {
      ...encounter.groups[0],
      id: 'group-0002',
      member_distance_feet: { [brenna.id]: 90 },
    } as EncounterGroupView;
    const near = {
      ...encounter.groups[0],
      id: 'group-0003',
      member_distance_feet: { [brenna.id]: 10 },
    } as EncounterGroupView;
    expect(nearestGroup({ ...encounter, groups: [far, near] }, brenna.id)?.id).toBe('group-0003');
  });
});

describe('describeDeclaration', () => {
  it('starts every move and attack with "Close in and", and a move alone with "Close in on"', () => {
    const ctx = contextFromPlayerView(battle().view);
    const weapon = (id: string, name: string, melee: boolean, thrown: boolean) => ({
      id,
      name,
      melee,
      missile: true,
      reload: false,
      thrown,
      improvised: false,
    });
    const gear = {
      wielded: [weapon('dagger', 'a dagger', true, true), weapon('short_bow', 'a short bow', false, false)],
      items: [],
    };
    const attack = (body: Partial<DeclarationBody>, kind: 'melee' | 'missile' | null = null) =>
      describeDeclaration({ action: 'attack', target_group_id: 'group-0001', ...body }, ctx, gear, kind);
    expect(attack({ weapon_id: 'dagger' }, 'melee')).toBe('Attack the goblins with a dagger');
    expect(attack({ weapon_id: 'dagger' }, 'missile')).toBe('Throw a dagger at the goblins');
    expect(attack({ weapon_id: 'dagger', move: 'close' }, 'missile')).toBe(
      'Close in and throw a dagger at the goblins',
    );
    expect(attack({ weapon_id: 'dagger', move: 'close' }, 'melee')).toBe(
      'Close in and attack the goblins with a dagger',
    );
    // Without bxapi's answer, a weapon that is only a missile weapon still shoots.
    expect(attack({ weapon_id: 'short_bow' })).toBe('Shoot at the goblins with a short bow');
    expect(attack({ move: 'close', back_stab: true })).toBe('Close in and back-stab the goblins');
    expect(attack({ back_stab: true })).toBe('Back-stab the goblins');
    // Last round's action, offered again to a thief who has hidden since.
    const encounter = { hiding: ['character-0002'], party_free_round: false };
    const stab = (body: Partial<DeclarationBody>, scene: DeclarationScene) =>
      describeDeclaration(
        { action: 'attack', target_group_id: 'group-0001', back_stab: true, ...body },
        ctx,
        gear,
        null,
        scene,
      );
    expect(stab({ move: 'close' }, { encounter, memberId: 'character-0002' })).toBe(
      'Close in and back-stab the goblins if hidden',
    );
    expect(stab({}, { encounter, memberId: 'character-0001' })).toBe('Back-stab the goblins');
    expect(stab({ targets: ['monster-0001'] }, { encounter, memberId: 'character-0002' })).toMatch(
      /^Back-stab .+ if hidden$/,
    );
    expect(describeDeclaration({ action: 'move', move: 'close', target_group_id: 'group-0001' }, ctx)).toBe(
      'Close in on the goblins',
    );
  });

  it('aims an action with no target group at the groups the party faces', () => {
    const ctx = contextFromPlayerView(battle().view);
    expect(describeDeclaration({ action: 'attack' }, ctx)).toBe('Attack the goblins');
    expect(describeDeclaration({ action: 'move', move: 'close' }, ctx)).toBe('Close in on the goblins');
  });

  it('names a hide as the button the player pressed', () => {
    const ctx = contextFromPlayerView(battle().view);
    expect(describeDeclaration({ action: 'hide' }, ctx)).toBe('Hide in shadows');
  });

  it('names an action it has no phrase for by its label, never as "An action"', () => {
    const ctx = contextFromPlayerView(battle().view);
    expect(describeDeclaration({ action: 'some_new_action' } as never, ctx)).not.toBe('An action');
  });

  it('names the group and the move', () => {
    const { view } = battle();
    const ctx = contextFromPlayerView(view);
    expect(describeDeclaration({ action: 'attack', target_group_id: 'group-0001', move: 'close' }, ctx)).toBe(
      'Close in and attack the goblins',
    );
    expect(describeDeclaration({ action: 'move', move: 'fighting_withdrawal' }, ctx)).toBe(
      'Fighting withdrawal',
    );
    expect(
      describeDeclaration({ action: 'cast', spell_id: 'sleep', target_group_id: 'group-0001' }, ctx),
    ).toBe('Cast Sleep at the goblins');
    expect(describeDeclaration({ action: 'hold', gaze_defense: 'avert_eyes' }, ctx)).toBe(
      'Hold, averting eyes',
    );
  });

  it('names a potion given to another member to drink', () => {
    const { view, party } = battle();
    const ctx = contextFromPlayerView(view);
    const brenna = member(party, 'Brenna');
    const potion = {
      instance_type: 'magic_item',
      instance_id: 'magic-item-0001',
      display: 'a potion',
      quantity: 1,
    };
    const carrying = { ...brenna, inventory: { ...brenna.inventory, items: [potion] } };
    const gear = memberGear(carrying, ctx);
    expect(usableItems(gear).map((i) => i.kind)).toEqual(['potion']);
    expect(
      describeDeclaration(
        { action: 'use_item', item_id: 'magic-item-0001', targets: ['character-0002'] },
        ctx,
        gear,
      ),
    ).toBe('Give Wren a potion to drink');
  });
});

describe('refusalTexts', () => {
  it('puts each refusal with its member and keeps the rest general', () => {
    const { view } = battle();
    const ctx = contextFromPlayerView(view);
    const texts = refusalTexts(
      [
        {
          member_id: 'character-0002',
          code: 'battle.declaration.not_in_front_rank',
          params: { character: 'character-0002' },
        },
        { member_id: null, code: 'combat.attack.out_of_reach', params: { distance_feet: 40 } },
      ],
      ctx,
    );
    expect(texts.byMember['character-0002']?.[0]).toMatch(/Wren/);
    expect(texts.general).toHaveLength(1);
  });
});

describe('blockingMembers', () => {
  it('blocks the round for each current declarer that a refusal names, in declarer order', () => {
    const refusals = [
      { member_id: 'character-0002', code: 'battle.declaration.not_in_front_rank', params: {} },
      { member_id: 'character-0001', code: 'combat.attack.out_of_reach', params: {} },
    ];
    expect(blockingMembers(refusals, ['character-0001', 'character-0002'])).toEqual([
      'character-0001',
      'character-0002',
    ]);
  });

  it('ignores a refusal that names a member who is no longer a declarer, or no member', () => {
    const refusals = [
      { member_id: 'character-0004', code: 'combat.attack.out_of_reach', params: {} },
      { member_id: null, code: 'combat.attack.out_of_reach', params: {} },
    ];
    expect(blockingMembers(refusals, ['character-0001', 'character-0002'])).toEqual([]);
  });
});

describe('blockedReason', () => {
  it('agrees in number with the names', () => {
    expect(blockedReason([])).toBeNull();
    expect(blockedReason(['Brenna'])).toBe('Brenna needs a different action first.');
    expect(blockedReason(['Brenna', 'Wren'])).toBe('Brenna and Wren need different actions first.');
  });
});

describe('refusals that name no member', () => {
  it('stay general', () => {
    const { view } = battle();
    const texts = refusalTexts(
      [{ member_id: null, code: 'combat.attack.out_of_reach', params: { distance_feet: 40 } }],
      contextFromPlayerView(view),
    );
    expect(texts.general).toHaveLength(1);
    expect(texts.byMember).toEqual({});
  });
});

describe('describeDeclaration for several monsters', () => {
  const missiles: DeclarationBody = {
    action: 'cast',
    spell_id: 'magic_missile',
    targets: ['monster-0001', 'monster-0002'],
  };

  it('names each monster the player view lists', () => {
    const { view } = battle();
    expect(describeDeclaration(missiles, contextFromPlayerView(view))).toBe(
      'Cast Magic Missile at Goblin 1 and Goblin 2',
    );
  });

  it('counts monsters the player view doesn’t list, because a player can’t tell them apart', () => {
    const { view, encounter } = battle();
    const unlisted = withGroup(encounter, { members: [] });
    expect(describeDeclaration(missiles, contextFromPlayerView({ ...view, encounter: unlisted }))).toBe(
      'Cast Magic Missile at 2 goblins',
    );
  });
});

describe('monster targets by ID', () => {
  it('names a declared target as the encounter numbers it', () => {
    const { view, encounter } = battle();
    const roster = withGroup(encounter, {
      members: [
        { id: 'monster-0001', status: 'defeated', helpless: false, conditions: [] },
        { id: 'monster-0002', status: 'alive', helpless: false, conditions: [] },
      ],
    });
    const ctx = contextFromPlayerView({ ...view, encounter: roster });
    expect(
      describeDeclaration({ action: 'cast', spell_id: 'magic_missile', targets: ['monster-0002'] }, ctx),
    ).toBe('Cast Magic Missile at Goblin 2');
  });
});

describe('spellRangeText', () => {
  it('writes a distance in feet as the catalog does, and keeps any other range', () => {
    expect(spellRangeText({ range: '60 feet', range_spec: { kind: 'feet', feet: 60 } })).toBe('60’');
    expect(spellRangeText({ range: '120’', range_spec: { kind: 'feet', feet: 120 } })).toBe('120’');
    expect(spellRangeText({ range: 'The caster', range_spec: { kind: 'caster', feet: null } })).toBe(
      'The caster',
    );
  });
});

describe('spells and items in the battle composer (spec 218, D-6 and N-1)', () => {
  const usage = (key: string, accepts_doors: boolean) =>
    ({
      key,
      display_name: key,
      manual: false,
      targeting: 'single',
      min_targets: 1,
      accepts_doors,
      target_group: 'none',
    }) as never;

  it('leaves out a spell whose only usage takes a door, and keeps one the view lists no usages for', () => {
    const { view, party } = battle();
    const caster = {
      ...party[0],
      memorized_spells: [{ spell_id: 'hold_portal' }, { spell_id: 'sleep' }, { spell_id: 'unknown_spell' }],
    } as MemberView;
    const scene = {
      spell_modes: { hold_portal: [usage('cast', true)], sleep: [usage('hd_budget', false)] },
    } as never;
    expect(battleSpells(caster, scene).map((s) => s.spellId)).toEqual(['sleep', 'unknown_spell']);
    expect(battleUsages(scene, 'hold_portal', false)).toEqual([]);
    expect(view).toBeTruthy();
  });

  it('judges a flask and a staff at each creature of a group that has more than one, leaving out the fled', () => {
    const { view, encounter, party } = battle();
    const wielder = party[0] as MemberView;
    const group = encounter.groups[0] as EncounterGroupView;
    const members = group.members.map((m, i) => (i === 0 ? { ...m, status: 'fled' as const } : m));
    const scene = { ...encounter, groups: [{ ...group, members }] } as EncounterView;
    const gear = {
      wielded: [],
      items: [
        { id: 'oil_flask', name: 'flask of oil', kind: 'splash' as const, quantity: 1, magic: false },
        { id: 'staff-1', name: 'Staff of Striking', kind: 'staff' as const, quantity: 1, magic: true },
      ],
    };
    const list = composerCandidates(wielder, scene, gear, view, [], false);
    const atCreatures = list.filter((c) => c.target_field === 'targets' && c.declaration.target_group_id);
    expect(atCreatures.map((c) => c.declaration.item_id ?? c.declaration.action)).toEqual(
      expect.arrayContaining(['oil_flask', 'staff-1']),
    );
    for (const c of atCreatures) expect(c.target_ids).toEqual(members.slice(1).map((m) => m.id));
  });
});

describe('indefiniteItem', () => {
  it('picks the article by how the name sounds, without its own article', () => {
    expect(indefiniteItem('Staff of Striking')).toBe('a staff of striking');
    expect(indefiniteItem('an Ivory Staff')).toBe('an ivory staff');
    expect(indefiniteItem('Unicorn-Horn Staff')).toBe('a unicorn-horn staff');
  });
});

describe('putAwayNote', () => {
  it('says what goes back in the pack, unless the reason shown is a curse that names the item', () => {
    const ctx = emptyContext();
    expect(putAwayNote([], ctx)).toBeNull();
    expect(putAwayNote(['shield'], ctx)).toBe('Puts away the shield.');
    expect(putAwayNote(['spear', 'two_handed_sword'], ctx, 'items.equip.weapon_not_allowed')).toBe(
      'Puts away the spear and the two-handed sword.',
    );
    expect(putAwayNote(['shield'], ctx, 'items.curse.stuck')).toBeNull();
  });
});

describe('memberGear', () => {
  it('counts two stacks of one catalog item as one item, so each choice is listed once', () => {
    const { party } = battle();
    const flask = {
      template: { id: 'oil_flask', name: 'Oil (1 flask)', combat: { qualities: ['splash'] } },
      quantity: 1,
    };
    const holder = {
      ...party[0],
      inventory: { wielded: [], items: [flask, { ...flask, quantity: 2 }] },
    } as MemberView;
    expect(memberGear(holder, emptyContext()).items).toEqual([
      expect.objectContaining({ id: 'oil_flask', kind: 'splash', quantity: 3 }),
    ]);
  });
});

describe('ammunition in the Attack tab (spec B-1 to B-6)', () => {
  /** Flarg's inventory as bxapi 0.11.0 stated it: a short bow, 1 arrow, 6 silver tipped arrows, and arrows +1. */
  const INVENTORY = {
    items: [
      {
        instance_type: 'item',
        template: {
          item_type: 'ammunition',
          id: 'arrows',
          name: 'Arrows (quiver of 20)',
          display_name: 'arrow',
          display_name_plural: 'arrows',
          cost_gp: 5,
          lot_size: 20,
          weight_coins: 0,
          material: 'standard',
          fired_by: ['short_bow', 'long_bow'],
          overrides_applied: [],
        },
        quantity: 1,
      },
      {
        instance_type: 'item',
        template: {
          item_type: 'ammunition',
          id: 'silver_tipped_arrow',
          name: 'Silver tipped arrow (1)',
          display_name: 'silver tipped arrow',
          display_name_plural: 'silver tipped arrows',
          cost_gp: 5,
          lot_size: 1,
          weight_coins: 0,
          material: 'silver',
          fired_by: ['short_bow', 'long_bow'],
          overrides_applied: [],
        },
        quantity: 6,
      },
      {
        instance_type: 'magic_item',
        instance_id: 'magic-item-0001',
        display: 'an arrow with a faint aura',
        quantity: 14,
        identified: false,
        base_item_id: 'arrows',
        fired_by: ['short_bow', 'long_bow'],
      },
    ],
    wielded: [
      {
        instance_type: 'item',
        template: {
          item_type: 'weapon',
          id: 'short_bow',
          name: 'Short bow',
          display_name: 'short bow',
          display_name_plural: 'short bows',
          cost_gp: 25,
          weight_coins: 30,
          damage: '1d6',
          qualities: ['missile', 'two_handed'],
          missile_ranges: {
            short: { min_feet: 5, max_feet: 50 },
            medium: { min_feet: 51, max_feet: 100 },
            long: { min_feet: 101, max_feet: 150 },
          },
          material: 'standard',
          overrides_applied: [],
        },
        quantity: 1,
      },
    ],
  };
  /** The catalog's ammunition entries, as bxapi 0.11.0 lists them. */
  const CATALOG = ammunitionCatalog([
    {
      item_type: 'ammunition',
      id: 'sling_stones',
      display_name_plural: 'sling stones',
      material: 'standard',
      fired_by: ['sling'],
    },
    {
      item_type: 'ammunition',
      id: 'arrows',
      display_name_plural: 'arrows',
      material: 'standard',
      fired_by: ['short_bow', 'long_bow'],
    },
    {
      item_type: 'ammunition',
      id: 'silver_tipped_arrow',
      display_name_plural: 'silver tipped arrows',
      material: 'silver',
      fired_by: ['short_bow', 'long_bow'],
    },
    { item_type: 'weapon', id: 'sling', display_name_plural: 'slings' },
  ]);

  function archer(inventory: Record<string, unknown>) {
    const { party, encounter } = battle();
    const flarg = { ...member(party, 'Brenna'), inventory };
    const ctx = contextFromPlayerView({ party: [flarg], encounter }, emptyContext());
    return { flarg, encounter, gear: memberGear(flarg, ctx), ctx };
  }

  it('offers the plain kind first, then silver tipped arrows, then the enchanted stack, with their counts', () => {
    const { gear } = archer(INVENTORY);
    const bow = launcherOf(gear, null, CATALOG);
    expect(bow?.id).toBe('short_bow');
    expect(ammunitionKinds(gear, bow, CATALOG).map((k) => [k.id, k.plural, k.count])).toEqual([
      [null, 'arrows', 1],
      ['silver_tipped_arrow', 'silver tipped arrows', 6],
      ['magic-item-0001', 'arrows with a faint aura', 14],
    ]);
  });

  it('offers the plain kind from the catalog at a count of 0 once the last one is fired', () => {
    const sling = {
      instance_type: 'item',
      template: { item_type: 'weapon', id: 'sling', name: 'Sling', qualities: ['missile'] },
    };
    const { gear } = archer({ items: [], wielded: [sling] });
    const launcher = launcherOf(gear, null, CATALOG);
    expect(ammunitionKinds(gear, launcher, CATALOG)).toEqual([
      { id: null, itemId: 'sling_stones', plural: 'sling stones', count: 0 },
    ]);
    expect(emptyLauncher(gear, CATALOG)?.id).toBe('sling');
    const stones = {
      instance_type: 'item',
      template: { item_type: 'ammunition', id: 'sling_stones', fired_by: ['sling'] },
    };
    expect(
      emptyLauncher(archer({ items: [{ ...stones, quantity: 1 }], wielded: [sling] }).gear, CATALOG),
    ).toBeNull();
  });

  it('counts a launcher with a silver arrow left as one with something to shoot', () => {
    expect(emptyLauncher(archer(INVENTORY).gear, CATALOG)).toBeNull();
  });

  it('offers nothing for a weapon no ammunition names', () => {
    const { gear } = archer({ items: INVENTORY.items, wielded: [] });
    expect(launcherOf(gear, null, CATALOG)).toBeNull();
    expect(ammunitionKinds(gear, null, CATALOG)).toEqual([]);
  });

  it('sets ammunition_id on the shots from the launcher, and leaves it out for the plain kind', () => {
    const { flarg, encounter, gear } = archer(INVENTORY);
    const bow = launcherOf(gear, null, CATALOG);
    const options = attackOptions(flarg, encounter, gear);
    expect(withAmmunition(options, bow, null).map((o) => o.body)).toEqual(options.map((o) => o.body));
    const silver = withAmmunition(options, bow, 'silver_tipped_arrow');
    for (const option of silver)
      expect(option.body.ammunition_id).toBe(
        option.weapon?.id === 'short_bow' ? 'silver_tipped_arrow' : undefined,
      );
  });

  it('names the ammunition in the declared row unless it is the plain kind', () => {
    const { gear, ctx } = archer(INVENTORY);
    const shot = { action: 'attack' as const, weapon_id: 'short_bow', target_group_id: 'group-0001' };
    expect(describeDeclaration(shot, ctx, gear, 'missile')).toBe('Shoot at the goblins with a short bow');
    expect(describeDeclaration({ ...shot, ammunition_id: 'silver_tipped_arrow' }, ctx, gear, 'missile')).toBe(
      'Shoot at the goblins with a short bow and silver tipped arrows',
    );
  });

  it('repeats a shot with its ammunition while the stack lasts, and with the plain kind once it is gone', () => {
    const { encounter, gear } = archer(INVENTORY);
    const silver: DeclarationBody = {
      action: 'attack',
      weapon_id: 'short_bow',
      ammunition_id: 'silver_tipped_arrow',
      target_group_id: 'group-0001',
    };
    expect(repeatableDeclaration(silver, encounter, gear)).toEqual(silver);
    const spent = archer({
      ...INVENTORY,
      items: INVENTORY.items.filter((i) => i.template?.id !== 'silver_tipped_arrow'),
    });
    expect(repeatableDeclaration(silver, encounter, spent.gear)).toEqual({
      action: 'attack',
      weapon_id: 'short_bow',
      target_group_id: 'group-0001',
    });
  });

  it('sends the preview a bow shot with each kind, and a wake for each sleeper (B-3, B-8)', () => {
    const { flarg, encounter, gear } = archer(INVENTORY);
    const list = composerCandidates(flarg, encounter, gear, null, [], false, CATALOG, ['character-0002']);
    const shots = list
      .filter((c) => c.target_field === 'target_group_id' && c.declaration.weapon_id === 'short_bow')
      .filter((c) => c.declaration.move === undefined)
      .map((c) => c.declaration.ammunition_id ?? null);
    expect(shots).toEqual([null, 'silver_tipped_arrow', 'magic-item-0001']);
    expect(list.filter((c) => c.declaration.action === 'wake')).toEqual([
      {
        member_id: flarg.id,
        declaration: { action: 'wake' },
        target_field: 'targets',
        target_ids: ['character-0002'],
      },
    ]);
  });
});
