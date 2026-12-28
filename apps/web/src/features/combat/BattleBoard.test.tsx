import { contextFromPlayerView, describeRejection } from '@bxvtt/shared/text';
import type { DeclarationsState, FeedEntry, ResolveFailure } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, ShortcutLayer, usePreferences } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import type { TableStore } from '@/app/table/store';
import { createFakeApi, renderWithTable as renderTable, type FakeApi } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { BattleBoard } from './BattleBoard';
import { CombatActions } from './CombatActions';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { acceptAll, judgeWith } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatUi } from './state';

/**
 * Renders inside a fake table with "Suggest actions" on, because most cases here are about the suggestions. A case
 * about the default passes `suggestActions: false`.
 */
function renderWithTable(...[ui, options = {}]: Parameters<typeof renderTable>) {
  return renderTable(ui, { ...options, preferences: { suggestActions: true, ...options.preferences } });
}

function stubRules(api: FakeApi) {
  // bxapi's preview accepts every quick action unless a test says otherwise.
  api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.rules.mockImplementation(async (path: string) => {
    if (path === 'classes/cleric') return { id: 'cleric', abilities: [{ tag: 'turn_undead' }] } as never;
    if (path.startsWith('classes/')) return { id: path.slice(8), abilities: [] } as never;
    return { abilities: [] } as never;
  });
}

function row(name: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByText(name, { exact: true }));
  if (!item) throw new Error(`No row for ${name}.`);
  return item;
}

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetQuickActions();
  resetJudgements();
});

/**
 * The battle fixture with bxapi's hide and back-stab lists set: on the encounter, and on the preview's projection,
 * or with no projection when `projection` is `null`.
 */
function withLists(lists: {
  role?: 'player' | 'referee';
  encounter?: { can_hide?: string[]; can_back_stab?: string[] };
  projection?: { can_hide?: string[]; can_back_stab?: string[] } | null;
}): Snapshot {
  const snapshot = fixtureSnapshot('battle', lists.role ?? 'player');
  const encounter = snapshot.game?.view.encounter;
  const declarations = snapshot.declarations;
  if (!encounter || !declarations?.projection) throw new Error('The fixture has no encounter or projection.');
  Object.assign(encounter, lists.encounter);
  if (lists.projection === null) declarations.projection = null;
  else Object.assign(declarations.projection, lists.projection);
  return snapshot;
}

/** The battle fixture with every declarer declared, and automatic resolution on or off. */
function everyoneDeclared(role: 'player' | 'referee', autoResolve: boolean): Snapshot {
  const snapshot = fixtureSnapshot('battle', role);
  const declarations = snapshot.declarations as DeclarationsState;
  declarations.declared = [...declarations.declarers];
  for (const id of declarations.declarers)
    declarations.declarations[id] ??= { action: 'hold', character_id: id } as never;
  if (snapshot.table) snapshot.table.settings.auto_resolve = autoResolve;
  return snapshot;
}

/** The battle fixture after the server failed to resolve the round, which everyone has declared for. */
function resolveFailed(role: 'player' | 'referee', failure: ResolveFailure): Snapshot {
  const snapshot = everyoneDeclared(role, true);
  (snapshot.declarations as DeclarationsState).resolve_failed = failure;
  return snapshot;
}

/** The board's footer, which says who still has to declare and what starts the round. */
function footer(): HTMLElement {
  return screen.getByRole('contentinfo');
}

/** A resolved round in the feed, as the server pushes it. */
function roundEntry(snapshot: Snapshot, offset: number, round: number): FeedEntry {
  const last = snapshot.feed.entries.at(-1)?.seq ?? 0;
  return {
    seq: last + offset,
    created_at: '2026-11-22T05:20:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'resolve_battle_round',
    revision: (snapshot.game?.revision ?? 0) + offset,
    session_id: snapshot.game?.session_id ?? '',
    messages: [],
    events: [
      { event_type: 'battle_round', code: 'battle.round.started', visibility: 'player', round },
      {
        event_type: 'damage_dealt',
        code: 'combat.damage.dealt',
        visibility: 'player',
        target_id: 'character-0001',
        attacker_id: 'monster-0001',
        amount: round,
        rolls: [round],
        keys: [],
        non_regenerable: false,
      },
    ] as never,
  };
}

/**
 * Receives a resolved round as the server sends it: the feed entry, then the game state and the declarations at
 * the entry's revision. The board plays a round only once both are here.
 */
function receiveRound(store: TableStore, snapshot: Snapshot, offset: number, round: number): void {
  const entry = roundEntry(snapshot, offset, round);
  if (entry.kind !== 'game') return;
  act(() => {
    store.getState().receive({ type: 'feed', entry });
    const { game, declarations } = store.getState();
    if (game && game.revision < entry.revision)
      store.getState().receive({ type: 'game', game: { ...game, revision: entry.revision } });
    if (declarations?.active && declarations.revision < entry.revision)
      store.getState().receive({
        type: 'declarations',
        declarations: { ...declarations, revision: entry.revision },
      });
  });
}

describe('a round that the server failed to resolve', () => {
  const FAILED =
    "The round didn't resolve. Change an action or try again. If it keeps happening, tell the server host.";

  function both(snapshot: Snapshot) {
    const api = createFakeApi();
    stubRules(api);
    return Object.assign(
      renderWithTable(
        <>
          <BattleBoard />
          <ActionBar aria-label="Party actions">
            <CombatActions />
          </ActionBar>
        </>,
        { snapshot, api },
      ),
      { api },
    );
  }

  it('says so, and gives a referee Resolve now to try again', async () => {
    const { api, user, store } = both(resolveFailed('referee', 'bxapi_error'));
    expect(within(footer()).getByText(FAILED)).toBeInTheDocument();
    expect(screen.queryByText(/resolves now/)).not.toBeInTheDocument();
    await user.click(within(footer()).getByRole('button', { name: 'Resolve now' }));
    // Everyone has declared, so nobody is filled in and nothing asks for confirmation.
    await waitFor(() => expect(api.resolveRound).toHaveBeenCalledWith(store.getState().tableId, false));
    expect(
      within(screen.getByRole('toolbar', { name: 'Party actions' })).getByRole('button', {
        name: 'Resolve now',
      }),
    ).toBeInTheDocument();
  });

  it('tells a player who may not resolve the round whom it waits for', () => {
    const snapshot = resolveFailed('player', 'bxapi_error');
    if (snapshot.table) snapshot.table.settings.caller_user_id = 'usr_someoneelse';
    both(snapshot);
    expect(within(footer()).getByText(FAILED)).toBeInTheDocument();
    expect(footer()).toHaveTextContent(/Waiting for .* to resolve the round\./);
    expect(screen.queryByText(/resolves now/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Resolve/ })).not.toBeInTheDocument();
  });

  it('says that the game service is out of reach in the same words as everywhere else', () => {
    both(resolveFailed('referee', 'bxapi_unavailable'));
    expect(within(footer()).getByText("Can't reach the game service")).toBeInTheDocument();
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
  });

  it('claims that the round resolves again once the failure is gone', () => {
    const { store } = both(resolveFailed('referee', 'bxapi_error'));
    act(() => {
      const { declarations } = store.getState();
      if (declarations)
        store
          .getState()
          .receive({ type: 'declarations', declarations: { ...declarations, resolve_failed: null } });
    });
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve now' })).not.toBeInTheDocument();
  });
});

