import type { SpellModeView } from '@bxvtt/shared/bxapi';
import type { DeclarationsState, GameState } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { BattleBoard } from './BattleBoard';
import {
  creatureChoices,
  creatureMenuEntries,
  creatureMenuName,
  offersCreatureChoice,
  revealDelta,
  savedCentre,
  type CreatureChoice,
} from './Composer';
import { judgeWith } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatMemory } from './memory';
import { catalogItemKinds, describeDeclaration, repeatableDeclaration } from './model';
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

/** bxapi's judgement of a blow that reaches only the fallen creatures of its group: every standing one is out of reach. */
function fallenOnly(api: FakeApi, fallen: readonly string[]) {
  api.rules.mockImplementation(
    async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
  );
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
    judgeWith(candidates, (c, target) =>
      c.target_field === 'targets' && target.startsWith('monster-') && !fallen.includes(target)
        ? { code: 'battle.declaration.unknown_target', params: { reason: 'out_of_reach', target } }
        : null,
    ),
  );
}

async function openActions(user: ReturnType<typeof renderWithTable>['user'], name: string) {
  const row = screen.getAllByRole('listitem').find((li) => within(li).queryByText(name, { exact: true }));
  if (!row) throw new Error(`No row for ${name}.`);
  await user.click(within(row).getByRole('button', { name: `Actions for ${name}` }));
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
    expect(screen.queryByRole('menuitemradio', { name: /^Goblin 2/ })).toBeNull();
    await user.click(screen.getByRole('menuitemradio', { name: 'Goblin 1, fallen' }));
    expect(api.declare).toHaveBeenCalledWith(
      expect.any(String),
      'character-0002',
      expect.objectContaining({ action: 'attack', target_group_id: 'group-0001', targets: ['monster-0001'] }),
      expect.any(Number),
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
    await user.click(within(row).getByRole('button', { name: "Change Wren's action" }));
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
      expect.any(Number),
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
      expect.any(Number),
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
  it('scrolls the board only as far as the row needs, and keeps the row’s name in view', () => {
    // The board shows 100 to 400. A row from 300 to 500 scrolls down 100, so it ends at the board's bottom.
    expect(revealDelta(300, 500, 100, 400)).toBe(100);
    // A row from 350 to 800 is taller than the board: it scrolls until its top, the name, meets the board's top.
    expect(revealDelta(350, 800, 100, 400)).toBe(250);
    // A row above the board scrolls up to its top, and a row in view doesn't scroll.
    expect(revealDelta(50, 200, 100, 400)).toBe(-50);
    expect(revealDelta(150, 300, 100, 400)).toBe(0);
  });
});

