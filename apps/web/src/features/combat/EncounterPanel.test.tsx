import type { CommandResult, GameState } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeRejection, type ParamMap } from '@bxvtt/shared/text';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer } from '@/app';
import { ActionBar } from '@/ui';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { CombatActions, resolveRoundReason } from './CombatActions';
import { EncounterPanel } from './EncounterPanel';
import { spawnMissing } from './RefereeTools';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { acceptAll, judgeWith } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatUi } from './state';

function stubRules(api: FakeApi) {
  // bxapi's preview accepts every quick action unless a test says otherwise.
  api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.rules.mockImplementation(async (path: string) => {
    if (path === 'classes/cleric') return { id: 'cleric', abilities: [{ tag: 'turn_undead' }] } as never;
    return { id: path, abilities: [] } as never;
  });
}

function accepted(game: GameState): CommandResult {
  return {
    accepted: true,
    rejections: [],
    events: [],
    messages: [],
    mode: game.mode,
    ended: false,
    revision: game.revision,
    game,
  };
}

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetQuickActions();
  resetJudgements();
});

describe('EncounterPanel', () => {
  it('names the monsters, their distance, and their bearing', () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<EncounterPanel />, { snapshot: fixtureSnapshot('encounter', 'player'), api });
    expect(screen.getByRole('heading', { name: 'The party meets 3 goblins' })).toBeInTheDocument();
    expect(screen.getByText(/30 feet away/)).toBeInTheDocument();
    expect(screen.getByText('Indifferent')).toBeInTheDocument();
    expect(screen.getByText(/Talk if you want to test their reaction/)).toBeInTheDocument();
  });

  it('says what a wait did when the result arrives before the panel mounts (#29)', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    /** The panel mounts on demand, as it does when its code loads after the snapshot. */
    function Later() {
      const [shown, setShown] = useState(false);
      return shown ? <EncounterPanel /> : <button onClick={() => setShown(true)}>Show the panel</button>;
    }
    const { user, store } = renderWithTable(<Later />, { snapshot, api });
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: {
          kind: 'game',
          seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
          created_at: '2026-11-22T05:20:00Z',
          user_id: null,
          visibility: 'everyone',
          to: [],
          command_type: 'wait',
          revision: game.revision + 1,
          session_id: game.session_id,
          events: [],
          messages: [],
        },
      });
      store.getState().receive({ type: 'game', game: { ...game, revision: game.revision + 1 } });
    });
    await user.click(screen.getByRole('button', { name: 'Show the panel' }));
    expect(await screen.findByText(/^The party waits\. \S/)).toBeInTheDocument();
  });

  it('starts a battle', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    const { user, store } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Fight' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      store.getState().tableId,
      { command_type: 'engage_battle' },
      snapshot.game?.revision,
    );
  });

  it('talks with the speaker the player picks', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Talk' }));
    await user.click(await screen.findByRole('option', { name: /Wren/ }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      { command_type: 'parley', character_id: 'character-0002' },
      expect.any(Number),
    );
  });

  it('names the caller once above the choices, and gives each choice its own reason, for a player who is not the caller', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const ruth = snapshot.table?.members.find((m) => m.role === 'referee')?.user_id ?? null;
    if (snapshot.table) snapshot.table.settings.caller_user_id = ruth;
    renderWithTable(<EncounterPanel />, { snapshot, api });
    expect(
      screen.getByText('Only the caller can act for the party. Ruth is the caller.'),
    ).toBeInTheDocument();
    const fight = screen.getByRole('button', { name: 'Fight' });
    expect(fight).toHaveAttribute('aria-disabled', 'true');
    expect(fight).toHaveAccessibleDescription('Only the caller can start a battle. Ruth is the caller.');
  });

  it('offers turn undead only when a cleric can act, and explains it when no monster is undead', async () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<EncounterPanel />, { snapshot: fixtureSnapshot('encounter', 'player'), api });
    expect(await screen.findByRole('button', { name: 'Turn undead' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getAllByText('None of these monsters are undead.').length).toBeGreaterThan(0);
  });
});