describe('BattleBoard', () => {
  it('shows a player each saved declaration, and whom the table waits for', () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player'), api });
    expect(within(row('Brenna')).getByText(/Declared:/)).toBeInTheDocument();
    expect(within(row('Brenna')).getByText(/attack the goblins/)).toBeInTheDocument();
    expect(within(row('Brenna')).getByRole('button', { name: "Change Brenna's action" })).toBeInTheDocument();
    expect(within(row('Wren')).getByText('Not declared')).toBeInTheDocument();
    expect(within(row('Osric')).getByText('Waiting for Ruth')).toBeInTheDocument();
    expect(footer()).toHaveTextContent('1 of 4 declared');
    expect(footer()).toHaveTextContent(/Waiting for.*you \(Wren\).*Ruth \(Osric and Tamsin\)/);
    expect(footer()).not.toHaveTextContent('The round resolves');
    // Only a referee can resolve early.
    expect(screen.queryByRole('button', { name: 'Resolve now' })).not.toBeInTheDocument();
  });

  it('draws no box in the strip slot while a player still has to declare, since the rows say so', () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player'), api });
    expect(screen.queryByText('Declare an action for each of your characters.')).not.toBeInTheDocument();
    expect(screen.queryByText('Waiting for the party to declare.')).not.toBeInTheDocument();
    expect(screen.getByText('Not declared')).toBeInTheDocument();
  });

  it('draws no box in the strip slot once all of the viewer’s characters have declared, since the footer says so', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declarations['character-0002'] = { action: 'hold', character_id: 'character-0002' } as never;
    declarations.declared = [...declarations.declared, 'character-0002'];
    renderWithTable(<BattleBoard />, { snapshot, api });
    expect(screen.queryByText('Waiting for the party to declare.')).not.toBeInTheDocument();
    expect(screen.queryByText('Declare an action for each of your characters.')).not.toBeInTheDocument();
    expect(footer()).toHaveTextContent(/Waiting for/);
  });

  it('tells a player who is not the caller who resolves the round once everyone has declared', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = everyoneDeclared('player', false);
    const ruth = snapshot.table?.members.find((m) => m.role === 'referee')?.user_id ?? null;
    if (snapshot.table) snapshot.table.settings.caller_user_id = ruth;
    renderWithTable(<BattleBoard />, { snapshot, api });
    expect(footer()).toHaveTextContent('4 of 4 declared');
    expect(footer()).toHaveTextContent('Waiting for Ruth (the caller) or the referee to resolve the round.');
    expect(screen.queryByRole('button', { name: 'Resolve round' })).not.toBeInTheDocument();
  });

  it('lets the caller resolve the round once everyone has declared, with automatic resolution off', async () => {
    const api = createFakeApi();
    stubRules(api);
    api.resolveRound.mockRejectedValue(new Error('stop here'));
    const { user, store } = renderWithTable(<BattleBoard />, {
      snapshot: everyoneDeclared('player', false),
      api,
    });
    expect(footer()).toHaveTextContent('Everyone has declared.');
    await user.click(screen.getByRole('button', { name: 'Resolve round' }));
    await waitFor(() => expect(api.resolveRound).toHaveBeenCalledWith(store.getState().tableId, false));
  });

  it('shows a referee the same status, with Resolve now', () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'referee'), api });
    expect(within(row('Brenna')).getByText(/Declared:/)).toBeInTheDocument();
    expect(footer()).toHaveTextContent('1 of 4 declared');
    expect(footer()).toHaveTextContent(/Waiting for.*Sam \(Wren\).*you \(Osric and Tamsin\)/);
    expect(footer()).not.toHaveTextContent('The round resolves');
    expect(screen.getByRole('button', { name: 'Resolve now' })).toBeInTheDocument();
  });

  it('shows a referee that everyone has declared and offers to resolve the round', () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<BattleBoard />, { snapshot: everyoneDeclared('referee', false), api });
    expect(footer()).toHaveTextContent('Everyone has declared.');
    expect(screen.getByRole('button', { name: 'Resolve round' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve now' })).not.toBeInTheDocument();
  });

  it('marks the saved choice in the composer, and leaves the row to say what is declared', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player'), api });
    await user.click(within(row('Brenna')).getByRole('button', { name: "Change Brenna's action" }));
    const brenna = screen.getByRole('region', { name: 'Declare for Brenna' });
    // The row already says "Declared:" and offers Change, so the composer doesn't repeat it.
    expect(brenna).not.toHaveTextContent(/has declared/);
    expect(within(row('Brenna')).getByText(/Declared:/)).toBeInTheDocument();
    expect(
      within(brenna).getByRole('button', { name: /^(Attack|Close in and attack): the goblins/ }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('declares the common case in one click', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(await within(row('Wren')).findByRole('button', { name: /goblins/ }));
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      'character-0002',
      expect.objectContaining({ target_group_id: 'group-0001' }),
      expect.any(Number),
    );
  });

  it('offers no quick action until bxapi answers, and none that bxapi refuses', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const wren = snapshot.game?.view.party.find((m) => m.name === 'Wren');
    if (!wren) throw new Error('No Wren in the fixture.');
    // Wren carries only a sling, so her one choice to check is a shot at the goblins.
    wren.inventory = {
      ...wren.inventory,
      wielded: [
        {
          instance_type: 'item',
          quantity: 1,
          template: {
            item_type: 'weapon',
            id: 'sling',
            name: 'Sling',
            qualities: ['blunt', 'missile'],
            missile_ranges: { long: { max_feet: 160 } },
          },
        },
      ],
    };
    let answer: () => void = () => undefined;
    api.previewCandidates.mockImplementation(async (_tableId, candidates) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return judgeWith(candidates, () => ({ code: 'combat.attack.out_of_range' }));
    });
    renderWithTable(<BattleBoard />, { snapshot, api });
    // Wren's shot with the sling is one candidate of one request, at the nearest group.
    await waitFor(() =>
      expect(api.previewCandidates).toHaveBeenCalledWith(
        expect.any(String),
        expect.arrayContaining([
          {
            member_id: 'character-0002',
            declaration: { action: 'attack', weapon_id: 'sling' },
            target_field: 'target_group_id',
            target_ids: ['group-0001'],
          },
        ]),
      ),
    );
    expect(within(row('Wren')).queryByRole('button', { name: /goblins/ })).not.toBeInTheDocument();
    await act(async () => answer());
    // bxapi refused the shot, so Wren's row offers only Actions.
    await waitFor(() => expect(api.previewCandidates).toHaveBeenCalledTimes(1));
    expect(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' })).toBeInTheDocument();
    expect(within(row('Wren')).queryByRole('button', { name: /goblins/ })).not.toBeInTheDocument();
  });

  it('keeps the previous quick button in place, busy, while bxapi answers for the new state', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    let release: () => void = () => undefined;
    let calls = 0;
    api.previewCandidates.mockImplementation(async (_tableId, candidates) => {
      calls += 1;
      if (calls > 1) await new Promise<void>((resolve) => (release = resolve));
      return acceptAll(candidates);
    });
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    const quick = await within(row('Wren')).findByRole('button', { name: /goblins/ });
    expect(quick).not.toHaveAttribute('aria-busy');
    // Another member's declaration changes the state, and bxapi's new answer is out.
    const declarations = snapshot.declarations as DeclarationsState;
    act(() => {
      store.getState().receive({
        type: 'declarations',
        declarations: {
          ...declarations,
          declarations: {
            ...declarations.declarations,
            'character-0003': { action: 'hold', character_id: 'character-0003' } as never,
          },
          declared: [...declarations.declared, 'character-0003'],
        },
      });
    });
    await waitFor(() => expect(calls).toBe(2));
    const waiting = within(row('Wren')).getByRole('button', { name: /goblins/ });
    expect(waiting).toHaveAttribute('aria-busy', 'true');
    await user.click(waiting);
    expect(api.declare).not.toHaveBeenCalled();
    await act(async () => release());
    await waitFor(() =>
      expect(within(row('Wren')).getByRole('button', { name: /goblins/ })).not.toHaveAttribute('aria-busy'),
    );
  });

  it('declares from the composer', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Hold' }));
    await user.click(within(composer).getByRole('button', { name: 'Hold this round' }));
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      'character-0002',
      { action: 'hold' },
      expect.any(Number),
    );
  });

  /** The battle fixture with Wren wielding a dagger, far behind the others. */
  function farWren() {
    const snapshot = fixtureSnapshot('battle', 'player');
    const view = snapshot.game?.view;
    const encounter = view?.encounter;
    const group = encounter?.groups[0];
    const wren = view?.party.find((m) => m.id === 'character-0002');
    if (!encounter || !group || !wren) throw new Error('No group in the fixture.');
    group.member_distance_feet['character-0002'] = 400;
    group.front_rank = [];
    encounter.advance_feet = { ...encounter.advance_feet, 'character-0002': -300 };
    wren.inventory = {
      ...wren.inventory,
      wielded: [
        {
          instance_type: 'item',
          template: { item_type: 'weapon', id: 'dagger', name: 'Dagger', qualities: ['melee', 'missile'] },
          quantity: 1,
        },
      ],
    };
    return snapshot;
  }

  async function openAttack(user: ReturnType<typeof renderWithTable>['user']) {
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Attack' }));
    return composer;
  }

  it('offers the first attack the preview accepts at a group, and words it from the melee or missile answer', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = farWren();
    // bxapi refuses Wren's attack from where she stands, and accepts a close that stops short and throws.
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(
        candidates,
        (c) =>
          c.declaration.action === 'attack' && c.declaration.move !== 'close'
            ? { code: 'combat.attack.out_of_range' }
            : null,
        'missile',
      ),
    );
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openAttack(user);
    const close = await within(composer).findByRole('button', { name: /^Close in and throw: the goblins/ });
    expect(close).not.toHaveAttribute('aria-disabled');
    expect(close).toHaveAccessibleDescription('Closes in, then throws a dagger.');
    await user.click(close);
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      'character-0002',
      {
        action: 'attack',
        weapon_id: 'dagger',
        move: 'close',
        target_group_id: 'group-0001',
      },
      expect.any(Number),
    );
  });

  it('marks a group the member can’t reach with Too far, and says why to a screen reader only', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = farWren();
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, () => ({
        code: 'combat.attack.out_of_reach',
        params: { character: 'character-0002', distance_feet: 400 },
      })),
    );
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openAttack(user);
    const tile = await within(composer).findByRole('button', { name: /^Close in and attack: the goblins/ });
    await waitFor(() => expect(tile).toHaveAttribute('aria-disabled', 'true'));
    expect(within(tile).getByText('Too far').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(tile).toHaveAccessibleDescription(/Wren/);
    expect(tile).not.toHaveTextContent(/Closes in/);
  });

  it('disables a group with the refusal’s text for any other refusal', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = farWren();
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, () => ({
        code: 'battle.declaration.weapon_not_wielded',
        params: { character: 'character-0002' },
      })),
    );
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openAttack(user);
    const tile = await within(composer).findByRole('button', { name: /: the goblins/ });
    await waitFor(() => expect(tile).toHaveAttribute('aria-disabled', 'true'));
    expect(within(tile).queryByText('Too far')).toBeNull();
    expect(tile.textContent).toMatch(/Wren/);
  });

  it('keeps every group open when the preview fails', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = farWren();
    api.previewCandidates.mockRejectedValue(new Error('down'));
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openAttack(user);
    await waitFor(() => expect(api.previewCandidates).toHaveBeenCalled());
    expect(within(composer).getByRole('button', { name: /: the goblins/ })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  /** The battle fixture with Wren as a magic-user whose magic missile shoots three missiles. */
  function missileCaster() {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const view = snapshot.game?.view;
    const wren = view?.party.find((m) => m.id === 'character-0002');
    const goblins = view?.encounter?.groups[0]?.members ?? [];
    if (!view || !wren || goblins.length < 2) throw new Error('The fixture needs two goblins.');
    Object.assign(wren, {
      class_id: 'magic_user',
      spell_book: ['magic_missile'],
      memorized_spells: [{ spell_id: 'magic_missile' }],
      missile_counts: { magic_missile: 3 },
    });
    view.spell_names = { ...view.spell_names, magic_missile: 'Magic Missile' };
    view.spell_modes = {
      ...view.spell_modes,
      magic_missile: [
        {
          key: 'missiles',
          display_name: 'Missiles',
          manual: false,
          targeting: 'up_to_n',
          min_targets: 1,
          max_targets: null,
          one_target_per_missile: true,
          scroll_missile_count: 1,
          accepts_cells: false,
          accepts_doors: false,
          target_group: 'none',
        },
      ],
    };
    api.fullCatalog.mockResolvedValue({
      catalog: 'spells',
      total: 1,
      items: [
        {
          id: 'magic_missile',
          name: 'Magic Missile',
          spell_list: 'magic_user',
          level: 1,
          range: '150 feet',
          duration: 'Instant',
          intro: 'Missiles of force.',
          modes: [
            {
              key: 'missiles',
              display_name: 'Missiles',
              prose: 'Missiles of force.',
              effect: { kind: 'damage' },
            },
          ],
        },
      ],
    } as never);
    return { api, snapshot, view, goblins };
  }

  it('aims one picker per magic missile, each at the first goblin the preview accepts', async () => {
    const { api, snapshot, goblins } = missileCaster();
    const first = goblins[0]?.id ?? '';
    // bxapi judges each goblin alone, as a target for one missile, and the first goblin is too far.
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, (c, target) =>
        c.declaration.action === 'cast' && target === first
          ? { code: 'magic.cast.out_of_range', params: { character: 'character-0002', target } }
          : null,
      ),
    );
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Cast' }));
    expect(await within(composer).findByText('Missiles')).toBeInTheDocument();
    const pickers = within(composer).getAllByRole('combobox', { name: /^Missile \d$/ });
    expect(pickers.map((p) => p.getAttribute('aria-label'))).toEqual(['Missile 1', 'Missile 2', 'Missile 3']);
    const second = goblins[1]?.id ?? '';
    const cast = await within(composer).findByRole('button', { name: /^Cast magic missile at 3 targets/i });
    await waitFor(() => expect(cast).not.toHaveAttribute('aria-disabled'));
    await user.click(cast);
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      'character-0002',
      {
        action: 'cast',
        spell_id: 'magic_missile',
        spell_mode: 'missiles',
        targets: [second, second, second],
      },
      expect.any(Number),
    );
  });

  it("aims as many pickers as the chosen usage's own count says, not the first usage's", async () => {
    const { api, snapshot, view } = missileCaster();
    const wren = view.party.find((m) => m.id === 'character-0002');
    const usages = view.spell_modes?.magic_missile;
    const missiles = usages?.[0];
    if (!wren || !usages || !missiles) throw new Error('The fixture needs a missile usage.');
    usages.push({ ...missiles, key: 'volley', display_name: 'Volley' });
    // The view states a count for each usage that shoots missiles. `missile_counts` still says three, the first.
    Object.assign(wren, { mode_missile_counts: { magic_missile: { missiles: 3, volley: 5 } } });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Cast' }));
    expect(await within(composer).findAllByRole('combobox', { name: /^Missile \d$/ })).toHaveLength(3);
    await user.click(within(composer).getByRole('radio', { name: 'Volley' }));
    expect(await within(composer).findAllByRole('combobox', { name: /^Missile \d$/ })).toHaveLength(5);
  });

  it('gives a missile option refused for another reason the refusal as its description', async () => {
    const { api, snapshot, view, goblins } = missileCaster();
    const first = goblins[0]?.id ?? '';
    const invisible = {
      code: 'battle.declaration.invisible_target',
      params: { character: 'character-0002', target: first },
    };
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, (c, target) =>
        c.declaration.action === 'cast' && target === first ? invisible : null,
      ),
    );
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Cast' }));
    const [picker] = await within(composer).findAllByRole('combobox', { name: /^Missile \d$/ });
    if (!picker) throw new Error('No picker.');
    await waitFor(() => expect(api.previewCandidates).toHaveBeenCalled());
    await user.click(picker);
    const options = await screen.findAllByRole('option');
    const refused = options.find((o) => o.getAttribute('aria-disabled') === 'true');
    expect(refused).toHaveTextContent(describeRejection(invisible, contextFromPlayerView(view)));
  });

  it("marks the viewer's own members Yours, a referee's seat included, and names other players", () => {
    const api = createFakeApi();
    stubRules(api);
    const player = renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player'), api });
    expect(within(row('Wren')).getByText('Yours')).toBeInTheDocument();
    expect(within(row('Osric')).queryByText('Yours')).toBeNull();
    player.unmount();
    // The referee holds Osric's and Tamsin's seats.
    renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'referee'), api });
    expect(within(row('Osric')).getByText('Yours')).toBeInTheDocument();
    expect(within(row('Wren')).queryByText('Yours')).toBeNull();
  });

  it('shows a refused declaration next to its member', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.refusals = [
      {
        member_id: 'character-0001',
        code: 'battle.declaration.not_in_front_rank',
        params: { character: 'character-0001' },
      },
    ];
    renderWithTable(<BattleBoard />, { snapshot, api });
    const line = within(row('Brenna')).getByText(/front rank/);
    // The line is a polite live region, so a new refusal is announced without interrupting.
    expect(line).toHaveAttribute('aria-live', 'polite');
  });

  it('separates the gaps from the advances and announces each range refusal once', async () => {
    const snapshot = everyoneDeclared('player', false);
    const view = snapshot.game?.view;
    const declarations = snapshot.declarations;
    const encounter = view?.encounter;
    const group = encounter?.groups[0];
    if (!view || !group || !encounter || !declarations?.projection) throw new Error('Missing battle');
    view.location = { kind: 'wilderness' };
    const first = 'character-0001',
      second = 'character-0002';
    group.distance_feet = 360;
    group.member_distance_feet = { [first]: 300, [second]: 420 };
    encounter.advance_feet = { [first]: 60, [second]: -60 };
    declarations.projection.advance_feet = { [first]: 120, [second]: -60 };
    Object.assign(declarations.declarations[second] ?? {}, {
      action: 'attack',
      weapon_id: 'dagger',
      target_group_id: group.id,
    });
    declarations.refusals = [
      {
        member_id: first,
        code: 'combat.attack.out_of_reach',
        params: { character: first, distance_feet: 240 },
      },
      {
        member_id: second,
        code: 'combat.attack.out_of_range',
        params: { character: second, distance_feet: 420 },
      },
    ];
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    expect(screen.getByRole('figure', { name: 'Range track, -60 to 360 feet' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Wren, 60 feet behind the party line' })).toBeVisible();
    expect(
      screen.getByRole('img', { name: 'Brenna after the move, 120 feet ahead of the party line' }),
    ).toBeVisible();
    for (const [name, gap] of [
      ['Brenna', 300],
      ['Wren', 420],
    ] as const) {
      const action = within(row(name));
      expect(action.getByText('Too far')).toBeVisible();
      expect(action.getByText(`Distance ${gap} feet`)).toBeVisible();
      expect(action.getByText(/would be/)).toHaveClass('visually-hidden');
    }
    expect(within(row('Brenna')).getByText('Advance to 120 feet')).toBeVisible();
    expect(footer()).toHaveTextContent('Brenna and Wren need different actions');
    await user.click(within(row('Brenna')).getByRole('button', { name: "Change Brenna's action" }));
    const composer = within(screen.getByRole('region', { name: 'Declare for Brenna' }));
    expect(composer.getByText('Distance 300 feet')).toBeVisible();
    expect(composer.getByText('Advance to 120 feet')).toBeVisible();
    await user.click(composer.getByRole('radio', { name: 'Move' }));
    expect(composer.getByRole('button', { name: 'Retreat' })).toHaveAccessibleDescription(
      'A failed attempt to escape can cost the party a day.',
    );
  });

  it('keeps the round from resolving while the preview refuses a declaration, and says who has to change', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = everyoneDeclared('player', false);
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.refusals = [
      {
        member_id: 'character-0001',
        code: 'combat.attack.out_of_reach',
        params: { character: 'character-0001', distance_feet: 40 },
      },
    ];
    renderWithTable(<BattleBoard />, { snapshot, api });
    const resolve = screen.getByRole('button', { name: 'Resolve round' });
    expect(resolve).toHaveAttribute('aria-disabled', 'true');
    expect(resolve).toHaveAccessibleDescription('Brenna needs a different action first.');
    expect(footer()).toHaveTextContent('Brenna needs a different action before the round can resolve.');
  });

  it("marks a refused member's row as won't work, with the reason as the Change button's description", () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.refusals = [
      {
        member_id: 'character-0001',
        code: 'battle.declaration.not_in_front_rank',
        params: { character: 'character-0001' },
      },
    ];
    renderWithTable(<BattleBoard />, { snapshot, api });
    const brenna = row('Brenna');
    expect(brenna).toHaveTextContent(/Won't work: Close in and attack the goblins/);
    expect(within(brenna).queryByText(/Declared:/)).not.toBeInTheDocument();
    const change = within(brenna).getByRole('button', { name: "Change Brenna's action" });
    expect(change).toHaveAccessibleDescription(/Brenna isn't in the front rank/);
    // The note that the round waits sits in the footer's polite live region, not in an alert on the row.
    expect(within(brenna).queryByRole('alert')).not.toBeInTheDocument();
    const note = within(footer()).getByText('Brenna needs a different action before the round can resolve.');
    expect(note.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('shows the refusal once in the composer, under the saved choice, or as a line at the top on another tab', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.refusals = [
      {
        member_id: 'character-0001',
        code: 'battle.declaration.not_in_front_rank',
        params: { character: 'character-0001' },
      },
    ];
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Brenna')).getByRole('button', { name: "Change Brenna's action" }));
    const composer = screen.getByRole('region', { name: 'Declare for Brenna' });
    const saved = within(composer).getByRole('button', {
      name: /^(Attack|Close in and attack): the goblins/,
    });
    expect(saved).toHaveAttribute('aria-pressed', 'true');
    expect(saved).toHaveAccessibleDescription(/Brenna isn't in the front rank/);
    expect(composer.textContent?.match(/Brenna isn't in the front rank/g)).toHaveLength(1);
    await user.click(within(composer).getByRole('radio', { name: 'Move' }));
    // On another tab it shows once at the top, as a line, not a banner, and the row's live region speaks it.
    expect(composer.textContent?.match(/Brenna isn't in the front rank/g)).toHaveLength(1);
    expect(within(composer).queryByRole('status')).not.toBeInTheDocument();
    expect(within(composer).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('lets the round resolve when a refusal names a member who can no longer act', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = everyoneDeclared('player', false);
    const declarations = snapshot.declarations as DeclarationsState;
    // Tamsin fell, so she isn't a declarer any more, and a stale refusal still names her.
    declarations.declarers = declarations.declarers.filter((id) => id !== 'character-0004');
    declarations.declared = [...declarations.declarers];
    declarations.refusals = [
      {
        member_id: 'character-0004',
        code: 'combat.attack.out_of_reach',
        params: { character: 'character-0004', distance_feet: 40 },
      },
    ];
    renderWithTable(<BattleBoard />, { snapshot, api });
    const resolve = screen.getByRole('button', { name: 'Resolve round' });
    expect(resolve).not.toHaveAttribute('aria-disabled');
    expect(footer()).not.toHaveTextContent(/needs a different action/);
  });

  it('keeps Resolve round unavailable after bxapi refused the round as a whole, until an action changes', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = everyoneDeclared('player', false);
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.refusals = [
      { member_id: null, code: 'combat.attack.out_of_reach', params: { distance_feet: 40 } },
    ];
    renderWithTable(<BattleBoard />, { snapshot, api });
    const resolve = screen.getByRole('button', { name: 'Resolve round' });
    expect(resolve).toHaveAttribute('aria-disabled', 'true');
    expect(resolve).toHaveAccessibleDescription("The round can't resolve until an action changes.");
  });

  it("says when the actions can't be checked, as a polite status, and keeps Resolve round available", () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = everyoneDeclared('player', false);
    (snapshot.declarations as DeclarationsState).preview_unavailable = true;
    renderWithTable(<BattleBoard />, { snapshot, api });
    const line = within(footer()).getByRole('status');
    expect(line).toHaveTextContent("Actions can't be checked right now.");
    expect(within(footer()).queryByRole('alert')).not.toBeInTheDocument();
    const resolve = screen.getByRole('button', { name: 'Resolve round' });
    expect(resolve).not.toHaveAttribute('aria-disabled');
    expect(resolve).not.toHaveAccessibleDescription();
  });

  it('says nothing about checking while the actions can be checked', () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<BattleBoard />, { snapshot: everyoneDeclared('player', false), api });
    expect(within(footer()).queryByText(/can't be checked/)).not.toBeInTheDocument();
  });

  it("marks a hiding member without saying whether the hide worked, and offers the hide to the view's list", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const encounter = snapshot.game?.view.encounter;
    if (!encounter) throw new Error('No encounter in the fixture.');
    encounter.can_hide = ['character-0002'];
    encounter.hiding = ['character-0001'];
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    expect(within(row('Brenna')).getByText('Hiding')).toBeInTheDocument();
    expect(within(row('Wren')).queryByText('Hiding')).not.toBeInTheDocument();
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Hide' }));
    await user.click(within(composer).getByRole('button', { name: 'Hide in shadows' }));
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      'character-0002',
      { action: 'hide' },
      expect.any(Number),
    );
  });

  it("keeps the Hide tab for a member's own saved hide when the lists leave her out, and shows the refusal", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({ encounter: { can_hide: [] }, projection: { can_hide: [] } });
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declarations['character-0002'] = { character_id: 'character-0002', action: 'hide' } as never;
    declarations.declared = [...declarations.declared, 'character-0002'];
    declarations.refusals = [
      {
        member_id: 'character-0002',
        code: 'battle.declaration.hide_in_front_rank',
        params: { character: 'character-0002' },
      },
    ];
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    // The row names the hide as the button did, not as "An action", and says why it won't work.
    expect(row('Wren')).toHaveTextContent(/Won't work: Hide in shadows/);
    expect(
      within(row('Wren')).getAllByText(/Wren will be in the front rank this round/).length,
    ).toBeGreaterThan(0);
    await user.click(within(row('Wren')).getByRole('button', { name: "Change Wren's action" }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    expect(within(composer).getByRole('radio', { name: 'Hide' })).toBeChecked();
    await user.click(within(composer).getByRole('button', { name: 'Hide in shadows' }));
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      'character-0002',
      { action: 'hide' },
      expect.any(Number),
    );
  });

  it("offers Hide from the encounter's list when there is no preview, and to no one else", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({
      role: 'referee',
      encounter: { can_hide: ['character-0002'] },
      projection: null,
    });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: /Declare for Wren|Actions/ }));
    expect(
      within(screen.getByRole('region', { name: 'Declare for Wren' })).getByRole('radio', { name: 'Hide' }),
    ).toBeInTheDocument();
    await user.click(within(row('Tamsin')).getByRole('button', { name: /Declare for Tamsin|Actions/ }));
    expect(
      within(screen.getByRole('region', { name: 'Declare for Tamsin' })).queryByRole('radio', {
        name: 'Hide',
      }),
    ).not.toBeInTheDocument();
  });

  it("reads Back-stab from the preview's list over the encounter's, and shows a thief's Hide tab either way", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({
      encounter: { can_hide: ['character-0002'], can_back_stab: [] },
      projection: { can_hide: [], can_back_stab: ['character-0002'] },
    });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    expect(within(composer).getByRole('radio', { name: 'Hide' })).toBeInTheDocument();
    await user.click(within(composer).getByRole('radio', { name: 'Attack' }));
    expect(within(composer).getByRole('checkbox', { name: 'Back-stab' })).toBeChecked();
  });

  it("shows no Back-stab to a member the lists leave out, unless it's her own saved choice", async () => {
    const api = createFakeApi();
    stubRules(api);
    const empty = withLists({ encounter: { can_back_stab: [] }, projection: { can_back_stab: [] } });
    const first = renderWithTable(<BattleBoard />, { snapshot: empty, api });
    await first.user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    let composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await first.user.click(within(composer).getByRole('radio', { name: 'Attack' }));
    expect(within(composer).queryByRole('checkbox', { name: 'Back-stab' })).not.toBeInTheDocument();
    first.unmount();

    const saved = withLists({ encounter: { can_back_stab: [] }, projection: { can_back_stab: [] } });
    const declarations = saved.declarations as DeclarationsState;
    declarations.declarations['character-0002'] = {
      character_id: 'character-0002',
      action: 'attack',
      target_group_id: 'group-0001',
      move: 'close',
      back_stab: true,
    } as never;
    declarations.declared = [...declarations.declared, 'character-0002'];
    const second = renderWithTable(<BattleBoard />, { snapshot: saved, api });
    await second.user.click(within(row('Wren')).getByRole('button', { name: "Change Wren's action" }));
    composer = screen.getByRole('region', { name: 'Declare for Wren' });
    expect(within(composer).getByRole('checkbox', { name: 'Back-stab' })).toBeChecked();
  });

  it('keeps the open Hide tab, and disables the hide with bxapi’s reason when the plan puts her in the front rank', async () => {
    const api = createFakeApi();
    stubRules(api);
    let frontRank = false;
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, (c) =>
        frontRank && c.declaration.action === 'hide'
          ? { code: 'battle.declaration.hide_in_front_rank', params: { character: 'character-0002' } }
          : null,
      ),
    );
    const snapshot = withLists({ projection: { can_hide: ['character-0002'] } });
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Hide' }));
    const hide = within(composer).getByRole('button', { name: 'Hide in shadows' });
    expect(hide).not.toHaveAttribute('aria-disabled', 'true');
    // Another member's planned move puts Wren in the front rank, so bxapi refuses her hide.
    frontRank = true;
    const declarations = structuredClone(store.getState().declarations) as DeclarationsState;
    declarations.declarations['character-0003'] = { character_id: 'character-0003', action: 'hold' } as never;
    if (declarations.projection) declarations.projection.can_hide = [];
    act(() => store.getState().receive({ type: 'declarations', declarations }));
    await waitFor(() => expect(hide).toHaveAttribute('aria-disabled', 'true'));
    expect(hide).toHaveAccessibleDescription('Wren will be in the front rank this round.');
    expect(within(composer).getByRole('radio', { name: 'Hide' })).toBeChecked();
  });

  it('offers no hide to a member who is not in can_hide', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({
      role: 'referee',
      encounter: { can_hide: [] },
      projection: { can_hide: [] },
    });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Tamsin')).getByRole('button', { name: /Declare for Tamsin|Actions/ }));
    const composer = screen.getByRole('region', { name: 'Declare for Tamsin' });
    expect(within(composer).queryByRole('radio', { name: 'Hide' })).not.toBeInTheDocument();
  });

  it("offers a back-stab to a member in the encounter's can_back_stab when there is no preview", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({ encounter: { can_back_stab: ['character-0002'] }, projection: null });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Attack' }));
    expect(within(composer).getByRole('checkbox', { name: /Back-stab/ })).toBeInTheDocument();
  });

  it('offers a member in can_back_stab a back-stab as the quick action, and starts the Back-stab box checked', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({ projection: { can_back_stab: ['character-0002'] } });
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    // The goblins stand 30 feet off, within Wren's move, so bxapi accepts a back-stab only once she closes in.
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, (c) =>
        c.declaration.move === 'close' ? null : { code: 'combat.attack.out_of_reach' },
      ),
    );
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    const quick = await within(row('Wren')).findByRole('button', {
      name: 'Close in and back-stab the goblins',
    });
    await user.click(quick);
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      'character-0002',
      expect.objectContaining({ action: 'attack', target_group_id: 'group-0001', back_stab: true }),
      expect.any(Number),
    );
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Attack' }));
    const box = within(composer).getByRole('checkbox', { name: 'Back-stab' });
    expect(box).toBeChecked();
    // The lists alone don't say what makes it legal.
    expect(box).not.toHaveAccessibleDescription();
  });

  describe('a back-stab', () => {
    /** Wren may back-stab, after these facts of the encounter, and has or hasn't declared it. */
    async function stabbing(facts: { hiding?: string[]; party_free_round?: boolean }, saved = false) {
      const api = createFakeApi();
      stubRules(api);
      const snapshot = withLists({ projection: { can_back_stab: ['character-0002'] } });
      Object.assign(snapshot.game?.view.encounter ?? {}, facts);
      const declarations = snapshot.declarations as DeclarationsState;
      if (saved) {
        declarations.declared = ['character-0002'];
        declarations.declarations['character-0002'] = {
          character_id: 'character-0002',
          action: 'attack',
          target_group_id: 'group-0001',
          back_stab: true,
        } as never;
      }
      api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
        judgeWith(candidates, () => null),
      );
      const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
      const offer = saved
        ? await within(row('Wren')).findByText(/ack-stab the goblins/)
        : await within(row('Wren')).findByRole('button', { name: /ack-stab the goblins/ });
      const label = saved ? offer.textContent : offer.getAttribute('aria-label') || offer.textContent;
      await user.click(within(row('Wren')).getByRole('button', { name: /^(Actions for Wren|Change Wren)/ }));
      const composer = screen.getByRole('region', { name: 'Declare for Wren' });
      await user.click(within(composer).getByRole('radio', { name: 'Attack' }));
      return { label, box: within(composer).getByRole('checkbox', { name: 'Back-stab' }) };
    }

    it.each([false, true])('is conditional after a hide, saved: %s', async (saved) => {
      const { label, box } = await stabbing({ hiding: ['character-0002'] }, saved);
      expect(label).toMatch(/Back-stab the goblins if hidden$/);
      expect(box).toHaveAccessibleDescription('Back-stab if Wren is hidden.');
    });

    it.each([false, true])('is certain in the free round, even after a hide, saved: %s', async (saved) => {
      const { label, box } = await stabbing({ hiding: ['character-0002'], party_free_round: true }, saved);
      expect(label).toMatch(/Back-stab the goblins$/);
      expect(box).toHaveAccessibleDescription('Strike by surprise.');
    });
  });

  it('keeps the condition of a back-stab from hiding while its round plays, after the hide is over', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const encounter = snapshot.game?.view.encounter;
    const declarations = snapshot.declarations;
    if (!encounter || !declarations) throw new Error('No encounter in the fixture.');
    encounter.hiding = ['character-0001'];
    declarations.declarations['character-0001'] = {
      character_id: 'character-0001',
      action: 'attack',
      target_group_id: 'group-0001',
      move: 'close',
      back_stab: true,
    } as never;
    const { store } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'full', playbackSpeed: 'slow' },
    });
    const words = 'Close in and back-stab the goblins if hidden';
    expect(within(row('Brenna')).getByText(words)).toBeInTheDocument();
    receiveRound(store, snapshot, 1, 1);
    act(() => {
      const next = structuredClone(store.getState().game);
      if (!next?.view.encounter) throw new Error('No encounter in the fixture.');
      next.view.encounter.hiding = [];
      next.revision += 1;
      store.getState().receive({ type: 'game', game: next });
    });
    expect(await screen.findByText('Round 1 begins.')).toBeInTheDocument();
    expect(store.getState().game?.view.encounter?.hiding).toEqual([]);
    expect(within(row('Brenna')).getByText(words)).toBeInTheDocument();
  });

  it('offers a thief outside can_back_stab the usual quick action, not a back-stab', async () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<BattleBoard />, { snapshot: withLists({ projection: { can_back_stab: [] } }), api });
    expect(await within(row('Wren')).findByRole('button', { name: /goblins/ })).toBeInTheDocument();
    expect(within(row('Wren')).queryByRole('button', { name: /^Back-stab/ })).not.toBeInTheDocument();
  });

  it('judges the Close in tile with the preview, and disables it only on its refusal', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({ role: 'referee' });
    const view = snapshot.game?.view;
    const group = view?.encounter?.groups[0];
    if (!view || !group) throw new Error('No group in the fixture.');
    // Wren already stands in the goblins' front rank. The client doesn't judge that: bxapi does.
    group.front_rank = ['character-0002'];
    const refusal = { code: 'battle.declaration.cannot_move', params: { character: 'character-0002' } };
    let refuseClose = false;
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, (c) => (refuseClose && c.declaration.action === 'move' ? refusal : null)),
    );
    const { user, unmount } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: /Declare for Wren|Actions/ }));
    let composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Move' }));
    const open = await within(composer).findByRole('button', { name: /^Close in on/ });
    await waitFor(() => expect(api.previewCandidates).toHaveBeenCalled());
    expect(open).not.toHaveAttribute('aria-disabled');
    unmount();
    resetJudgements();
    resetQuickActions();
    refuseClose = true;
    const second = renderWithTable(<BattleBoard />, { snapshot, api });
    await second.user.click(within(row('Wren')).getByRole('button', { name: /Declare for Wren|Actions/ }));
    composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await second.user.click(within(composer).getByRole('radio', { name: 'Move' }));
    const close = within(composer).getByRole('button', { name: /^Close in on/ });
    await waitFor(() => expect(close).toHaveAttribute('aria-disabled', 'true'));
    expect(close).toHaveAccessibleDescription(describeRejection(refusal, contextFromPlayerView(view)));
    const retreat = within(composer).getByRole('button', { name: 'Retreat' });
    expect(retreat).toHaveAccessibleDescription('Turn and run.');
    // The trade-places choice has a visible label, and its options are the members.
    const trade = within(composer).getByRole('combobox', { name: 'Trade places with' });
    expect(within(composer).getByText('Trade places with')).toBeVisible();
    await second.user.click(trade);
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([
      'No one',
      'Brenna',
      'Osric',
      'Tamsin',
    ]);
  });

  it('says on the Hide tab who rolls in secret, without restating who may hide', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Hide' }));
    expect(within(composer).getByText('The referee rolls in secret.')).toBeInTheDocument();
    expect(composer).not.toHaveTextContent(/front rank/);
  });

  it('marks where a member will stand after the declared moves', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.projection = {
      advance_feet: { 'character-0001': 35, 'character-0002': 0, 'character-0003': 0, 'character-0004': 0 },
      front_rank: { 'group-0001': ['character-0001'] },
      can_hide: [],
      can_back_stab: [],
    };
    renderWithTable(<BattleBoard />, { snapshot, api });
    expect(
      screen.getAllByText(/^Brenna, .*will move to 35 feet past the party line$/).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/^Wren, .*will (move|fall back)/)).not.toBeInTheDocument();
  });

  it('marks each planned place with a faded portrait in a ring, and draws no line to it', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.projection = {
      advance_feet: { 'character-0001': 35, 'character-0002': 20, 'character-0003': 0, 'character-0004': 0 },
      front_rank: { 'group-0001': ['character-0001', 'character-0002'] },
      can_hide: [],
      can_back_stab: [],
    };
    const { container } = renderWithTable(<BattleBoard />, { snapshot, api });
    // Every element styled for the plan is a marker, one per mover, so no connector line joins them.
    const planned = [...container.querySelectorAll('[class*="planned"]')];
    expect(planned).toHaveLength(2);
    for (const marker of planned) {
      expect(marker).toHaveAttribute('aria-hidden', 'true');
      expect(marker.querySelector('svg')).not.toBeNull();
    }
  });

  it('lets the referee resolve early after a confirmation, holding for the rest', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'referee');
    api.resolveRound.mockRejectedValue(new Error('stop here'));
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Resolve now' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(/Wren, Osric, and Tamsin haven't declared/);
    await user.click(within(dialog).getByRole('button', { name: 'Resolve now' }));
    await waitFor(() => expect(api.resolveRound).toHaveBeenCalledWith(store.getState().tableId, true));
  });

  it('plays a resolved round back, and sums it up at once with reduced motion', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store, user } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'reduce' },
    });
    receiveRound(store, snapshot, 1, 2);
    expect(await screen.findByText('Round 2 result')).toBeInTheDocument();
    expect(screen.getByText('2 damage taken')).toBeInTheDocument();
    // A replay starts paused, so a viewer who reduces motion steps through it.
    await user.click(screen.getByRole('button', { name: 'Replay' }));
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(screen.getByText('Round 2 begins.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Step forward' }));
    expect(screen.getByText(/Brenna takes 2 damage|2 damage/)).toBeInTheDocument();
  });

  it('pauses a round, and a round that resolves meanwhile replaces it, still paused, with the old one a step back', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store, user } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'full', playbackSpeed: 'slow', startPaused: false },
    });
    receiveRound(store, snapshot, 1, 2);
    expect(await screen.findByText('Round 2 begins.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    // The button's text is the one signal of the state.
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(screen.queryByText('Paused')).not.toBeInTheDocument();

    // Another player declared and the next round resolved while this viewer was paused.
    receiveRound(store, snapshot, 2, 3);
    expect(await screen.findByText('Round 3 begins.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    // Until the playback rests, the footer names the round on screen, not the next round's count (D-9).
    expect(footer()).toHaveTextContent('Round 3 is playing');
    expect(footer()).not.toHaveTextContent('declared');

    // One step back reaches the end of the round that was replaced.
    await user.click(screen.getByRole('button', { name: 'Step back' }));
    expect(screen.queryByText('Round 3 begins.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    // Round 3 hasn't played yet, so the rows and the footer still offer nothing for round 4.
    expect(footer()).toHaveTextContent('Round 2 is playing');
    expect(footer()).not.toHaveTextContent('declared');

    // Skip lands on the summary of the newest round.
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Round 3 result')).toBeInTheDocument();
  });

  it('shows the round being played in the rows and the footer until its playback rests (D-9)', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const encounter = snapshot.game?.view.encounter;
    if (!encounter) throw new Error('No encounter in the fixture.');
    encounter.hiding = ['character-0001'];
    // bxapi counts the rounds that resolved, so round 1 is declared at round 0, as the fixture has it (N-1).
    expect((snapshot.declarations as DeclarationsState).round).toBe(0);
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { store, user } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'full', playbackSpeed: 'slow' },
    });
    expect(within(row('Brenna')).getByText('Hiding')).toBeInTheDocument();
    // A keyboard user is on Brenna's Change button when the round resolves.
    within(row('Brenna')).getByRole('button', { name: "Change Brenna's action" }).focus();
    // Round 1 resolves: Brenna's attack on the goblins is the declaration this round played.
    receiveRound(store, snapshot, 1, 1);
    expect(await screen.findByText('Round 1 begins.')).toBeInTheDocument();
    // Before the server's declarations for round 2 arrive, the board reads round 1's from what it remembered.
    expect(within(row('Brenna')).getByText(/attack the goblins/)).toBeInTheDocument();
    // Then they arrive as the server sends them: round 1 resolved, its declarations in `previous`, with a hold the
    // referee filled in for Wren, and none yet for round 2.
    act(() => {
      const declarations = store.getState().declarations;
      if (!declarations) throw new Error('No declarations.');
      store.getState().receive({
        type: 'declarations',
        declarations: {
          ...declarations,
          round: 1,
          declared: [],
          declarations: {},
          previous: {
            'character-0001': { action: 'attack', target_group_id: 'group-0001', move: 'close' },
            'character-0002': { action: 'hold' },
          },
        },
      });
    });
    expect(within(row('Wren')).getByText(/Hold/)).toBeInTheDocument();
    expect(row('Brenna').className).toMatch(/dimmedForPlayback/);
    // The footer's content dims, and its background stays opaque over the rows that scroll under it.
    expect(footer().className).not.toMatch(/dimmedForPlayback/);
    expect(footer().firstElementChild?.className).toMatch(/dimmedForPlayback/);
    // Each row keeps its declaration from the round on screen, and offers nothing for the next round yet.
    expect(within(row('Brenna')).getByText(/attack the goblins/)).toBeInTheDocument();
    expect(within(row('Wren')).queryByText('Not declared')).not.toBeInTheDocument();
    expect(within(row('Osric')).queryByText(/Waiting for/)).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Actions this round' })).not.toContainElement(
      screen.queryByRole('button', { name: /^(Actions for|Change) / }),
    );
    // The footer names the round on screen in place of the next round's count and waiting list.
    expect(footer()).toHaveTextContent('Round 1 is playing');
    expect(footer()).not.toHaveTextContent(/declared|Waiting for/);
    // Focus moves from the control that went to the playback strip, not to the page.
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveFocus();
    // The live view already lists the hide, but the round that sets it up hasn't played yet.
    expect(within(row('Brenna')).queryByText('Hiding')).not.toBeInTheDocument();
    expect(api.declare).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Round 1 result')).toBeInTheDocument();
    expect(row('Brenna').className).not.toMatch(/dimmedForPlayback/);
    expect(footer().firstElementChild?.className).not.toMatch(/dimmedForPlayback/);
    expect(within(row('Brenna')).getByText('Hiding')).toBeInTheDocument();
    expect(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' })).toBeInTheDocument();
    expect(footer()).toHaveTextContent('declared');
  });

  it('keeps the rows, the footer, and an open composer through a step back or a replay of a watched round', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store, user } = renderWithTable(
      <>
        <BattleBoard />
        <ShortcutLayer />
      </>,
      {
        snapshot,
        api,
        preferences: { motion: 'full', playbackSpeed: 'slow' },
      },
    );
    receiveRound(store, snapshot, 1, 1);
    expect(await screen.findByText('Round 1 begins.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Round 1 result')).toBeInTheDocument();
    // Wren's player has the round already watched, and starts on the next one.
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Hold' }));

    // Step back from rest is a key, and Replay a button.
    for (const control of ['Step back', 'Replay']) {
      if (control === 'Replay') await user.click(screen.getByRole('button', { name: 'Replay' }));
      else {
        act(() => (document.activeElement as HTMLElement | null)?.blur());
        await user.keyboard(',');
      }
      expect(screen.getByRole('button', { name: /^(Play|Pause)$/ })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Declare for Wren' })).toBe(composer);
      expect(within(composer).getByRole('radio', { name: 'Hold' })).toBeChecked();
      expect(footer()).not.toHaveTextContent('is playing');
      expect(
        within(row('Brenna')).getByRole('button', { name: /^(Actions for|Change) / }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Skip' }));
      expect(await screen.findByText('Round 1 result')).toBeInTheDocument();
    }
    expect(within(composer).getByRole('radio', { name: 'Hold' })).toBeChecked();
  });

  it('remembers the speed each viewer chooses', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store, user } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'full' },
    });
    receiveRound(store, snapshot, 1, 2);
    await user.click(await screen.findByRole('button', { name: 'Playback speed: Normal' }));
    // A screen reader hears which speed is chosen: each speed is a checkable menu item.
    expect(await screen.findByRole('menuitemcheckbox', { name: 'Normal' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('menuitemcheckbox', { name: 'Fast' })).toHaveAttribute('aria-checked', 'false');
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Fast' }));
    expect(screen.getByRole('button', { name: 'Playback speed: Fast' })).toBeInTheDocument();
    expect(usePreferences.getState().playbackSpeed).toBe('fast');
  });

  it('moves keyboard focus to what to do next when a round finishes, and keeps it in the strip for a replay', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store, user } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'full', playbackSpeed: 'fastest', startPaused: false },
    });
    receiveRound(store, snapshot, 1, 2);
    // The keyboard user pauses, resumes, and lets the round finish.
    const pause = await screen.findByRole('button', { name: 'Pause' });
    pause.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus();
    await user.keyboard('{Enter}');
    const replay = await screen.findByRole('button', { name: 'Replay' }, { timeout: 4000 });
    await waitFor(() => expect(document.activeElement?.closest('[data-to-declare]')).not.toBeNull());
    replay.focus();
    // Replay hands focus back to the pause button, and plays without pausing, because the viewer asked to watch.
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveFocus();
  });

  it('plays each new round by itself, by default', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'full', playbackSpeed: 'fastest' },
    });
    receiveRound(store, snapshot, 1, 2);
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Replay' }, { timeout: 6000 })).toBeInTheDocument();
  });

  it('stops each new round on its first beat with Play, for a viewer who chose it, and K plays it', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store, user } = renderWithTable(
      <>
        <BattleBoard />
        <ShortcutLayer />
      </>,
      { snapshot, api, preferences: { motion: 'full', playbackSpeed: 'fastest', startPaused: true } },
    );
    receiveRound(store, snapshot, 1, 2);
    expect(await screen.findByText('Round 2 begins.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(screen.queryByText('Paused')).not.toBeInTheDocument();
    // It stays on the first beat until the viewer plays it.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(screen.getByText('Round 2 begins.')).toBeInTheDocument();
    await user.keyboard('k');
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    // The round that follows stops on its first beat too, whether this one has finished or not.
    receiveRound(store, snapshot, 2, 3);
    expect(await screen.findByText('Round 3 begins.', {}, { timeout: 6000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('offers the speeds and "Start each round paused" in the speed menu, which this browser remembers', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store, user } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'full' },
    });
    receiveRound(store, snapshot, 1, 2);
    await user.click(await screen.findByRole('button', { name: 'Playback speed: Normal' }));
    const items = await screen.findAllByRole('menuitemcheckbox');
    expect(items.map((item) => item.textContent)).toEqual([
      'Very slow',
      'Slow',
      'Normal',
      'Fast',
      'Very fast',
      'Start each round paused',
    ]);
    const paused = screen.getByRole('menuitemcheckbox', { name: 'Start each round paused' });
    expect(paused).toHaveAttribute('aria-checked', 'false');
    await user.click(paused);
    expect(usePreferences.getState().startPaused).toBe(true);
  });

  it('shows "Start each round paused" checked and unavailable, with the reason, when motion is reduced', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store, user } = renderWithTable(<BattleBoard />, {
      snapshot,
      api,
      preferences: { motion: 'reduce', startPaused: false },
    });
    receiveRound(store, snapshot, 1, 2);
    await user.click(await screen.findByRole('button', { name: 'Replay' }));
    await user.click(await screen.findByRole('button', { name: 'Playback speed: Normal' }));
    const item = await screen.findByRole('menuitemcheckbox', { name: /^Start each round paused/ });
    expect(item).toHaveAttribute('aria-checked', 'true');
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveAccessibleDescription(
      'Your device is set to reduce motion, so rounds never play by themselves.',
    );
    await user.click(item);
    expect(usePreferences.getState().startPaused).toBe(false);
  });
});