describe('choosing a monster in the composer (spec 218, section 1)', () => {
  const names = [
    { id: 'monster-0001', name: 'Goblin 1' },
    { id: 'monster-0002', name: 'Goblin 2' },
    { id: 'monster-0003', name: 'Goblin 3' },
    { id: 'monster-0004', name: 'Goblin 4' },
  ];
  const group = (members: Array<{ id: string; status: 'alive' | 'defeated' | 'fled'; helpless?: boolean }>) =>
    ({ id: 'group-0001', label: 'goblin', members }) as never;

  it('offers the accepted monsters by state, in the order of the group, and never one that fled or was refused', () => {
    const choices = creatureChoices(
      group([
        { id: 'monster-0001', status: 'defeated', helpless: false },
        { id: 'monster-0002', status: 'alive', helpless: true },
        { id: 'monster-0003', status: 'alive', helpless: false },
        { id: 'monster-0004', status: 'fled', helpless: false },
      ]),
      names,
      (id) => id !== 'monster-0003',
    );
    expect(choices).toEqual([
      { id: 'monster-0001', name: 'Goblin 1', section: 'fallen' },
      { id: 'monster-0002', name: 'Goblin 2', section: 'helpless' },
    ]);
  });

  it('reads a stored view without helpless as every living monster standing (N-19)', () => {
    const choices = creatureChoices(
      group([
        { id: 'monster-0001', status: 'alive' },
        { id: 'monster-0002', status: 'alive' },
      ]),
      names,
      () => true,
    );
    expect(choices.map((c) => c.section)).toEqual(['standing', 'standing']);
  });

  it('shows the menu for two monsters or one fallen one, and not for one standing (N-4)', () => {
    const standing: CreatureChoice = { id: 'monster-0001', name: 'Goblin 1', section: 'standing' };
    const fallen: CreatureChoice = { id: 'monster-0002', name: 'Goblin 2', section: 'fallen' };
    expect(offersCreatureChoice([])).toBe(false);
    expect(offersCreatureChoice([standing])).toBe(false);
    expect(offersCreatureChoice([{ ...standing, section: 'helpless' }])).toBe(false);
    expect(offersCreatureChoice([fallen])).toBe(true);
    expect(offersCreatureChoice([standing, fallen])).toBe(true);
  });

  it('builds Any, a separator, and the three sections in order, with the checked entry and the names (N-6, N-7, N-10)', () => {
    const chosen: Array<string | null> = [];
    const entries = creatureMenuEntries(
      'goblin',
      [
        { id: 'monster-0004', name: 'Goblin 4', section: 'fallen' },
        { id: 'monster-0001', name: 'Goblin 1', section: 'standing' },
        { id: 'monster-0003', name: 'Goblin 3', section: 'helpless' },
        { id: 'monster-0002', name: 'Goblin 2', section: 'standing' },
      ],
      'monster-0003',
      (id) => chosen.push(id),
    );
    expect(
      entries.map((e) =>
        e.type === 'radio'
          ? `${e.checked ? '*' : ''}${e.ariaLabel ?? e.label}`
          : e.type === 'label'
            ? `[${e.label}]`
            : '---',
      ),
    ).toEqual([
      'Any goblin',
      '---',
      '[Standing]',
      'Goblin 1',
      'Goblin 2',
      '[Helpless]',
      '*Goblin 3, helpless',
      '[Fallen]',
      'Goblin 4, fallen',
    ]);
    const any = entries[0];
    if (any?.type === 'radio') any.onSelect();
    expect(chosen).toEqual([null]);
    const anyChecked = creatureMenuEntries('goblin', [], 'any', () => {})[0];
    expect(anyChecked?.type === 'radio' && anyChecked.checked).toBe(true);
  });

  it('declares a named goblin, and the group again from Any goblin (N-8)', async () => {
    const api = createFakeApi();
    api.rules.mockImplementation(
      async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
    );
    api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, () => null),
    );
    const snapshot = fixtureSnapshot('battle', 'player');
    const view = (snapshot.game as GameState).view;
    const goblins = view.encounter?.groups[0];
    if (!goblins) throw new Error('No group in the fixture.');
    goblins.members = goblins.members.map((m) => (m.id === 'monster-0003' ? { ...m, helpless: true } : m));
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openActions(user, 'Wren');
    const triggers = await within(composer).findAllByRole('button', { name: /^Choose one goblin to / });
    const trigger = triggers[0];
    if (!trigger) throw new Error('No menu.');
    await user.click(trigger);
    expect(await screen.findByRole('menuitemradio', { name: 'Goblin 3, helpless' })).toBeInTheDocument();
    expect(screen.getByText('Standing')).toBeInTheDocument();
    expect(screen.getByText('Helpless')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitemradio', { name: 'Goblin 2' }));
    expect(api.declare).toHaveBeenLastCalledWith(
      expect.any(String),
      'character-0002',
      expect.objectContaining({ target_group_id: 'group-0001', targets: ['monster-0002'] }),
      expect.any(Number),
    );
  });

  it('has no menu when bxapi accepts only one standing goblin (N-4)', async () => {
    const api = createFakeApi();
    api.rules.mockImplementation(
      async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
    );
    api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, (c, target) =>
        c.target_field === 'targets' && target !== 'monster-0001'
          ? { code: 'battle.declaration.unknown_target', params: { reason: 'out_of_reach', target } }
          : null,
      ),
    );
    const { user } = renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player'), api });
    const composer = await openActions(user, 'Wren');
    await within(composer).findByRole('button', { name: /goblins/ });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(composer).queryByRole('button', { name: /^Choose one/ })).toBeNull();
  });

  it('repeats a named blow while the monster lives, and at the group once it is down, gone, or fled (N-14)', () => {
    const blow = {
      action: 'attack' as const,
      target_group_id: 'group-0001',
      targets: ['monster-0002'],
      weapon_id: 'sword',
    };
    const encounter = (status: 'alive' | 'defeated' | 'fled' | null) =>
      ({
        groups: [
          {
            id: 'group-0001',
            members: status === null ? [] : [{ id: 'monster-0002', status, helpless: false }],
          },
        ],
      }) as never;
    expect(repeatableDeclaration(blow, encounter('alive'))).toBe(blow);
    for (const status of ['defeated', 'fled', null] as const)
      expect(repeatableDeclaration(blow, encounter(status))).toEqual({
        action: 'attack',
        target_group_id: 'group-0001',
        weapon_id: 'sword',
      });
    const atAlly = { action: 'cast' as const, spell_id: 'cure_light_wounds', targets: ['character-0001'] };
    expect(repeatableDeclaration(atAlly, encounter(null))).toBe(atAlly);
  });

  it('words a blow at a named monster with the tile verb (N-12)', () => {
    const ctx = emptyContext();
    ctx.monsters['monster-0003'] = { label: 'goblin', name: 'Goblin 3' } as never;
    const gear = {
      wielded: [
        {
          id: 'sling',
          name: 'a sling',
          melee: false,
          missile: true,
          thrown: false,
          reload: false,
          improvised: false,
        },
      ],
      items: [
        { id: 'oil', name: 'flask of oil', kind: 'splash' as const, quantity: 2, magic: false },
        { id: 'staff-1', name: 'Staff of Striking', kind: 'staff' as const, quantity: 1, magic: true },
      ],
    };
    const at = { target_group_id: 'group-0001', targets: ['monster-0003'] };
    expect(describeDeclaration({ action: 'attack', weapon_id: 'sling', ...at }, ctx, gear, 'missile')).toBe(
      'Shoot at Goblin 3 with a sling',
    );
    expect(describeDeclaration({ action: 'use_item', item_id: 'oil', ...at }, ctx, gear)).toMatch(
      /^Throw .* at Goblin 3$/,
    );
    expect(describeDeclaration({ action: 'use_item', item_id: 'staff-1', ...at }, ctx, gear)).toBe(
      'Strike Goblin 3 with the staff of striking',
    );
  });

  it('words a flask the member no longer carries as a throw, from the equipment catalog', () => {
    const ctx = emptyContext();
    ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2 };
    const itemKinds = catalogItemKinds([
      { id: 'oil_flask', item_type: 'gear', combat: { qualities: ['missile', 'splash'] } },
      { id: 'torch', item_type: 'gear', combat: { qualities: ['melee'] } },
    ]);
    expect([...itemKinds]).toEqual([['oil_flask', 'splash']]);
    const empty = { wielded: [], items: [] };
    const throwAt = { action: 'use_item' as const, item_id: 'oil_flask', target_group_id: 'group-0001' };
    expect(describeDeclaration(throwAt, ctx, empty, null, { itemKinds })).toBe(
      'Throw a flask of oil at the goblins',
    );
    expect(describeDeclaration(throwAt, ctx, empty)).toBe('Use a flask of oil on the goblins');
  });
});

