import type { EncounterGroupView, EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import type { DeclarationBody, PreviewCandidate } from '@bxvtt/shared/protocol';
import { contextFromPlayerView } from '@bxvtt/shared/text';
import { describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { acceptAll, judgeWith } from './judge.fixtures';
import { memberGear, type MemberGear, type WeaponInfo } from './model';
import {
  BREAKS_ANOTHER_REASON,
  MAX_PLAN_CHECKS,
  pickOffers,
  pickQuickActions,
  previousVariants,
  quickCandidates,
  type QuickCandidate,
} from './quick';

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

describe('pickOffers', () => {
  const sword: WeaponInfo = {
    id: 'sword',
    name: 'a sword',
    melee: true,
    missile: false,
    reload: false,
    thrown: false,
    improvised: false,
  };
  const gear: MemberGear = { wielded: [sword], items: [] };
  const { ctx } = battle();
  const passes = vi.fn(async () => ({ accepted: true, unavailable: false }));
  const closeAttack = {
    action: 'attack',
    weapon_id: 'sword',
    move: 'close',
    target_group_id: 'group-0001',
  } as const;

  it('sends an attack that closed in last round from where the member stands first, then as declared', () => {
    expect(previousVariants('flarg', closeAttack).map((v) => v.candidate.declaration)).toEqual([
      { action: 'attack', weapon_id: 'sword' },
      { action: 'attack', weapon_id: 'sword', move: 'close' },
    ]);
    expect(previousVariants('flarg', { action: 'hold' })).toEqual([]);
    expect(
      previousVariants('flarg', { action: 'cast', spell_id: 'sleep', targets: ['monster-0001'] }),
    ).toEqual([
      expect.objectContaining({
        target: 'monster-0001',
        candidate: expect.objectContaining({ target_field: 'targets' }),
      }),
    ]);
  });

  it('offers the plain attack once the member reaches, with the repeat source', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates, 'melee'));
    const picked = await pickOffers(
      { flarg: { previous: closeAttack, suggestions: null } },
      { flarg: gear },
      ctx,
      preview,
      passes,
    );
    expect(picked.flarg).toMatchObject({
      source: 'previous',
      refused: null,
      label: 'Attack the goblins with a sword',
      body: { action: 'attack', weapon_id: 'sword', target_group_id: 'group-0001' },
    });
  });

  describe('after a round that only closed in', () => {
    const previous = { action: 'move', move: 'close', target_group_id: 'group-0001' } as const;
    const standing: QuickCandidate = {
      type: 'attack',
      group: 'group-0001',
      option: { close: false, weapon: sword, body: { action: 'attack', weapon_id: 'sword' } },
      backStab: false,
    };
    const closing: QuickCandidate = {
      ...standing,
      option: { close: true, weapon: sword, body: { action: 'attack', weapon_id: 'sword', move: 'close' } },
    };
    const offer = (reaches: boolean, suggestions: QuickCandidate[] | null, attacks?: QuickCandidate[]) =>
      pickOffers(
        { flarg: { previous, suggestions, ...(attacks && { standing: attacks }) } },
        { flarg: gear },
        ctx,
        vi.fn(async (candidates: readonly PreviewCandidate[]) =>
          judgeWith(
            candidates,
            ({ declaration }) =>
              reaches || declaration.action !== 'attack' || declaration.move === 'close'
                ? null
                : { code: 'combat.attack.out_of_reach', params: { character: 'flarg', distance_feet: 30 } },
            'melee',
          ),
        ),
        passes,
      );

    it('suggests an attack, and not as a repeat, once the member reaches from where they stand', async () => {
      const offered = (await offer(true, [standing, closing])).flarg;
      expect(offered?.source).not.toBe('previous');
      expect(offered).toMatchObject({
        label: 'Attack the goblins with a sword',
        body: { action: 'attack', weapon_id: 'sword' },
      });
    });

    it('repeats the close while nobody is in reach, and doesn’t turn it into a close and attack', async () => {
      expect((await offer(false, [standing, closing])).flarg).toMatchObject({
        source: 'previous',
        label: 'Close in on the goblins',
      });
    });

    it('offers nothing with suggestions off, once the member reaches from where they stand', async () => {
      expect((await offer(true, null, [standing])).flarg).toBeNull();
    });

    it('repeats the close with suggestions off while nobody is in reach', async () => {
      expect((await offer(false, null, [standing])).flarg).toMatchObject({
        source: 'previous',
        refused: null,
        body: { move: 'close' },
      });
    });
  });

  it('offers nothing again after a readying, since the item is in hand, and checks nothing', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates));
    const check = vi.fn(async () => ({ accepted: true, unavailable: false }));
    const picked = await pickOffers(
      { flarg: { previous: { action: 'ready_item', item_id: 'short_bow' }, suggestions: null } },
      { flarg: gear },
      ctx,
      preview,
      check,
    );
    expect(picked.flarg).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  it('offers a hold from last round without asking bxapi', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates));
    const picked = await pickOffers(
      { flarg: { previous: { action: 'hold' }, suggestions: null } },
      { flarg: gear },
      ctx,
      preview,
      passes,
    );
    expect(picked.flarg).toMatchObject({ label: 'Hold', source: 'previous', refused: null });
    expect(preview).not.toHaveBeenCalled();
  });

  it('disables a refused action with the reason for the action as declared, unless a suggestion takes its place', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) =>
      judgeWith(candidates, (c) =>
        c.declaration.action === 'attack' && c.declaration.weapon_id === 'sword'
          ? c.declaration.move === 'close'
            ? {
                code: 'battle.declaration.unknown_group',
                params: { character: 'flarg', group: 'group-0001' },
              }
            : { code: 'combat.attack.out_of_reach', params: { distance_feet: 30 } }
          : null,
      ),
    );
    const off = await pickOffers(
      { flarg: { previous: closeAttack, suggestions: null } },
      { flarg: gear },
      ctx,
      preview,
      passes,
    );
    expect(off.flarg?.label).toBe('Close in and attack the goblins with a sword');
    expect(off.flarg?.refused).toBe("Flarg's target is no longer in the fight.");
    expect(off.flarg?.refused).not.toMatch(/too far/);
    const hold: QuickCandidate = {
      type: 'unchecked',
      action: { kind: 'hold', label: 'Hold', body: { action: 'hold' }, reason: null, checked: false },
    };
    const on = await pickOffers(
      { flarg: { previous: closeAttack, suggestions: [hold] } },
      { flarg: gear },
      ctx,
      preview,
      passes,
    );
    expect(on.flarg).toEqual(hold.type === 'unchecked' ? hold.action : null);
  });

  it('checks last round’s action in the whole plan when it has no one target, and disables it on the engine’s refusal', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates));
    // A magic missile at three goblins can't be a candidate, and the copy was spent when it was cast.
    const missiles: DeclarationBody = {
      action: 'cast',
      spell_id: 'magic_missile',
      spell_mode: 'missiles',
      targets: ['monster-0001', 'monster-0002', 'monster-0001'],
    };
    const spent = vi.fn(async () => ({
      accepted: false,
      unavailable: false,
      rejections: [{ code: 'magic.cast.not_memorized', params: { spell: 'magic_missile', reversed: false } }],
    }));
    const picked = await pickOffers(
      { flarg: { previous: missiles, suggestions: null } },
      { flarg: gear },
      ctx,
      preview,
      spent,
    );
    expect(spent).toHaveBeenCalledWith('flarg', missiles);
    expect(picked.flarg?.source).toBe('previous');
    expect(picked.flarg?.refused).toBeTruthy();
    expect(picked.flarg?.refused).not.toBe(BREAKS_ANOTHER_REASON);
    // A hide the session would accept is offered enabled, after the same check.
    const hide = await pickOffers(
      { flarg: { previous: { action: 'hide' }, suggestions: null } },
      { flarg: gear },
      ctx,
      preview,
      passes,
    );
    expect(hide.flarg).toMatchObject({ source: 'previous', refused: null, body: { action: 'hide' } });
  });

  it('disables last round’s action when it would break another member’s saved action', async () => {
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) => acceptAll(candidates));
    const refuses = vi.fn(async () => ({ accepted: false, unavailable: false }));
    const picked = await pickOffers(
      {
        flarg: {
          previous: { action: 'move', move: 'close', target_group_id: 'group-0001' },
          suggestions: null,
        },
      },
      { flarg: gear },
      ctx,
      preview,
      refuses,
    );
    expect(picked.flarg?.refused).toBe(BREAKS_ANOTHER_REASON);
  });

  it('offers last round’s action enabled when the preview fails', async () => {
    const preview = vi.fn(async () => {
      throw new Error('down');
    });
    const picked = await pickOffers(
      { flarg: { previous: closeAttack, suggestions: null } },
      { flarg: gear },
      ctx,
      preview,
      passes,
    );
    expect(picked.flarg).toMatchObject({
      refused: null,
      label: 'Close in and attack the goblins with a sword',
    });
  });

  it('gives a Close in suggestion bxapi’s reason for refusing the close and attack', async () => {
    const attack: QuickCandidate = {
      type: 'attack',
      group: 'group-0001',
      option: { close: true, weapon: sword, body: { action: 'attack', weapon_id: 'sword', move: 'close' } },
      backStab: false,
    };
    const close: QuickCandidate = {
      type: 'close',
      group: 'group-0001',
      body: { action: 'move', move: 'close' },
    };
    const preview = vi.fn(async (candidates: readonly PreviewCandidate[]) =>
      judgeWith(candidates, (c) =>
        c.declaration.action === 'attack'
          ? { code: 'combat.attack.out_of_reach', params: { character: 'flarg', distance_feet: 10 } }
          : null,
      ),
    );
    const picked = await pickOffers(
      { flarg: { previous: null, suggestions: [attack, close] } },
      { flarg: gear },
      ctx,
      preview,
      passes,
    );
    expect(picked.flarg?.label).toBe('Close in on the goblins');
    expect(picked.flarg?.note).toBe('Flarg would be 10 feet from the goblins, too far to attack in melee.');
  });
});