describe('the composer sends only what it shows', () => {
  /** The body of the last declaration the API received. */
  function lastBody(api: FakeApi): Record<string, unknown> {
    const call = api.declare.mock.calls.at(-1);
    if (!call) throw new Error('Nothing was declared.');
    return call[2] as Record<string, unknown>;
  }

  it('sends no back-stab once the lists drop the member and the Back-stab box goes', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({
      encounter: { can_back_stab: [] },
      projection: { can_back_stab: ['character-0002'] },
    });
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Attack' }));
    expect(within(composer).getByRole('checkbox', { name: 'Back-stab' })).toBeChecked();
    const declarations = structuredClone(store.getState().declarations) as DeclarationsState;
    if (declarations.projection) declarations.projection.can_back_stab = [];
    act(() => store.getState().receive({ type: 'declarations', declarations }));
    await waitFor(() =>
      expect(within(composer).queryByRole('checkbox', { name: 'Back-stab' })).not.toBeInTheDocument(),
    );
    await user.click(within(composer).getByRole('button', { name: /the goblins/ }));
    expect(lastBody(api).back_stab).not.toBe(true);
  });

  it('sends no back-stab after the player unchecks a saved one the lists no longer offer', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({ encounter: { can_back_stab: [] }, projection: { can_back_stab: [] } });
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declarations['character-0002'] = {
      character_id: 'character-0002',
      action: 'attack',
      target_group_id: 'group-0001',
      move: 'close',
      back_stab: true,
    } as never;
    declarations.declared = [...declarations.declared, 'character-0002'];
    api.declare.mockResolvedValue(declarations);
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: "Change Wren's action" }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('checkbox', { name: 'Back-stab' }));
    await user.click(within(composer).getByRole('button', { name: /the goblins/ }));
    expect(lastBody(api).back_stab).not.toBe(true);
  });

  it("starts at no guard when a saved mirror guard's member no longer carries a mirror", async () => {
    const api = createFakeApi();
    api.rules.mockImplementation(async (path: string) => {
      if (path === 'monsters') return { items: [{ id: 'goblin' }], total: 1 } as never;
      if (path === 'monsters/goblin')
        return { abilities: [{ tag: 'petrification', params: { vector: 'gaze' } }] } as never;
      if (path.startsWith('classes/')) return { id: path.slice(8), abilities: [] } as never;
      return { abilities: [] } as never;
    });
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declarations['character-0002'] = {
      character_id: 'character-0002',
      action: 'hold',
      gaze_defense: 'mirror',
    } as never;
    declarations.declared = [...declarations.declared, 'character-0002'];
    api.declare.mockResolvedValue(declarations);
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: "Change Wren's action" }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    const guard = await within(composer).findByRole('combobox', { name: 'Guard against the gaze' });
    expect(guard).toHaveTextContent('No guard');
    await user.click(within(composer).getByRole('button', { name: 'Hold this round' }));
    expect(lastBody(api)).toEqual({ action: 'hold' });
  });
});