describe('declaring for a confused member in a battle by range', () => {
  it('says that the declaration might not happen, for them alone', async () => {
    const snapshot = fixtureSnapshot('battle', 'player');
    const wren = snapshot.game?.view.party.find((member) => member.name === 'Wren');
    if (!wren) throw new Error('No Wren.');
    const hint = 'What you declare for Wren might not happen.';
    const { user, unmount } = renderWithTable(<BattleBoard />, { snapshot });
    expect(within(await openActions(user, 'Wren')).queryByText(hint)).not.toBeInTheDocument();
    unmount();
    resetCombatUi();
    wren.conditions = ['confused'];
    const { user: again } = renderWithTable(<BattleBoard />, { snapshot });
    expect(within(await openActions(again, 'Wren')).getByText(hint)).toBeInTheDocument();
  });

  it('says so beside the name, whoever orders them, until they fall', () => {
    const snapshot = fixtureSnapshot('battle', 'player');
    const [first, second, third] = snapshot.game?.view.party ?? [];
    if (!first || !second || !third) throw new Error('The fixture has too few members.');
    first.conditions = ['confused'];
    third.conditions = ['confused', 'dead'];
    renderWithTable(<BattleBoard />, { snapshot });
    const row = (name: string) =>
      screen.getAllByRole('listitem').filter((li) => within(li).queryByText(name, { exact: true }))[0];
    const badges = [first, second, third].map(
      ({ name }) => row(name)?.textContent?.includes('Confused') ?? null,
    );
    expect(badges).toEqual([true, false, false]);
  });
});

