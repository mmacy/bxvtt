import type { SpellModeView } from '@bxvtt/shared/bxapi';
import type { DeclarationsState, GameState } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { BattleBoard } from './BattleBoard';
import { creatureMenuName, revealDelta, savedCentre } from './Composer';
import { judgeWith } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatMemory } from './memory';
import { describeDeclaration } from './model';
import { resetQuickActions } from './quick';
import { resetCombatUi } from './state';

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetJudgements();
  resetQuickActions();
});

/** An area usage as the player view's `spell_modes` states it on osrlib 2.17.0. */
function areaUsage(targetGroup: SpellModeView['target_group']): SpellModeView {
  return {
    key: 'bless',
    display_name: 'Bless',
    manual: false,
    targeting: 'area',
    min_targets: 0,
    max_targets: null,
    one_target_per_missile: false,
    scroll_missile_count: null,
    accepts_cells: false,
    target_group: targetGroup,
  } as SpellModeView;
}

/** The battle with the first goblin down, so the group fights on with two. */
function oneFallen() {
  const snapshot = fixtureSnapshot('battle', 'player');
  const group = snapshot.game?.view.encounter?.groups[0];
  if (!group) throw new Error('No group in the fixture.');
  group.members = group.members.map((m) => (m.id === 'monster-0001' ? { ...m, status: 'defeated' } : m));
  group.count = 2;
  return snapshot;
}

/** bxapi's judgement as osrlib 2.17.0 gives it: a blow can name a fallen creature of its group, and no other. */
function fallenOnly(api: FakeApi, fallen: readonly string[]) {
  api.rules.mockImplementation(
    async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
  );
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
    judgeWith(candidates, (c, target) =>
      c.target_field === 'targets' && target.startsWith('monster-') && !fallen.includes(target)
        ? { code: 'battle.declaration.unknown_target', params: { reason: 'not_fallen', target } }
        : null,
    ),
  );
}

async function openActions(user: ReturnType<typeof renderWithTable>['user'], name: string) {
  const row = screen.getAllByRole('listitem').find((li) => within(li).queryByText(name, { exact: true }));
  if (!row) throw new Error(`No row for ${name}.`);
  await user.click(within(row).getByRole('button', { name: 'Actions' }));
  return screen.findByRole('region', { name: `Declare for ${name}` });
}