describe("the preview's projection after a round resolves", () => {
  it("falls back to the encounter's lists and plans no places until the new round's declarations arrive", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withLists({
      encounter: { can_back_stab: [] },
      projection: { can_back_stab: ['character-0002'] },
    });
    const declarations = snapshot.declarations as DeclarationsState;
    if (declarations.projection)
      declarations.projection.advance_feet = {
        ...declarations.projection.advance_feet,
        'character-0001': 35,
      };
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    expect(
      screen.getAllByText(/^Brenna, .*will move to 35 feet past the party line$/).length,
    ).toBeGreaterThan(0);
    // The resolved round's game arrives before the declarations frame for the new round.
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    act(() => store.getState().receive({ type: 'game', game: { ...game, revision: game.revision + 1 } }));
    await waitFor(() => expect(screen.queryByText(/^Brenna, .*will move to/)).not.toBeInTheDocument());
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    await user.click(within(composer).getByRole('radio', { name: 'Attack' }));
    expect(within(composer).queryByRole('checkbox', { name: 'Back-stab' })).not.toBeInTheDocument();
  });
});

describe('the board keeps one size through the fight (#64)', () => {
  it('keeps the track full height while a composer is open, and collapses only on Collapse', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player'), api });
    const track = screen.getByRole('figure', { name: /^Battlefield/ });
    const before = track.className;
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    expect(screen.getByRole('region', { name: 'Declare for Wren' })).toBeInTheDocument();
    expect(track.className).toBe(before);
    const collapse = screen.getByRole('button', { name: 'Collapse the battle board' });
    expect(collapse).toHaveTextContent('Collapse');
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    expect(collapse).toHaveAttribute(
      'aria-controls',
      screen.getByRole('list', { name: 'Actions this round' }).id,
    );
    await user.click(collapse);
    const expand = screen.getByRole('button', { name: 'Expand the battle board' });
    expect(expand).toHaveTextContent('Expand');
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    // The member list isn't in the document while the board is collapsed, so the button controls nothing then.
    expect(expand).not.toHaveAttribute('aria-controls');
    // A collapsed board draws no track, and says where each group stands in one quiet line instead.
    expect(screen.queryByRole('figure', { name: /^Battlefield/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Actions this round' })).not.toBeInTheDocument();
    expect(screen.queryByText(/declared/)).not.toBeInTheDocument();
    const line = screen.getByText(/^\d+ goblins?, /);
    expect(line).toHaveAttribute('aria-live', 'off');
    await user.click(expand);
    expect(screen.getByRole('figure', { name: /^Battlefield/ }).className).toBe(before);
  });

  it('closes a composer opened in a round once that round resolves, and keeps one opened for the next round', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    const composer = screen.getByRole('region', { name: 'Declare for Wren' });
    // Focus sits inside the composer when its round resolves.
    within(composer).getAllByRole('button')[0]?.focus();
    expect(composer).toContainElement(document.activeElement as HTMLElement);
    const declarations = snapshot.declarations as DeclarationsState;
    const nextRound = (declarations.round ?? 1) + 1;
    act(() => {
      store.getState().receive({
        type: 'declarations',
        declarations: { ...declarations, round: nextRound, declared: [], declarations: {}, refusals: [] },
      });
    });
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Declare for Wren' })).not.toBeInTheDocument(),
    );
    // Focus returns to the row's Actions button rather than to the page.
    expect(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' })).toHaveFocus();
    // A composer opened now is for the new round, and it stays when the same round's state arrives again.
    await user.click(within(row('Wren')).getByRole('button', { name: 'Actions for Wren' }));
    act(() => {
      store.getState().receive({
        type: 'declarations',
        declarations: { ...declarations, round: nextRound, declared: [], declarations: {}, refusals: [] },
      });
    });
    expect(screen.getByRole('region', { name: 'Declare for Wren' })).toBeInTheDocument();
  });
});

describe("the row's offer: last round's action, and suggestions as a setting", () => {
  /** The battle fixture with last round's declarations set. */
  function withPrevious(role: 'player' | 'referee', previous: Record<string, object>): Snapshot {
    const snapshot = fixtureSnapshot('battle', role);
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.previous = Object.fromEntries(
      Object.entries(previous).map(([id, body]) => [id, { character_id: id, ...body }]),
    ) as DeclarationsState['previous'];
    return snapshot;
  }
  /** Renders with this browser's "Suggest actions" setting as given. */
  const render = (snapshot: Snapshot, api: FakeApi, suggestActions: boolean) =>
    renderWithTable(<BattleBoard />, { snapshot, api, preferences: { suggestActions } });

  it("hides the action bar's repeat while a round plays for the first time, and keeps it in a replay (N-2)", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withPrevious('player', {
      'character-0001': { action: 'hold' },
      'character-0002': { action: 'hold' },
    });
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declared = [];
    declarations.declarations = {};
    const { store, user } = renderWithTable(
      <>
        <BattleBoard />
        <ActionBar aria-label="Party actions">
          <CombatActions />
        </ActionBar>
      </>,
      { snapshot, api, preferences: { suggestActions: true, motion: 'full', playbackSpeed: 'slow' } },
    );
    const bar = () => screen.getByRole('toolbar', { name: 'Party actions' });
    const repeat = () => within(bar()).queryByRole('button', { name: /^Declare all/ });
    await waitFor(() => expect(repeat()).toBeInTheDocument());
    receiveRound(store, snapshot, 1, 1);
    expect(await screen.findByText('Round 1 begins.')).toBeInTheDocument();
    // The next round's repeat names who declares in it, which could give away a fall the round hasn't shown yet.
    expect(repeat()).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(repeat()).toBeInTheDocument());
    // A replay of the round already watched can't run ahead, so the repeat stays.
    await user.click(screen.getByRole('button', { name: 'Replay' }));
    expect(screen.getByRole('button', { name: /^(Play|Pause)$/ })).toBeInTheDocument();
    expect(repeat()).toBeInTheDocument();
  });

  it('offers only Actions in round 1 when suggestions are off, as they are by default', async () => {
    const api = createFakeApi();
    stubRules(api);
    // A new browser has no stored setting, so the board reads the default.
    expect(DEFAULT_PREFERENCES.suggestActions).toBe(false);
    renderTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player'), api });
    const wren = row('Wren');
    expect(within(wren).getByText('Not declared')).toBeInTheDocument();
    expect(
      within(wren)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Actions']);
    expect(api.previewCandidates).not.toHaveBeenCalled();
  });

  it('offers last round’s action as the one button, and declares it again', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withPrevious('player', { 'character-0002': { action: 'hold' } });
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { user, store } = render(snapshot, api, true);
    const offer = await within(row('Wren')).findByRole('button', { name: 'Hold' });
    expect(within(row('Wren')).getAllByRole('button')).toHaveLength(2);
    await user.click(offer);
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      'character-0002',
      {
        action: 'hold',
      },
      expect.any(Number),
    );
  });

  it('offers the plain attack to a member who closed in and attacked last round and now reaches', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withPrevious('player', {
      'character-0002': { action: 'attack', target_group_id: 'group-0001', move: 'close' },
    });
    render(snapshot, api, false);
    expect(
      await within(row('Wren')).findByRole('button', { name: 'Attack the goblins' }),
    ).toBeInTheDocument();
  });

  it('shows last round’s action disabled with bxapi’s reason, or the suggestion when suggestions are on', async () => {
    const reason = {
      code: 'battle.declaration.unknown_group',
      params: { character: 'character-0002', group: 'group-0001' },
    };
    const refuseLastRound = (api: FakeApi) =>
      api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
        judgeWith(candidates, (c) => (c.declaration.action === 'use_item' ? reason : null)),
      );
    const previous = {
      'character-0002': { action: 'use_item', item_id: 'oil', target_group_id: 'group-0001' },
    };
    const ctx = contextFromPlayerView(fixtureSnapshot('battle', 'player').game?.view ?? never());

    const api = createFakeApi();
    stubRules(api);
    refuseLastRound(api);
    const first = render(withPrevious('player', previous), api, false);
    const offer = await within(row('Wren')).findByRole('button', { name: /^Use|^Throw/ });
    await waitFor(() => expect(offer).toHaveAttribute('aria-disabled', 'true'));
    expect(offer).toHaveAccessibleDescription(
      describeRejection({ code: reason.code, params: reason.params }, ctx),
    );
    first.unmount();

    resetQuickActions();
    const second = createFakeApi();
    stubRules(second);
    refuseLastRound(second);
    render(withPrevious('player', previous), second, true);
    expect(
      await within(row('Wren')).findByRole('button', { name: /^Attack the goblins/ }),
    ).toBeInTheDocument();
    expect(within(row('Wren')).queryByRole('button', { name: /^Use|^Throw/ })).not.toBeInTheDocument();
  });

  it('turns suggestions on from the board’s options, and every row offers one at once', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = render(fixtureSnapshot('battle', 'player'), api, false);
    expect(within(row('Wren')).queryByRole('button', { name: /goblins/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Board options' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Suggest actions' }));
    expect(await within(row('Wren')).findByRole('button', { name: /goblins/ })).toBeInTheDocument();
    expect(usePreferences.getState().suggestActions).toBe(true);
  });

  it('declares every offer from the footer, one at a time in marching order', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withPrevious('referee', {
      'character-0003': { action: 'hold' },
      'character-0004': { action: 'hold' },
    });
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { user, store } = render(snapshot, api, false);
    await user.click(await within(footer()).findByRole('button', { name: 'Declare all 2' }));
    await waitFor(() => expect(api.declare).toHaveBeenCalledTimes(2));
    expect(api.declare.mock.calls.map(([, memberId]) => memberId)).toEqual([
      'character-0003',
      'character-0004',
    ]);
    // Like the rows' offers, it waits while a round plays back, so the footer keeps its height between beats.
    receiveRound(store, snapshot, 1, 2);
    expect(await screen.findByText('Round 2 begins.')).toBeInTheDocument();
    expect(within(footer()).queryByRole('button', { name: /^Declare all/ })).toBeNull();
  });
});

/** Fails a test whose fixture lacks what it needs. */
function never(): never {
  throw new Error('The fixture is missing a view.');
}