describe('the side a spell for chosen creatures is offered at', () => {
  /** A usage that takes one creature, as the rules catalog states it. */
  const usage = (effect: Record<string, unknown>, save: Record<string, unknown> | null = null) => ({
    key: 'cast',
    display_name: 'Cast',
    prose: '',
    targeting: { mode: 'single' },
    effect,
    save,
  });
  const against = { category: 'spells', effect: 'negates' };
  const none = usage({ kind: 'heal' });

  it.each([
    ['disintegrate', false, usage({ kind: 'kill' }, against), 'Enemies'],
    ['finger of death', true, usage({ kind: 'kill' }, against), 'Enemies'],
    ['charm person', false, usage({ kind: 'condition', condition: 'charmed' }, against), 'Enemies'],
    ['invisibility', false, usage({ kind: 'condition', condition: 'invisible' }), 'Party members'],
    ['cure light wounds', false, usage({ kind: 'heal' }), 'Party members'],
  ])('offers %s at the creatures it is meant for', async (name, reversed, mode, side) => {
    const api = createFakeApi();
    api.rules.mockImplementation(
      async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
    );
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, () => null),
    );
    api.fullCatalog.mockResolvedValue({
      catalog: 'spells',
      total: 1,
      items: [
        {
          id: 'spell',
          name,
          spell_list: 'magic_user',
          level: 1,
          range: '60’',
          duration: 'Instant',
          intro: '',
          modes: [reversed ? none : mode],
          reversed_form: reversed ? { name, modes: [mode] } : null,
        },
      ],
    } as never);
    const snapshot = fixtureSnapshot('battle', 'player');
    const view = (snapshot.game as GameState).view;
    const wren = view.party.find((m) => m.name === 'Wren');
    if (!wren) throw new Error('No Wren.');
    Object.assign(wren, {
      class_id: 'magic_user',
      reverses_at: 'memorize',
      spell_slots: [1, 0, 0, 0, 0, 0],
      memorized_spells: [{ spell_id: 'spell', reversed }],
    });
    const stated = {
      ...areaUsage('none'),
      key: 'cast',
      display_name: 'Cast',
      targeting: 'single' as const,
      min_targets: 1,
      max_targets: 1,
    };
    view.spell_names = { spell: name };
    view.spell_levels = { spell: 1 };
    view.spell_modes = { spell: [stated] };
    view.reversed_spell_names = reversed ? { spell: name } : {};
    view.reversed_spell_modes = reversed ? { spell: [stated] } : {};
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openActions(user, 'Wren');
    await user.click(within(composer).getByRole('radio', { name: 'Cast' }));
    expect(await within(composer).findByRole('group', { name: side })).toBeInTheDocument();
    const other = side === 'Enemies' ? 'Party members' : 'Enemies';
    expect(within(composer).queryByRole('group', { name: other })).not.toBeInTheDocument();
  });
});