describe('one creature as an attack’s target (spec 217, C-1 to C-7)', () => {
  it('offers the fallen goblin bxapi accepts under Fallen, and declares the blow at it', async () => {
    const api = createFakeApi();
    fallenOnly(api, ['monster-0001']);
    const { user } = renderWithTable(<BattleBoard />, { snapshot: oneFallen(), api });
    const composer = await openActions(user, 'Wren');
    const trigger = await within(composer).findByRole('button', { name: /^Choose one goblin to / });
    expect(trigger).toHaveTextContent('One goblin');
    await user.click(trigger);
    expect(await screen.findByText('Fallen')).toBeInTheDocument();
    expect(screen.queryByText('Standing')).toBeNull();
    // A living goblin is refused, so it isn't named anywhere.
    expect(screen.queryByRole('menuitem', { name: 'Goblin 2' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Goblin 1' }));
    expect(api.declare).toHaveBeenCalledWith(
      expect.any(String),
      'character-0002',
      expect.objectContaining({ action: 'attack', target_group_id: 'group-0001', targets: ['monster-0001'] }),
    );
  });

  it('names the menu by what it holds, with a chosen creature first, and the flask it throws (D-4, D-10)', () => {
    expect(creatureMenuName('goblin', 'Close in and attack', null)).toBe(
      'Choose one goblin to close in and attack',
    );
    expect(creatureMenuName('goblin', 'Attack', 'Goblin 1')).toBe(
      'Goblin 1, chosen. Choose one goblin to attack',
    );
    expect(creatureMenuName('skeleton', 'Throw a flask of oil at', null)).toBe(
      'Choose one skeleton to throw a flask of oil at',
    );
  });

  it('names the menu of a flask Wren carries by the flask she throws (D-10)', async () => {
    const api = createFakeApi();
    fallenOnly(api, ['monster-0001']);
    const snapshot = oneFallen();
    const wren = snapshot.game?.view.party.find((member) => member.id === 'character-0002');
    if (!wren) throw new Error('No Wren in the fixture.');
    // The flask as the player view reports it, with the catalog's template.
    wren.inventory = {
      ...(wren.inventory as Record<string, unknown>),
      items: [
        {
          instance_type: 'item',
          template: {
            item_type: 'gear',
            id: 'oil_flask',
            name: 'Oil (1 flask)',
            display_name: 'flask of oil',
            display_name_plural: 'flasks of oil',
            combat: { damage: '1d8', qualities: ['missile', 'splash'] },
          },
          quantity: 2,
        },
      ],
    } as never;
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openActions(user, 'Wren');
    await user.click(within(composer).getByRole('radio', { name: 'Item' }));
    expect(
      await within(composer).findByRole('button', { name: 'Choose one goblin to throw a flask of oil at' }),
    ).toBeInTheDocument();
  });

  it('names the trigger with the chosen creature it shows', async () => {
    const api = createFakeApi();
    fallenOnly(api, ['monster-0001']);
    const snapshot = oneFallen();
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declarations['character-0002'] = {
      character_id: 'character-0002',
      action: 'attack',
      target_group_id: 'group-0001',
      targets: ['monster-0001'],
    } as never;
    declarations.declared = [...declarations.declared, 'character-0002'];
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const row = screen.getAllByRole('listitem').find((li) => within(li).queryByText('Wren', { exact: true }));
    if (!row) throw new Error('No row for Wren.');
    await user.click(within(row).getByRole('button', { name: 'Change' }));
    const composer = await screen.findByRole('region', { name: 'Declare for Wren' });
    const trigger = await within(composer).findByRole('button', {
      name: /^Goblin 1, chosen\. Choose one goblin to /,
    });
    expect(trigger).toHaveTextContent('Goblin 1');
  });

  it('has no menu when bxapi accepts no creature', async () => {
    const api = createFakeApi();
    fallenOnly(api, []);
    const { user } = renderWithTable(<BattleBoard />, { snapshot: oneFallen(), api });
    const composer = await openActions(user, 'Wren');
    await within(composer).findByRole('button', { name: /goblins/ });
    expect(within(composer).queryByRole('button', { name: /^Choose one/ })).toBeNull();
  });

  it('names the creature in the row: a blow at a fallen one, and an attack at one that stands', () => {
    const ctx = emptyContext();
    ctx.monsters['monster-0001'] = { label: 'goblin', name: 'Goblin 1' } as never;
    const gear = {
      wielded: [
        {
          id: 'sword',
          name: 'a sword',
          melee: true,
          missile: true,
          thrown: true,
          reload: false,
          improvised: false,
        },
      ],
      items: [],
    };
    const blow = {
      action: 'attack',
      target_group_id: 'group-0001',
      targets: ['monster-0001'],
      weapon_id: 'sword',
    };
    expect(
      describeDeclaration(blow as never, ctx, gear, 'melee', { fallen: new Set(['monster-0001']) }),
    ).toBe('Strike the fallen Goblin 1 with a sword');
    expect(describeDeclaration(blow as never, ctx, gear, 'melee')).toBe('Attack Goblin 1 with a sword');
    expect(
      describeDeclaration(blow as never, ctx, gear, 'missile', { fallen: new Set(['monster-0001']) }),
    ).toBe('Throw a sword at the fallen Goblin 1');
  });
});

describe('an area spell centred on the party (spec 217, C-12 to C-19)', () => {
  function withBless(snapshot: ReturnType<typeof fixtureSnapshot>, targetGroup: 'optional' | 'none') {
    const view = (snapshot.game as GameState).view;
    const osric = view.party.find((m) => m.name === 'Osric');
    if (!osric) throw new Error('No Osric.');
    Object.assign(osric, { spell_slots: [1, 0, 0, 0, 0, 0], memorized_spells: [{ spell_id: 'bless' }] });
    view.spell_names = { ...view.spell_names, bless: 'Bless' };
    view.spell_levels = { ...view.spell_levels, bless: 2 };
    view.spell_modes = {
      ...view.spell_modes,
      bless: [areaUsage(targetGroup)],
    };
    for (const seat of (snapshot.game as GameState).seats)
      if (seat.member_id === osric.id) seat.user_id = snapshot.user.id;
    return snapshot;
  }

  function spells(api: FakeApi) {
    api.fullCatalog.mockResolvedValue({
      catalog: 'spells',
      total: 1,
      items: [
        {
          id: 'bless',
          name: 'Bless',
          spell_list: 'cleric',
          level: 2,
          range: '60’',
          range_spec: { kind: 'feet', feet: 60 },
          duration: '6 turns',
          intro: 'Allies gain a bonus.',
          reversed_form: null,
          modes: [
            {
              key: 'bless',
              display_name: 'Bless',
              prose: 'Allies gain a bonus.',
              targeting: { mode: 'area' },
            },
          ],
        },
      ],
    } as never);
  }

  it('offers the goblins first, then every member bxapi accepts as a centre, and declares at once', async () => {
    const api = createFakeApi();
    spells(api);
    api.rules.mockImplementation(
      async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
    );
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, (c, target) =>
        c.declaration.action === 'cast' && c.target_field === 'targets' && target === 'character-0004'
          ? { code: 'magic.cast.out_of_range', params: { character: 'character-0003', target } }
          : null,
      ),
    );
    const { user } = renderWithTable(<BattleBoard />, {
      snapshot: withBless(fixtureSnapshot('battle', 'player'), 'optional'),
      api,
    });
    const composer = await openActions(user, 'Osric');
    await user.click(within(composer).getByRole('radio', { name: 'Cast' }));
    const centres = await within(composer).findByRole('group', { name: 'Centred on a party member' });
    expect(within(composer).getByRole('button', { name: 'Cast Bless at the goblins' })).toBeInTheDocument();
    expect(
      within(centres)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Brenna', 'Wren', 'Osric (self)', 'Tamsin']);
    expect(within(centres).getByRole('button', { name: 'Cast Bless centred on Tamsin' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(within(centres).getByRole('button', { name: 'Cast Bless centred on Brenna' }));
    expect(api.declare).toHaveBeenLastCalledWith(
      expect.any(String),
      'character-0003',
      expect.objectContaining({ action: 'cast', spell_id: 'bless', targets: ['character-0001'] }),
    );
    const sent = api.declare.mock.lastCall?.[2] as Record<string, unknown>;
    expect(sent).not.toHaveProperty('target_group_id');
  });

  it('shows only the caster for a usage that centres on its caster, and no group for a usage that names none', async () => {
    const api = createFakeApi();
    spells(api);
    api.rules.mockImplementation(
      async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
    );
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, (c, target) =>
        c.target_field === 'targets' && target !== 'character-0003'
          ? { code: 'battle.declaration.area_around_caster', params: { target } }
          : null,
      ),
    );
    const { user } = renderWithTable(<BattleBoard />, {
      snapshot: withBless(fixtureSnapshot('battle', 'player'), 'none'),
      api,
    });
    const composer = await openActions(user, 'Osric');
    await user.click(within(composer).getByRole('radio', { name: 'Cast' }));
    const centres = await within(composer).findByRole('group', { name: 'Centred on a party member' });
    await within(centres).findByRole('button', { name: 'Cast Bless centred on Osric (self)' });
    expect(
      within(centres)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Osric (self)']);
    expect(within(composer).queryByRole('button', { name: /^Cast Bless at/ })).toBeNull();
    await user.click(within(centres).getByRole('button', { name: 'Cast Bless centred on Osric (self)' }));
    expect(api.declare).toHaveBeenLastCalledWith(
      expect.any(String),
      'character-0003',
      expect.objectContaining({ action: 'cast', spell_id: 'bless', targets: [] }),
    );
  });
});

describe('the saved centre of an area spell (A-4)', () => {
  const resistFire = {
    action: 'cast',
    spell_id: 'resist_fire',
    spell_mode: 'resist',
    targets: ['character-0001'],
  };
  it('is the saved target only for the same spell, usage, and form', () => {
    const resistCold = { action: 'cast' as const, spell_id: 'resist_cold', spell_mode: 'resist' };
    expect(savedCentre('character-0003', resistFire as never, resistCold)).toBeNull();
    expect(
      savedCentre('character-0003', resistFire as never, { ...resistCold, spell_id: 'resist_fire' }),
    ).toBe('character-0001');
  });

  it('centres a saved cast with no target on its caster, and only for that spell', () => {
    const lightning = { action: 'cast', spell_id: 'lightning_bolt', spell_mode: 'damage', targets: [] };
    const fireBall = { action: 'cast' as const, spell_id: 'fire_ball', spell_mode: 'damage' };
    expect(savedCentre('character-0003', lightning as never, fireBall)).toBeNull();
    expect(
      savedCentre('character-0003', lightning as never, { ...fireBall, spell_id: 'lightning_bolt' }),
    ).toBe('character-0003');
  });

  it('tells the reversed form from the plain one', () => {
    const plain = { action: 'cast' as const, spell_id: 'bless', spell_mode: 'bless' };
    expect(savedCentre('character-0003', { ...plain, reversed: true, targets: [] }, plain)).toBeNull();
    expect(savedCentre('character-0003', { ...plain, targets: [] }, plain)).toBe('character-0003');
  });
});

describe('turn undead in the composer (spec 217, C-26)', () => {
  it('offers the tab only to a member bxapi says can turn, and disables it with bxapi’s reason', async () => {
    const api = createFakeApi();
    fallenOnly(api, []);
    const snapshot = fixtureSnapshot('battle', 'player');
    const game = snapshot.game as GameState;
    const encounter = game.view.encounter;
    if (!encounter) throw new Error('No encounter in the fixture.');
    encounter.turn_undead_rejections = {
      'character-0002': [{ code: 'magic.turning.not_a_turner', params: { class: 'thief' } }],
      'character-0003': [
        { code: 'session.command.member_incapacitated', params: { character: 'character-0003' } },
      ],
    };
    for (const seat of game.seats) if (seat.member_id === 'character-0003') seat.user_id = snapshot.user.id;
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const wren = await openActions(user, 'Wren');
    expect(within(wren).queryByRole('radio', { name: 'Turn undead' })).toBeNull();
    await user.click(within(wren).getByRole('button', { name: "Close Wren's actions" }));
    const osric = await openActions(user, 'Osric');
    await user.click(within(osric).getByRole('radio', { name: 'Turn undead' }));
    const tile = within(osric).getByRole('button', { name: 'Osric turns undead' });
    expect(tile).toHaveAttribute('aria-disabled', 'true');
    expect(tile).not.toHaveAccessibleDescription(/cleric/i);
  });
});

describe('bringing an opened composer into view (D-8)', () => {
  it('scrolls the list only as far as the row needs, and keeps the row’s name in view', () => {
    // The list shows 100 to 400. A row from 300 to 500 scrolls down 100, so it ends at the list's bottom.
    expect(revealDelta(300, 500, 100, 400)).toBe(100);
    // A row from 350 to 800 is taller than the list: it scrolls until its top, the name, meets the list's top.
    expect(revealDelta(350, 800, 100, 400)).toBe(250);
    // A row above the list scrolls up to its top, and a row in view doesn't scroll.
    expect(revealDelta(50, 200, 100, 400)).toBe(-50);
    expect(revealDelta(150, 300, 100, 400)).toBe(0);
  });
});