describe('turn undead with two turners (#30)', () => {
  /** The encounter with undead, a cleric of Ruth's first in the marching order, and the viewer's cleric last. */
  function twoClerics() {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const viewer = snapshot.user.id;
    const tamsin = game.view.party.find((m) => m.id === 'character-0004');
    if (tamsin) tamsin.class_id = 'cleric';
    for (const seat of game.seats) if (seat.member_id === 'character-0004') seat.user_id = viewer;
    for (const group of game.view.encounter?.groups ?? []) group.categories = ['undead'];
    return snapshot;
  }

  it('lets the player of the second cleric open the turners and pick their own', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = twoClerics();
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    const turn = await screen.findByRole('button', { name: 'Turn undead' });
    expect(turn).not.toHaveAttribute('aria-disabled', 'true');
    await user.click(turn);
    expect(await screen.findByRole('option', { name: /Osric/ })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('option', { name: /Tamsin/ }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      { command_type: 'turn_undead', character_id: 'character-0004' },
      expect.any(Number),
    );
  });

  it('keeps the button unavailable, with a reason, for a viewer who plays neither cleric', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = twoClerics();
    const game = snapshot.game as GameState;
    const ruth = snapshot.table?.members.find((m) => m.role === 'referee')?.user_id ?? null;
    for (const seat of game.seats) if (seat.member_id === 'character-0004') seat.user_id = ruth;
    renderWithTable(<EncounterPanel />, { snapshot, api });
    const turn = await screen.findByRole('button', { name: 'Turn undead' });
    expect(turn).toHaveAttribute('aria-disabled', 'true');
    expect(turn).toHaveAccessibleDescription(/Osric/);
  });
});

describe('CombatActions', () => {
  it('fights with the F key', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    renderWithTable(
      <>
        <ShortcutLayer />
        <ActionBar aria-label="Party actions">
          <CombatActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
    fireEvent.keyDown(window, { key: 'f' });
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'engage_battle' },
        expect.any(Number),
      ),
    );
  });

  it('offers Actions for the next member on the action bar when there is nothing to repeat or suggest', async () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot: fixtureSnapshot('battle', 'player'), api },
    );
    expect(await screen.findByRole('button', { name: /^Actions for Wren/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Declare for Wren:/ })).not.toBeInTheDocument();
  });

  it('shows last round’s action on the action bar disabled, with bxapi’s reason, when bxapi refuses it', async () => {
    const api = createFakeApi();
    stubRules(api);
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, () => ({
        code: 'battle.declaration.unknown_group',
        params: { character: 'character-0002', group: 'group-0001' },
      })),
    );
    const snapshot = fixtureSnapshot('battle', 'player');
    if (snapshot.declarations)
      snapshot.declarations.previous = {
        'character-0002': { character_id: 'character-0002', action: 'attack', target_group_id: 'group-0001' },
      };
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    const offer = await screen.findByRole('button', { name: /^Declare for Wren: Attack the goblins/ });
    await waitFor(() => expect(offer).toHaveAttribute('aria-disabled', 'true'));
  });

  it('declares the next member’s attack from the action bar in a battle', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    api.declare.mockResolvedValue(snapshot.declarations as never);
    const { user } = renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api, preferences: { suggestActions: true } },
    );
    await user.click(await screen.findByRole('button', { name: /^Declare for Wren:/ }));
    expect(api.declare).toHaveBeenCalledWith(
      expect.any(String),
      'character-0002',
      expect.objectContaining({ target_group_id: 'group-0001' }),
    );
  });

  it('names the characters still to declare once the player has declared for their own', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations;
    if (declarations) {
      declarations.declared = ['character-0001', 'character-0002'];
      declarations.declarations['character-0002'] = {
        action: 'hold',
        character_id: 'character-0002',
      } as never;
    }
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    expect(screen.getByText('Waiting for Osric and Tamsin to declare.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Declare for/ })).not.toBeInTheDocument();
  });

  it("keeps Resolve round unavailable while a declared action won't work", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    if (snapshot.table) snapshot.table.settings.auto_resolve = false;
    const declarations = snapshot.declarations;
    if (!declarations) throw new Error('No declarations in the fixture.');
    declarations.declared = [...declarations.declarers];
    for (const id of declarations.declarers)
      declarations.declarations[id] ??= { action: 'hold', character_id: id } as never;
    declarations.refusals = [
      {
        member_id: 'character-0001',
        code: 'combat.attack.out_of_reach',
        params: { character: 'character-0001', distance_feet: 30 },
      },
    ];
    const { user } = renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    const resolve = screen.getByRole('button', { name: 'Resolve round' });
    expect(resolve).toHaveAttribute('aria-disabled', 'true');
    expect(resolve).toHaveAccessibleDescription(/Brenna needs a different action first\./);
    await user.click(resolve);
    expect(api.resolveRound).not.toHaveBeenCalled();
  });

  it("says the round waits for a changed action, not that it resolves now, when one won't work", () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    if (snapshot.table) snapshot.table.settings.auto_resolve = true;
    const declarations = snapshot.declarations;
    if (!declarations) throw new Error('No declarations in the fixture.');
    declarations.declared = [...declarations.declarers];
    for (const id of declarations.declarers)
      declarations.declarations[id] ??= { action: 'hold', character_id: id } as never;
    declarations.refusals = [
      {
        member_id: 'character-0002',
        code: 'battle.declaration.hide_in_front_rank',
        params: { character: 'character-0002' },
      },
    ];
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    expect(
      screen.getByText('Wren needs a different action before the round can resolve.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The round resolves now/)).not.toBeInTheDocument();
  });

  it('offers Resolve round when a refusal names a member who can no longer act', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    if (snapshot.table) snapshot.table.settings.auto_resolve = false;
    const declarations = snapshot.declarations;
    if (!declarations) throw new Error('No declarations in the fixture.');
    // Tamsin fell, so she isn't a declarer any more, and a stale refusal still names her. The board agrees.
    declarations.declarers = declarations.declarers.filter((id) => id !== 'character-0004');
    declarations.declared = [...declarations.declarers];
    for (const id of declarations.declarers)
      declarations.declarations[id] ??= { action: 'hold', character_id: id } as never;
    declarations.refusals = [
      {
        member_id: 'character-0004',
        code: 'combat.attack.out_of_reach',
        params: { character: 'character-0004', distance_feet: 30 },
      },
    ];
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    const resolve = screen.getByRole('button', { name: 'Resolve round' });
    expect(resolve).not.toHaveAttribute('aria-disabled');
  });
});

