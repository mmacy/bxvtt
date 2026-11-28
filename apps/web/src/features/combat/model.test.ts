import type { EncounterGroupView, EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import type { DeclarationBody } from '@bxvtt/shared/protocol';
import { emptyContext, contextFromPlayerView } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import {
  spellModeOptions,
  spellRangeText,
  blockedReason,
  blockingMembers,
  describeDeclaration,
  attackManner,
  attackNote,
  attackOptions,
  attackVerb,
  memberGear,
  nearestGroup,
  refusalTexts,
  usableItems,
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
    expect(describeDeclaration({ action: 'move', move: 'close', target_group_id: 'group-0001' }, ctx)).toBe(
      'Close in on the goblins',
    );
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
        { id: 'monster-0001', status: 'defeated' },
        { id: 'monster-0002', status: 'alive' },
      ],
    });
    const ctx = contextFromPlayerView({ ...view, encounter: roster });
    expect(
      describeDeclaration({ action: 'cast', spell_id: 'magic_missile', targets: ['monster-0002'] }, ctx),
    ).toBe('Cast Magic Missile at Goblin 2');
  });
});

describe('spellModeOptions', () => {
  it("labels each mode by osrlib's display name", () => {
    expect(
      spellModeOptions(
        [
          { key: 'darken', display_name: 'Conjure darkness' },
          { key: 'blind', display_name: 'Blind a creature' },
          { key: 'cancel', display_name: 'Cancel light' },
        ],
        'Darkness',
      ),
    ).toEqual([
      { value: 'darken', label: 'Conjure darkness' },
      { value: 'blind', label: 'Blind a creature' },
      { value: 'cancel', label: 'Cancel light' },
    ]);
  });

  it("labels a form's only mode by the form's name, because osrlib labels it from its key", () => {
    expect(spellModeOptions([{ key: 'harm', display_name: 'Harm' }], 'Cause Light Wounds')).toEqual([
      { value: 'harm', label: 'Cause Light Wounds' },
    ]);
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
