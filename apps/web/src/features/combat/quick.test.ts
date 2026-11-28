import type { EncounterGroupView, EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import type { DeclarationBody, PreviewCandidate } from '@bxvtt/shared/protocol';
import { contextFromPlayerView } from '@bxvtt/shared/text';
import { describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { acceptAll, judgeWith } from './judge.fixtures';
import { memberGear, type MemberGear, type WeaponInfo } from './model';
import { MAX_PLAN_CHECKS, pickQuickActions, quickCandidates, type QuickCandidate } from './quick';

function battle() {
  const snapshot = fixtureSnapshot('battle', 'player');
  const view = snapshot.game?.view;
  if (!view?.encounter) throw new Error('The battle fixture has no encounter.');
  return { view, encounter: view.encounter, party: view.party, ctx: contextFromPlayerView(view) };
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

const bodies = (list: readonly QuickCandidate[]) =>
  list.map((c) => (c.type === 'attack' ? c.option.body : c.type === 'close' ? c.body : null));

describe('quickCandidates', () => {
  const facts = { casts: false };

  it('tries an attack from where the member stands at the nearest group, before anything else', () => {
    const { encounter, party, ctx } = battle();
    const brenna = member(party, 'Brenna');
    const list = quickCandidates(brenna, encounter, memberGear(brenna, ctx), facts);
    expect(list[0]).toMatchObject({ type: 'attack', group: 'group-0001', option: { close: false } });
  });

  it('lists a shot with each missile weapon at the nearest group however far it is, for bxapi to judge', () => {
    const { encounter, party, ctx } = battle();
    const wren = member(party, 'Wren');
    const armed = { ...wren, inventory: { ...wren.inventory, wielded: [sling] } };
    const far = withGroup(encounter, { member_distance_feet: { [wren.id]: 900 } });
    const list = quickCandidates(armed, far, memberGear(armed, ctx), facts);
    expect(bodies(list)).toContainEqual({ action: 'attack', weapon_id: 'sling' });
  });

  it('offers the Cast tab to a caster with a spell ready, without asking bxapi', () => {
    const { encounter, party, ctx } = battle();
    const osric = {
      ...member(party, 'Osric'),
      memorized_spells: [{ spell_id: 'cure_light_wounds', reversed: false }],
    };
    const list = quickCandidates(osric, encounter, memberGear(osric, ctx), { casts: true });
    expect(list.at(-1)).toMatchObject({ type: 'unchecked', action: { kind: 'cast', body: null } });
  });

  it('tries closing in and attacking, then only closing in, for an armoured front-line fighter', () => {
    const { encounter, party, ctx } = battle();
    const brenna = member(party, 'Brenna');
    const list = quickCandidates(brenna, encounter, memberGear(brenna, ctx), facts);
    expect(bodies(list).slice(-2)).toEqual([
      { action: 'attack', weapon_id: expect.any(String), move: 'close' },
      { action: 'move', move: 'close' },
    ]);
  });

  it('holds a back-rank member with no missile weapon once bxapi refuses the attack', () => {
    const { encounter, party, ctx } = battle();
    const brenna = member(party, 'Brenna');
    const back = { ...encounter, front_rank: ['character-0002'] };
    const list = quickCandidates(brenna, back, memberGear(brenna, ctx), facts);
    expect(list.at(-1)).toMatchObject({
      type: 'unchecked',
      action: { kind: 'hold', body: { action: 'hold' } },
    });
  });

  it('puts a back-stab first for a member bxapi lists in can_back_stab', () => {
    const { encounter, party, ctx } = battle();
    const wren = member(party, 'Wren');
    const list = quickCandidates(wren, encounter, memberGear(wren, ctx), { casts: false, canBackStab: true });
    expect(bodies(list).slice(0, 2)).toEqual([
      expect.objectContaining({ action: 'attack', back_stab: true }),
      expect.objectContaining({ action: 'attack', back_stab: true, move: 'close' }),
    ]);
  });
});

describe('pickQuickActions', () => {
  const dagger: WeaponInfo = {
    id: 'dagger',
    name: 'a dagger',
    melee: true,
    missile: true,
    reload: false,
    thrown: true,
    improvised: false,
  };
  const gear: MemberGear = { wielded: [dagger], items: [] };
  const stand: QuickCandidate = {
    type: 'attack',
    group: 'group-0001',
    option: { close: false, weapon: dagger, body: { action: 'attack', weapon_id: 'dagger' } },
    backStab: false,
  };
  const closeAttack: QuickCandidate = {
    type: 'attack',
    group: 'group-0001',
    option: { close: true, weapon: dagger, body: { action: 'attack', weapon_id: 'dagger', move: 'close' } },
    backStab: false,
  };
  const close: QuickCandidate = {
    type: 'close',
    group: 'group-0001',
    body: { action: 'move', move: 'close' },
  };
  const cast: QuickCandidate = {
    type: 'unchecked',
    action: { kind: 'cast', label: 'Choose a spell', body: null, reason: null, checked: false },
  };
  const { ctx } = battle();
  /** A check in the whole plan that finds nothing wrong. */
  const passes = vi.fn(async () => ({ accepted: true, unavailable: false }));

  it('judges every member’s candidates in one request, and takes the first that bxapi accepts', async () => {
    // bxapi refuses Flarg's attack from where he stands, and accepts the close and attack, which ends in a throw.
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) =>
      judgeWith(
        candidates,
        (c) =>
          c.member_id === 'flarg' && c.declaration.move !== 'close'
            ? { code: 'combat.attack.out_of_reach' }
            : null,
        'missile',
      ),
    );
    const picked = await pickQuickActions(
      { flarg: [stand, closeAttack, close], mazpar: [stand], tinks: [cast] },
      { flarg: gear, mazpar: gear, tinks: gear },
      ctx,
      preview,
      passes,
    );
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]?.[0]).toHaveLength(4);
    expect(picked.flarg).toMatchObject({
      kind: 'missile',
      label: 'Close in and throw a dagger at the goblins',
      body: { action: 'attack', weapon_id: 'dagger', move: 'close', target_group_id: 'group-0001' },
    });
    expect(picked.mazpar?.label).toBe('Throw a dagger at the goblins');
    expect(picked.tinks).toEqual(cast.type === 'unchecked' ? cast.action : null);
  });

  it('labels an attack bxapi judges as melee by the weapon', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates, 'melee'));
    const picked = await pickQuickActions({ flarg: [stand] }, { flarg: gear }, ctx, preview, passes);
    expect(picked.flarg).toMatchObject({ kind: 'melee', label: 'Attack the goblins with a dagger' });
  });

  it('offers nothing for a member whose candidates bxapi all refuses', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) =>
      judgeWith(candidates, () => ({ code: 'combat.attack.out_of_reach' })),
    );
    expect(await pickQuickActions({ flarg: [stand, close] }, { flarg: gear }, ctx, preview, passes)).toEqual({
      flarg: null,
    });
  });

  it('offers nothing to check when the request fails', async () => {
    const preview = vi.fn(async () => {
      throw new Error('down');
    });
    expect(
      await pickQuickActions(
        { flarg: [stand], mazpar: [cast] },
        { flarg: gear, mazpar: gear },
        ctx,
        preview,
        passes,
      ),
    ).toEqual({ flarg: null, mazpar: cast.type === 'unchecked' ? cast.action : null });
  });

  it('asks nothing when no candidate needs checking', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates));
    const picked = await pickQuickActions({ mazpar: [cast] }, { mazpar: gear }, ctx, preview, passes);
    expect(picked.mazpar?.kind).toBe('cast');
    expect(preview).not.toHaveBeenCalled();
  });

  it('checks the choice in the whole plan, and skips one that would push out a saved close and attack', async () => {
    // Brenna's close and attack takes the last place in the goblins' front rank. bxapi's candidate judgement
    // accepts it, but the whole plan then refuses Hild's saved close and attack, so the board offers Brenna the
    // plain close instead.
    const brennaAttack: QuickCandidate = { ...closeAttack };
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates, 'melee'));
    const check = vi.fn(async (_memberId: string, body: DeclarationBody) => ({
      accepted: body.action !== 'attack',
      unavailable: false,
    }));
    const picked = await pickQuickActions(
      { brenna: [brennaAttack, close] },
      { brenna: gear },
      ctx,
      preview,
      check,
    );
    expect(check).toHaveBeenCalledTimes(2);
    expect(check.mock.calls[0]?.[1]).toMatchObject({ action: 'attack', move: 'close' });
    expect(picked.brenna).toMatchObject({
      label: 'Close in on the goblins',
      body: { action: 'move', move: 'close', target_group_id: 'group-0001' },
    });
  });

  it(`checks at most ${MAX_PLAN_CHECKS} choices for a member, then offers Hold or nothing`, async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates));
    const refuses = vi.fn(async () => ({ accepted: false, unavailable: false }));
    const hold: QuickCandidate = {
      type: 'unchecked',
      action: { kind: 'hold', label: 'Hold', body: { action: 'hold' }, reason: null, checked: false },
    };
    const many = [stand, closeAttack, close, stand, closeAttack];
    const picked = await pickQuickActions(
      { flarg: many, tinks: [...many, hold] },
      { flarg: gear, tinks: gear },
      ctx,
      preview,
      refuses,
    );
    expect(picked).toEqual({ flarg: null, tinks: hold.type === 'unchecked' ? hold.action : null });
    expect(refuses).toHaveBeenCalledTimes(2 * MAX_PLAN_CHECKS);
  });

  it('offers nothing to check when the check in the whole plan fails', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates));
    const down = vi.fn(async () => ({ accepted: false, unavailable: true }));
    expect(await pickQuickActions({ flarg: [stand, close] }, { flarg: gear }, ctx, preview, down)).toEqual({
      flarg: null,
    });
    expect(down).toHaveBeenCalledTimes(1);
  });
});