describe('resolveRoundReason', () => {
  const allowed = { allowed: true, reason: null };
  const early = { allowed: false, reason: 'Only a referee can resolve the round sooner.' };

  it('passes on the permission reason when the user may not resolve the round', () => {
    const denied = { allowed: false, reason: 'Only the caller can resolve the round. Sam is the caller.' };
    expect(resolveRoundReason({ canResolve: denied, canResolveEarly: early, auto: false, waiting: [] })).toBe(
      denied.reason,
    );
  });

  it("names who needs a different action when one won't work", () => {
    expect(
      resolveRoundReason({
        canResolve: allowed,
        canResolveEarly: early,
        auto: false,
        waiting: [],
        refused: ['Brenna'],
      }),
    ).toBe('Brenna needs a different action first.');
    expect(
      resolveRoundReason({
        canResolve: allowed,
        canResolveEarly: early,
        auto: false,
        waiting: [],
        refused: ['Brenna', 'Wren'],
      }),
    ).toBe('Brenna and Wren need different actions first.');
  });

  it('says the round resolves by itself with automatic resolution on', () => {
    expect(
      resolveRoundReason({ canResolve: allowed, canResolveEarly: early, auto: true, waiting: ['Wren'] }),
    ).toBe('The round resolves by itself once everyone has declared.');
  });

  it('tells a caller to wait, and a referee to resolve now, while someone has not declared', () => {
    expect(
      resolveRoundReason({ canResolve: allowed, canResolveEarly: early, auto: false, waiting: ['Wren'] }),
    ).toBe(early.reason);
    expect(
      resolveRoundReason({
        canResolve: allowed,
        canResolveEarly: allowed,
        auto: false,
        waiting: ['character-0003', 'character-0004'],
      }),
    ).toBe('Not everyone has declared yet. Choose Resolve now on the battle board to go ahead.');
  });

  it('gives no reason once everyone has declared', () => {
    expect(
      resolveRoundReason({ canResolve: allowed, canResolveEarly: early, auto: false, waiting: [] }),
    ).toBeNull();
  });
});

describe('spawnMissing', () => {
  it('names the first value the form lacks', () => {
    expect(spawnMissing(null, null, null)).toBe('Choose a monster to add.');
    expect(spawnMissing('goblin', null, null)).toBe('Enter how many monsters to add.');
    expect(spawnMissing('goblin', 2, null)).toBe('Enter how far away the monsters appear.');
    expect(spawnMissing('goblin', 2, 40)).toBeNull();
  });
});

describe('Give items', () => {
  const ruth = 'usr_TiMm-VfZAE76oq3tfbEp1w';

  async function options(user: { click: (el: Element) => Promise<void> }, name: string): Promise<string[]> {
    await user.click(screen.getByRole('combobox', { name }));
    const list = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    return list;
  }

  it('starts From on the one character the player controls and leaves that character out of To', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    game.seats = game.seats.map((s) => (s.member_id === 'character-0001' ? { ...s, user_id: ruth } : s));
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Give items' }));
    expect(screen.getByRole('combobox', { name: 'From' })).toHaveTextContent('Wren');
    expect(await options(user, 'To')).toEqual(['Brenna', 'Osric', 'Tamsin']);
  });

  it('follows the characters the player controls when the seats change after the panel opens', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const { user, store } = renderWithTable(<EncounterPanel />, { snapshot, api });
    act(() => {
      store.getState().receive({
        type: 'game',
        game: {
          ...game,
          seats: game.seats.map((s) => (s.member_id === 'character-0001' ? { ...s, user_id: ruth } : s)),
        },
      });
    });
    await user.click(screen.getByRole('button', { name: 'Give items' }));
    expect(screen.getByRole('combobox', { name: 'From' })).toHaveTextContent('Wren');
    expect(await options(user, 'To')).toEqual(['Brenna', 'Osric', 'Tamsin']);
  });
});

describe('fleeing', () => {
  const noFood = { code: 'encounter.evade.nothing_to_drop', params: { drop: 'food' } };
  const stuck = { code: 'encounter.evade.cannot_move', params: { character: 'character-0001' } };
  const overloaded = { code: 'encounter.evade.cannot_move', params: { reason: 'overloaded' } };

  type Rejections = NonNullable<GameState['view']['encounter']>['evade_rejections'];
  type Rejection = NonNullable<Rejections[string]>[number];

  function withRejections(rejections: Rejections) {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const encounter = snapshot.game?.view.encounter;
    if (!encounter) throw new Error('No encounter in the fixture.');
    encounter.evade_rejections = rejections;
    return snapshot;
  }

  function text(rejection: Rejection, snapshot: ReturnType<typeof withRejections>) {
    const view = snapshot.game?.view;
    if (!view) throw new Error('No view.');
    return describeRejection(
      { code: rejection.code, params: rejection.params as ParamMap },
      contextFromPlayerView(view),
    );
  }

  it('disables only the drops that bxapi would refuse, with the reason in place of the description', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withRejections({ none: [], treasure: [], food: [noFood] });
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Flee' }));
    const menu = await screen.findByRole('listbox', { name: 'How to flee' });
    const food = within(menu).getByRole('option', { name: /Drop food/ });
    expect(food).toHaveAttribute('aria-disabled', 'true');
    expect(food).toHaveTextContent(text(noFood, snapshot));
    expect(food).not.toHaveTextContent('Tempt hungry pursuers with food.');
    const coins = within(menu).getByRole('option', { name: /Scatter coins/ });
    expect(coins).not.toHaveAttribute('aria-disabled', 'true');
    expect(coins).toHaveTextContent('Tempt clever pursuers with every coin.');
    expect(within(menu).getByRole('option', { name: /Run/ })).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('keeps Flee open while a drop works, and disables plain flight from the action bar', async () => {
    const api = createFakeApi();
    stubRules(api);
    // An overloaded party can still flee by scattering its coins.
    const snapshot = withRejections({ none: [overloaded], treasure: [], food: [overloaded] });
    const { user } = renderWithTable(
      <>
        <EncounterPanel />
        <ActionBar aria-label="Party actions">
          <CombatActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
    const [panelFlee, barFlee] = screen.getAllByRole('button', { name: /^Flee/ });
    expect(barFlee).toHaveAttribute('aria-disabled', 'true');
    expect(panelFlee).not.toHaveAttribute('aria-disabled', 'true');
    if (!panelFlee) throw new Error('No Flee.');
    await user.click(panelFlee);
    const menu = await screen.findByRole('listbox', { name: 'How to flee' });
    expect(within(menu).getByRole('option', { name: /Run/ })).toHaveTextContent(text(overloaded, snapshot));
  });

  it('disables Flee with the reason when no way to flee works', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withRejections({ none: [stuck], treasure: [stuck], food: [stuck, noFood] });
    renderWithTable(<EncounterPanel />, { snapshot, api });
    const flee = screen.getByRole('button', { name: 'Flee' });
    expect(flee).toHaveAttribute('aria-disabled', 'true');
    expect(flee).toHaveAccessibleDescription(text(stuck, snapshot));
  });

  it('refuses nothing from an empty map', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withRejections({});
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Flee' }));
    const menu = await screen.findByRole('listbox', { name: 'How to flee' });
    for (const option of within(menu).getAllByRole('option'))
      expect(option).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('names no group as the pursuer during a chase', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withRejections({});
    const encounter = snapshot.game?.view.encounter;
    if (!encounter) throw new Error('No encounter.');
    encounter.pursuit_gap_feet = 60;
    renderWithTable(<EncounterPanel />, { snapshot, api });
    expect(screen.getByRole('heading', { name: 'The party flees' })).toBeInTheDocument();
  });
});

describe('Use an item', () => {
  it('never sends a target chosen for another item', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const wren = game.view.party.find((m) => m.id === 'character-0002');
    if (!wren) throw new Error('No Wren.');
    wren.inventory = {
      ...wren.inventory,
      items: [
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0001',
          display: 'a wand',
          template_id: 'wand_of_fire_balls',
          quantity: 1,
        },
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0002',
          display: 'a potion',
          template_id: 'potion_of_healing',
          quantity: 1,
        },
      ],
    };
    game.seats = game.seats.map((s) =>
      s.member_id === 'character-0001' ? { ...s, user_id: 'someone-else' } : s,
    );
    api.sendCommand.mockResolvedValue(accepted(game));
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Use an item' }));
    // Aim the wand at the goblins, then switch to the potion.
    await user.click(screen.getByRole('combobox', { name: 'Target' }));
    await user.click(await screen.findByRole('option', { name: /^At the goblins/ }));
    await user.click(screen.getByRole('combobox', { name: 'Item' }));
    await user.click(await screen.findByRole('option', { name: /potion/i }));
    await user.click(screen.getByRole('button', { name: /^Use a potion/ }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        command_type: 'use_item',
        item_id: 'magic-item-0002',
        target_id: 'character-0002',
      }),
      expect.any(Number),
    );
  });
});

describe('Drop items', () => {
  it('never sends an item that has left the pack while the popover is open', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const torch = { instance_type: 'item', quantity: 1, template: { id: 'torch', name: 'Torch' } };
    const rope = { instance_type: 'item', quantity: 1, template: { id: 'rope_50ft', name: 'Rope' } };
    const withItems = (items: unknown[]) =>
      game.view.party.map((m) =>
        m.id === 'character-0002' ? { ...m, inventory: { ...m.inventory, items } } : m,
      );
    game.view.party = withItems([torch, rope]);
    game.seats = game.seats.map((s) =>
      s.member_id === 'character-0001' ? { ...s, user_id: 'someone-else' } : s,
    );
    api.sendCommand.mockResolvedValue(accepted(game));
    const { user, store } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Drop items' }));
    await user.click(screen.getByRole('checkbox', { name: /torch/i }));
    await user.click(screen.getByRole('checkbox', { name: /rope/i }));
    // The torch is given away while the popover is open.
    act(() => {
      store
        .getState()
        .receive({ type: 'game', game: { ...game, view: { ...game.view, party: withItems([rope]) } } });
    });
    await user.click(screen.getByRole('button', { name: 'Drop' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ command_type: 'drop_items', item_ids: ['rope_50ft'] }),
      expect.any(Number),
    );
  });
});
