import type { ReactNode } from 'react';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CommandResult, FeedEntry, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ShortcutLayer, useRegisteredShortcuts } from '@/app';
import { useCombatUi } from '../state';
import { ActionBar, toast } from '@/ui';
import { MIREL, withCompany } from '../company.fixtures';
import { BattleTab } from './BattleTab';
import { ConfirmHost } from './ConfirmHost';
import { useTacticalSelection } from './hooks';
import { resetPickState } from './pick';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';
import { TacticalShortcuts } from './TacticalShortcuts';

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

/** The battle's keys, and the layer that listens for them. */
function Keys() {
  return (
    <>
      <ShortcutLayer />
      <TacticalShortcuts />
    </>
  );
}

function screenOf(
  snapshot: Snapshot,
  api = createFakeApi(),
  beside: ReactNode = null,
  preferences: { refereeLens?: boolean } = {},
) {
  return renderWithTable(
    <>
      <BattleTab />
      <ConfirmHost />
      <ActionBar aria-label="Party actions">
        <TacticalActions />
      </ActionBar>
      {beside}
    </>,
    { snapshot, api, preferences },
  );
}

/** The fixture's turn previews are the first round's, so a test that changes who acts changes them with it. */
function actingOnly(snapshot: Snapshot, ids: string[]): Snapshot {
  const view = snapshot.game?.view.encounter?.tactical;
  if (!view || !snapshot.tactical) throw new Error('The fixture has no battle on the grid.');
  view.acting = ids;
  for (const id of Object.keys(snapshot.tactical.turns))
    if (!ids.includes(id)) delete snapshot.tactical.turns[id];
  return snapshot;
}

function Selection() {
  useTacticalSelection();
  return null;
}

beforeEach(() => {
  resetTacticalUi();
  resetPickState();
});

describe('the guard against a gaze in the turn panel, in a game with no referee', () => {
  const WREN = 'character-0002';

  /** Opens **More** on Wren's turn, in a round in which Wren averts their eyes. */
  async function openGuard(guards?: Record<string, 'avert_eyes' | 'mirror' | null>) {
    const snapshot = actingOnly(fixtureSnapshot('tactical-round', 'player'), [WREN]);
    const view = snapshot.game?.view.encounter?.tactical;
    const { table, user: me, tactical } = snapshot;
    const seat = snapshot.game?.seats.find((each) => each.member_id === WREN);
    if (!view || !table || !tactical || !seat) throw new Error('The fixture has no round with Wren in it.');
    table.kind = 'no_referee';
    seat.user_id = me.id;
    view.declarations = { [WREN]: { character_id: WREN, gaze_defense: 'avert_eyes' } as never };
    if (guards !== undefined) tactical.guards = guards;
    useTacticalUi.setState({ selected: WREN, guardChoices: { [WREN]: ['avert_eyes', 'mirror'] } });
    const api = createFakeApi();
    api.chooseGuard.mockResolvedValue({ ...tactical, guards: { [WREN]: null } });
    const { user, store } = screenOf(snapshot, api);
    await user.click(screen.getByRole('button', { name: 'More' }));
    return {
      api,
      user,
      store,
      select: () => screen.getByRole('combobox', { name: /^Guard against a gaze/ }),
    };
  }

  it('is the one the member has this round, and a choice goes to the server at once', async () => {
    const { api, user, store, select } = await openGuard();
    expect(select()).toHaveTextContent('Avert eyes');
    const shown = store.getState().tactical;
    await user.click(select());
    await user.click(screen.getByRole('option', { name: 'No guard' }));
    expect(api.chooseGuard).toHaveBeenCalledWith(
      store.getState().tableId,
      WREN,
      null,
      expect.objectContaining({ revision: shown?.revision, round: shown?.round }),
    );
    await waitFor(() => expect(select()).toHaveTextContent('No guard'));
  });

  it('is the one that someone chose since the round opened, in every tab', async () => {
    const { select } = await openGuard({ [WREN]: 'mirror' });
    expect(select()).toHaveTextContent('Use a mirror');
  });
});

describe('between rounds', () => {
  it('lists each member with what they can declare, and says nothing to declare for a member with no options', () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const first = snapshot.tactical?.options?.members[0];
    if (first) first.gaze_defenses = [];
    screenOf(snapshot);
    expect(screen.getByRole('heading', { name: 'Declare round 1' })).toBeInTheDocument();
    const rows = within(screen.getByRole('list', { name: 'Declare round 1' })).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Brenna', 'Wren', 'Osric', 'Tamsin']);
    expect(within(rows[0] as HTMLElement).getByText('Nothing to declare')).toBeInTheDocument();
    const buttons = within(rows[0] as HTMLElement).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Brenna',
      "Open Brenna's character sheet",
    ]);
  });

  it('shows only the collapsed guard against a gaze for your member whose only option is that guard', () => {
    screenOf(fixtureSnapshot('tactical-declare', 'player'));
    const rows = within(screen.getByRole('list', { name: 'Declare round 1' })).getAllByRole('listitem');
    const own = rows.filter((row) => within(row).queryByRole('button', { name: 'Guard against a gaze' }));
    expect(own.length).toBeGreaterThan(0);
    for (const row of own) {
      const inside = within(row);
      expect(inside.getByRole('button', { name: 'Guard against a gaze' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      expect(inside.queryByText('Nothing to declare')).not.toBeInTheDocument();
      expect(inside.queryByRole('button', { name: 'Declare nothing' })).not.toBeInTheDocument();
    }
  });

  it("shows another person's member whose only option is a guard as a name alone", () => {
    screenOf(fixtureSnapshot('tactical-declare', 'player'));
    const rows = within(screen.getByRole('list', { name: 'Declare round 1' })).getAllByRole('listitem');
    const others = rows.filter((row) => !within(row).queryByRole('button', { name: 'Guard against a gaze' }));
    expect(others.length).toBeGreaterThan(0);
    for (const row of others) {
      expect(within(row).queryByText('Nothing to declare')).not.toBeInTheDocument();
      expect(within(row).queryByText(/^Not decided$/)).not.toBeInTheDocument();
    }
  });

  it('starts the round for the caller with the revision the caller saw', async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const round = fixtureSnapshot('tactical-round', 'player');
    api.openTacticalRound.mockResolvedValue({
      accepted: true,
      game: round.game as GameState,
      tactical: round.tactical as never,
    });
    const { user, store } = screenOf(snapshot, api);
    await user.click(screen.getByRole('button', { name: /^Start round 1/ }));
    expect(api.openTacticalRound).toHaveBeenCalledWith(
      store.getState().tableId,
      snapshot.game?.revision,
      false,
    );
  });

  it('tells a player who may not start the round who the table waits for', () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    if (snapshot.table) snapshot.table.settings.caller_user_id = snapshot.table.created_by;
    screenOf(snapshot);
    expect(screen.queryByRole('button', { name: /^Start round/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /^Waiting for [A-Z]\w* or the referee to start round 1\.$|^Waiting for the referee to start round 1\.$/,
      ),
    ).toBeInTheDocument();
  });

  it('disables Start round while a stored declaration would be refused', () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    if (snapshot.tactical)
      snapshot.tactical.refusals = [
        { member_id: 'character-0001', code: 'tactical.declare.no_such_spell', params: {} },
      ];
    screenOf(snapshot);
    const start = screen.getByRole('button', { name: /^Start round 1/ });
    expect(start).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('a round', () => {
  it("shows the selected member's card, the move hint, and the end of their turn", async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    useTacticalUi.setState({ selected: 'character-0001' });
    const { user, store } = screenOf(snapshot, api);
    expect(screen.getByRole('heading', { name: 'Round 1' })).toBeInTheDocument();
    const turn = screen.getByRole('region', { name: "Brenna's turn" });
    expect(within(turn).getByText(/^Select a highlighted square to move\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: "End Brenna's turn" }));
    await user.click(
      within(await screen.findByRole('alertdialog', { name: "End Brenna's turn?" })).getByRole('button', {
        name: 'End turn',
      }),
    );
    expect(api.sendCommand).toHaveBeenCalledWith(
      store.getState().tableId,
      { command_type: 'end_tactical_turn', character_id: 'character-0001' },
      snapshot.game?.revision,
    );
  });

  it('offers nothing from a tactical state older than the game state', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    if (snapshot.tactical && snapshot.game) snapshot.tactical.revision = snapshot.game.revision - 1;
    useTacticalUi.setState({ selected: 'character-0001' });
    screenOf(snapshot);
    expect(screen.getByRole('status', { name: 'Updating choices' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "End Brenna's turn" })).toBeDisabled();
    expect(screen.queryByText(/^Select a highlighted square to move\./)).not.toBeInTheDocument();
  });

  it('keeps the attack buttons on screen, disabled, while the choices update', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const preview = snapshot.tactical?.turns['character-0001'];
    if (!snapshot.tactical || !snapshot.game || !preview) throw new Error('The fixture has no turn.');
    snapshot.tactical.revision = snapshot.game.revision - 1;
    preview.attacks = [
      {
        target_id: 'monster-0001',
        weapon_id: null,
        ammunition_id: null,
        back_stab: null,
        ranged: false,
        distance_feet: 5,
      } as never,
    ];
    useTacticalUi.setState({ selected: 'character-0001' });
    screenOf(snapshot);
    const turn = screen.getByRole('region', { name: "Brenna's turn" });
    const buttons = within(turn).getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button).toBeDisabled();
  });

  it("shows another person's member read-only and says who the table waits for", () => {
    const snapshot = actingOnly(fixtureSnapshot('tactical-round', 'player'), ['character-0003']);
    useTacticalUi.setState({ selected: 'character-0003' });
    screenOf(snapshot);
    const turn = screen.getByRole('region', { name: "Osric's turn" });
    expect(within(turn).queryByText(/highlighted square/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Waiting for .* \(Osric\)\.$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^End / })).not.toBeInTheDocument();
  });

  it('shows a status and no condition on a row of the party list', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const member = snapshot.game?.view.party[0];
    if (member) member.conditions = ['asleep'];
    screenOf(snapshot);
    const list = within(screen.getByRole('region', { name: 'Party' }));
    expect(list.queryByText('Asleep')).not.toBeInTheDocument();
    // In phases every member can act, so the list shows no status for a member who has not finished.
    expect(list.queryByText(/^(Acting|Waiting)$/)).not.toBeInTheDocument();
  });

  it("tells the referee who the table waits for when only a player's members are left to act", () => {
    const snapshot = actingOnly(fixtureSnapshot('tactical-round', 'referee'), ['character-0001']);
    useTacticalUi.setState({ selected: 'character-0001' });
    screenOf(snapshot);
    expect(screen.getByText(/^Waiting for .* \(Brenna\)\.$/)).toBeInTheDocument();
  });

  it('says a person with no character in the battle has none', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    for (const seat of snapshot.game?.seats ?? []) seat.user_id = 'someone-else';
    screenOf(snapshot);
    expect(screen.getByText("You don't have a character in this battle.")).toBeInTheDocument();
  });

  it('shows the heading for the monsters acting and hides the rest', () => {
    useTacticalUi.setState({ monstersActing: true, selected: 'character-0001' });
    screenOf(fixtureSnapshot('tactical-round', 'player'));
    expect(screen.getByRole('heading', { name: 'The goblins are acting' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: "Brenna's turn" })).not.toBeInTheDocument();
    expect(screen.queryByText('Party')).not.toBeInTheDocument();
  });

  it('puts a refusal in the turn panel and clears it on the next command', async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    api.sendCommand.mockResolvedValue({
      ...accepted(snapshot.game as GameState),
      accepted: false,
      rejections: [{ code: 'tactical.turn.not_yours', params: {} }],
    });
    useTacticalUi.setState({ selected: 'character-0001' });
    const { user } = screenOf(snapshot, api);
    await user.click(screen.getByRole('button', { name: "End Brenna's turn" }));
    await user.click(
      within(await screen.findByRole('alertdialog', { name: "End Brenna's turn?" })).getByRole('button', {
        name: 'End turn',
      }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: "Brenna's turn" })).getByRole('alert'),
      ).toBeInTheDocument(),
    );
  });
});

describe('confirmations', () => {
  it("asks before ending a member's turn while they can still move, and sends nothing on Cancel", async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    useTacticalUi.setState({ selected: 'character-0001' });
    const { user } = screenOf(snapshot, api);
    await user.click(screen.getByRole('button', { name: "End Brenna's turn" }));
    const dialog = await screen.findByRole('alertdialog', { name: "End Brenna's turn?" });
    expect(within(dialog).getByText(/^Brenna won't get to /)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  describe('after a move', () => {
    /** The fixture's round, in which each member with an ID in `movers` has moved and can move farther, and no more. */
    function afterMoves(movers: readonly string[], others: readonly string[] = []) {
      const snapshot = fixtureSnapshot('tactical-round', 'player');
      const { game, tactical } = snapshot;
      const view = game?.view.encounter?.tactical;
      if (!game || !view || !tactical) throw new Error('The fixture has no battle on the grid.');
      const event = (fields: Record<string, unknown>) => ({ visibility: 'player', ...fields });
      const entries = [
        {
          kind: 'game',
          id: 'entry-1',
          seq: 1,
          session_id: game.session_id,
          events: [
            event({ event_type: 'tactical_round', code: 'tactical.round.opened', round: view.round }),
            ...movers.map((id) =>
              event({
                event_type: 'combatant_moved',
                code: 'tactical.combatant.moved',
                combatant_id: id,
                cost: 2,
                path: [
                  [0, 0],
                  [1, 0],
                ],
              }),
            ),
          ],
        } as unknown as FeedEntry,
      ];
      snapshot.feed = { entries, has_more: false };
      for (const id of [...movers, ...others])
        Object.assign(tactical.turns[id] ?? {}, { attacks: [], body_attacks: [], magic: [] });
      return snapshot;
    }

    it("ends the member's turn with no question when only movement is left over", async () => {
      const api = createFakeApi();
      const snapshot = afterMoves(['character-0001']);
      api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
      useTacticalUi.setState({ selected: 'character-0001' });
      const { user } = screenOf(snapshot, api);
      await user.click(screen.getByRole('button', { name: "End Brenna's turn" }));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(api.sendCommand).toHaveBeenCalledTimes(1);
    });

    it("leaves such a member out of the question that ends the party's turn", async () => {
      const snapshot = afterMoves(['character-0001']);
      useTacticalUi.setState({ selected: 'character-0001' });
      const { user } = screenOf(snapshot);
      await user.click(screen.getByRole('button', { name: "End the party's turn" }));
      const dialog = await screen.findByRole('alertdialog', { name: "End the party's turn?" });
      expect(dialog).not.toHaveTextContent('Brenna');
      expect(dialog).toHaveTextContent('Wren');
    });

    it('turns Act last off with the reason, and leaves it on for a member who has not moved', () => {
      const moved = afterMoves(['character-0001']);
      if (moved.table) moved.table.settings.ruleset.individual_initiative = true;
      useTacticalUi.setState({ selected: 'character-0001' });
      const first = screenOf(moved);
      const delay = screen.getByRole('button', { name: /^Act last/ });
      expect(delay).toHaveAttribute('aria-disabled', 'true');
      expect(delay).toHaveAccessibleDescription('Brenna has spent movement this turn.');
      first.unmount();
      const still = afterMoves([]);
      if (still.table) still.table.settings.ruleset.individual_initiative = true;
      screenOf(still);
      expect(screen.getByRole('button', { name: /^Act last/ })).not.toHaveAttribute('aria-disabled', 'true');
    });

    it('says whom the member follows after an accepted delay, with the turn that starts next', async () => {
      const api = createFakeApi();
      const snapshot = afterMoves([]);
      const view = snapshot.game?.view.encounter?.tactical;
      if (!snapshot.game || !snapshot.table || !view)
        throw new Error('The fixture has no battle on the grid.');
      snapshot.table.settings.ruleset.individual_initiative = true;
      view.order = ['character-0001', 'character-0002', 'monster-0001', 'monster-0002'];
      view.acting = ['character-0001'];
      const next = structuredClone(snapshot.game);
      const after = next.view.encounter?.tactical;
      if (!after) throw new Error('The fixture has no battle on the grid.');
      next.revision += 1;
      after.order = ['character-0002', 'monster-0001', 'monster-0002', 'character-0001'];
      after.acting = ['character-0002'];
      after.delayed = ['character-0001'];
      // The monster that fell keeps its place in the order, and the strip doesn't show it.
      after.combatants = after.combatants.filter(({ id }) => id !== 'monster-0002');
      api.sendCommand.mockResolvedValue(accepted(next));
      useTacticalUi.setState({ selected: 'character-0001' });
      const { user } = screenOf(snapshot, api, <Keys />);
      await user.click(screen.getByRole('button', { name: /^Act last/ }));
      await waitFor(() =>
        expect(useTacticalUi.getState().announcement?.text).toBe(
          'Brenna follows Goblin 1 in the order. Your turn: Wren.',
        ),
      );
      expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
        character_id: 'character-0001',
        delay: true,
      });
    });

    it('turns Act last and its key off when nobody on the field follows the member in the order', async () => {
      const api = createFakeApi();
      const snapshot = afterMoves([]);
      const view = snapshot.game?.view.encounter?.tactical;
      if (!snapshot.table || !view) throw new Error('The fixture has no battle on the grid.');
      snapshot.table.settings.ruleset.individual_initiative = true;
      // The monster that fell keeps its place in the order.
      view.order = ['monster-0001', 'character-0002', 'character-0001', 'monster-0002'];
      view.combatants = view.combatants.filter(({ id }) => id !== 'monster-0002');
      view.acting = ['character-0001'];
      useTacticalUi.setState({ selected: 'character-0001' });
      const { user } = screenOf(snapshot, api, <Keys />);
      const button = screen.getByRole('button', { name: /^Act last/ });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAccessibleDescription('Brenna is already last.');
      await user.keyboard('d');
      expect(api.sendCommand).not.toHaveBeenCalled();
    });

    /** A referee's battle in which a goblin that the party can't see acts last, after Brenna. */
    function hiddenLast() {
      const snapshot = fixtureSnapshot('tactical-round', 'referee');
      const { game, table } = snapshot;
      const view = game?.view.encounter?.tactical;
      const grid = game?.referee?.battle?.grid;
      if (!view || !table || !grid?.round) throw new Error('The fixture has no battle on the grid.');
      table.settings.ruleset.individual_initiative = true;
      view.acting = ['character-0001'];
      view.combatants = view.combatants.filter(({ id }) => id !== 'monster-0002');
      view.order = ['monster-0001', 'character-0002', 'character-0001'];
      grid.round.order = [...view.order, 'monster-0002'];
      useTacticalUi.setState({ selected: 'character-0001' });
      return snapshot;
    }

    it("follows the strip's order with the referee lens on, so a hidden monster can come after a member", async () => {
      const api = createFakeApi();
      const snapshot = hiddenLast();
      const next = structuredClone(snapshot.game);
      const after = next?.view.encounter?.tactical;
      const grid = next?.referee?.battle?.grid;
      if (!next || !after || !grid?.round) throw new Error('The fixture has no battle on the grid.');
      next.revision += 1;
      after.delayed = ['character-0001'];
      grid.round.order = ['monster-0001', 'character-0002', 'monster-0002', 'character-0001'];
      api.sendCommand.mockResolvedValue(accepted(next));
      const { user } = screenOf(snapshot, api, <Keys />);
      expect(screen.getByRole('button', { name: /^Act last/ })).not.toHaveAttribute('aria-disabled', 'true');
      await user.keyboard('d');
      await waitFor(() =>
        expect(useTacticalUi.getState().announcement?.text).toContain(
          'Brenna follows Goblin 2 in the order.',
        ),
      );
    });

    it("goes by the party's own order with the lens off, which tells nobody of the hidden monster", () => {
      renderWithTable(
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>,
        { snapshot: hiddenLast(), preferences: { refereeLens: false } },
      );
      expect(screen.getByRole('button', { name: /^Act last/ })).toHaveAccessibleDescription(
        'Brenna is already last.',
      );
    });

    it('says nothing of an answer that comes after another save was restored', async () => {
      const api = createFakeApi();
      const snapshot = afterMoves([]);
      const { game, table } = snapshot;
      if (!game || !table || !game.view.encounter?.tactical) throw new Error('The fixture has no battle.');
      table.settings.ruleset.individual_initiative = true;
      const delayed = structuredClone(game);
      if (delayed.view.encounter?.tactical)
        delayed.view.encounter.tactical.order = ['character-0002', 'character-0001'];
      let answer = () => {};
      api.sendCommand.mockReturnValue(
        new Promise<CommandResult>((resolve) => {
          answer = () => resolve(accepted(delayed));
        }),
      );
      useTacticalUi.setState({ selected: 'character-0001' });
      const { user, store } = screenOf(snapshot, api);
      await user.click(screen.getByRole('button', { name: /^Act last/ }));
      act(() =>
        store.setState({
          game: {
            ...game,
            session_id: 'restored',
            game_number: (game.game_number ?? 0) + 1,
            revision: game.revision + 9,
          },
        }),
      );
      await act(async () => {
        answer();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(useTacticalUi.getState().announcement?.text ?? '').not.toContain('follows');
    });
  });

  it("asks before ending the party's turn while members can still act", async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    useTacticalUi.setState({ selected: 'character-0001' });
    const { user } = screenOf(snapshot, api);
    await user.click(screen.getByRole('button', { name: "End the party's turn" }));
    const dialog = await screen.findByRole('alertdialog', { name: "End the party's turn?" });
    expect(within(dialog).getByText(/won't get to act this round\.$/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: "End the party's turn" }));
    expect(api.sendCommand).toHaveBeenCalledTimes(1);
  });
});

describe('a failed or refused declare step', () => {
  it("says the round's choices didn't load, in place of the rows, and disables Start round", () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    if (snapshot.tactical) {
      snapshot.tactical.unavailable = true;
      snapshot.tactical.options = null;
    }
    screenOf(snapshot);
    expect(screen.getByText("The choices for round 1 didn't load. Trying again.")).toBeInTheDocument();
    expect(screen.queryByText('Nothing to declare')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Declare round 1' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Start round 1/ })).toBeDisabled();
  });

  it("words a refused start of the round in the game's terms, not as the raw message", async () => {
    const api = createFakeApi();
    api.openTacticalRound.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Unprocessable',
        status: 422,
        code: 'command_rejected',
        detail: 'tactical.round.already_open',
        rejections: [{ code: 'tactical.round.already_open', params: {} }],
      }),
    );
    const warning = vi.spyOn(toast, 'warning');
    const { user } = screenOf(fixtureSnapshot('tactical-declare', 'player'), api);
    await user.click(screen.getByRole('button', { name: /^Start round 1/ }));
    await waitFor(() => expect(warning).toHaveBeenCalledWith("The round isn't over.", expect.anything()));
  });

  it("hints the N key only on the selected member's Declare nothing button", () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    for (const option of snapshot.tactical?.options?.members ?? []) option.moves = ['withdrawal'] as never;
    useTacticalUi.setState({ selected: 'character-0002' });
    screenOf(snapshot);
    const hinted = (name: string) =>
      within(screen.getByRole('listitem', { name }))
        .getByRole('button', { name: /^Declare nothing/ })
        .hasAttribute('aria-keyshortcuts');
    expect(hinted('Wren')).toBe(true);
    expect(hinted('Brenna')).toBe(false);
  });
});

describe('who can use the controls', () => {
  it('keeps End turn and the board for a person while the party moves, and takes them only while the monsters act', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    useTacticalUi.setState({ selected: 'character-0001' });
    useCombatUi.getState().setPlayback(true, () => undefined);
    const { unmount } = screenOf(snapshot);
    expect(screen.getByRole('button', { name: "End Brenna's turn" })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    unmount();
    useTacticalUi.setState({ monstersActing: true });
    screenOf(snapshot);
    expect(screen.queryByRole('button', { name: /^End / })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
  });

  it.each([true, false])("names a person's member who waits to enter, with the round open: %s", (open) => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const view = snapshot.game?.view.encounter?.tactical;
    if (!view) throw new Error('The fixture has no battle on the grid.');
    view.round_open = open;
    view.waiting = ['character-0001', 'character-0002'];
    view.combatants = view.combatants.filter(
      (combatant) => combatant.id !== 'character-0001' && combatant.id !== 'character-0002',
    );
    view.acting = view.acting.filter((id) => id !== 'character-0001' && id !== 'character-0002');
    useTacticalUi.setState({ selected: 'character-0001' });
    screenOf(snapshot);
    expect(screen.queryByText("You don't have a character in this battle.")).not.toBeInTheDocument();
    expect(screen.queryAllByRole('region', { name: "Brenna's turn" })).toHaveLength(open ? 1 : 0);
    expect(screen.getByText('Brenna is waiting for room to join the battle.')).toBeInTheDocument();
  });

  it('selects a member of the person who starts acting after the selected one stops', async () => {
    const snapshot = actingOnly(fixtureSnapshot('tactical-round', 'player'), ['character-0001']);
    useTacticalUi.setState({ selected: 'character-0001' });
    const { store } = renderWithTable(<Selection />, { snapshot });
    const game = store.getState().game as GameState;
    const view = game.view.encounter?.tactical;
    if (!view || !snapshot.tactical) throw new Error('The fixture has no battle on the grid.');
    const next = {
      ...game,
      revision: game.revision + 1,
      view: {
        ...game.view,
        encounter: { ...game.view.encounter, tactical: { ...view, acting: ['character-0002'] } },
      },
    } as unknown as GameState;
    const turn = fixtureSnapshot('tactical-round', 'player').tactical?.turns['character-0002'];
    act(() => {
      store.getState().receiveTactical({
        ...snapshot.tactical,
        revision: next.revision,
        turns: turn ? { 'character-0002': turn } : {},
      } as never);
      store.getState().receiveGame(next);
    });
    await waitFor(() => expect(useTacticalUi.getState().selected).toBe('character-0002'));
  });
});

describe('the battle keys', () => {
  function Registered() {
    const keys = useRegisteredShortcuts().filter((shortcut) => shortcut.id.startsWith('tactical.'));
    return (
      <output>{keys.map((key) => `${key.id}:${key.enabled === false ? 'off' : 'on'}`).join(' ')}</output>
    );
  }

  it('leaves T and M to exploring while no battle is in view, as when the board sits under the summary', () => {
    renderWithTable(
      <>
        <TacticalShortcuts />
        <Registered />
      </>,
      { snapshot: fixtureSnapshot('exploring', 'player') },
    );
    const text = screen.getByRole('status').textContent ?? '';
    expect(text).toContain('tactical.board:off');
    expect(text).toContain('tactical.target.next:off');
    expect(text).not.toMatch(/:on/);
  });
});

describe('starting a round with someone undecided', () => {
  function declareOf(role: 'player' | 'referee', change: (snapshot: Snapshot) => void = () => undefined) {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-declare', role);
    for (const option of snapshot.tactical?.options?.members ?? [])
      option.moves = ['fighting_withdrawal', 'retreat'];
    change(snapshot);
    return screenOf(snapshot, api);
  }

  /** What the question says after it's asked. */
  async function questionOf({ user }: ReturnType<typeof screenOf>) {
    await user.click(screen.getByRole('button', { name: /^Start round 1/ }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Start round 1?' });
    return within(dialog);
  }

  it('says what each member loses, from the choices that the game offers them', async () => {
    const dialog = await questionOf(
      declareOf('referee', (snapshot) => {
        const { table, game, tactical } = snapshot;
        const sam = table?.members.find((member) => member.name === 'Sam');
        if (!table || !game || !sam || !tactical?.options)
          throw new Error('The fixture has no declare step.');
        table.members.push({ ...sam, user_id: 'usr_theo', name: 'Theo' });
        for (const seat of game.seats) seat.user_id = seat.name === 'Tamsin' ? 'usr_theo' : sam.user_id;
        const [brenna, wren, osric, tamsin] = tactical.options.members;
        if (!brenna || !wren || !osric || !tamsin) throw new Error('The fixture has no four members.');
        Object.assign(brenna, { moves: [], spells: [{ spell_id: 'sleep', reversed: false }] });
        Object.assign(wren, { moves: ['retreat'] });
        Object.assign(osric, { slow_weapons: ['two_handed_sword'] });
      }),
    );
    expect(
      dialog.getByText(
        "Sam and Theo haven't finished giving orders. Brenna won't get to cast a spell this round. Osric won't get to attack with a slow weapon this round. Osric and Tamsin won't get to make a fighting withdrawal or retreat this round. Wren won't get to retreat this round.",
      ),
    ).toBeInTheDocument();
  });

  it("counts the starter's own undecided members among the losses, and names only the others", async () => {
    const dialog = await questionOf(
      declareOf('player', ({ table, game, user }) => {
        const sam = table?.members.find((member) => member.name === 'Sam');
        if (!table || !game || !sam) throw new Error('The fixture has no declare step.');
        table.settings.party_control = 'anyone';
        table.members.push({ ...sam, user_id: 'usr_theo', name: 'Theo' });
        for (const seat of game.seats) seat.user_id = seat.name === 'Osric' ? 'usr_theo' : user.id;
      }),
    );
    expect(
      dialog.getByText(
        "Theo hasn't finished giving orders. Brenna, Wren, Osric, and Tamsin won't get to make a fighting withdrawal or retreat this round.",
      ),
    ).toBeInTheDocument();
  });

  it('stays open while anyone is undecided, and goes once nobody is or another round comes', async () => {
    const moves = "won't get to make a fighting withdrawal or retreat this round.";
    const shown = declareOf('player', ({ table, game, user }) => {
      const sam = table?.members.find((member) => member.name === 'Sam');
      if (!table || !game || !sam) throw new Error('The fixture has no declare step.');
      table.settings.party_control = 'anyone';
      table.members.push({ ...sam, user_id: 'usr_theo', name: 'Theo' });
      for (const seat of game.seats) seat.user_id = seat.name === 'Osric' ? 'usr_theo' : user.id;
    });
    const dialog = await questionOf(shown);
    expect(dialog.getByText(/^Theo hasn't finished giving orders\./)).toBeInTheDocument();
    const decided = (...ids: string[]) =>
      act(() => {
        const { tactical } = shown.store.getState();
        if (!tactical) throw new Error('The fixture has no declare step.');
        shown.store.getState().receiveTactical({
          ...tactical,
          declarations: Object.fromEntries(ids.map((id) => [id, { character_id: id, reversed: false }])),
        });
      });
    decided('character-0003');
    // Only the starter's own members are left, so nobody is named, and what they give up stays.
    expect(dialog.getByText(`Brenna, Wren, and Tamsin ${moves}`)).toBeInTheDocument();
    decided('character-0003', 'character-0001', 'character-0004');
    expect(dialog.getByText(`Wren ${moves}`)).toBeInTheDocument();
    decided('character-0003', 'character-0001', 'character-0004', 'character-0002');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(shown.api.openTacticalRound).not.toHaveBeenCalled();
  });

  it('goes when the round opens on another screen', async () => {
    const shown = declareOf('player');
    await questionOf(shown);
    act(() => {
      const { game } = shown.store.getState();
      const next = structuredClone(game);
      const view = next?.view.encounter?.tactical;
      if (!next || !view) throw new Error('The fixture has no battle on the grid.');
      next.revision += 1;
      view.round_open = true;
      shown.store.getState().receiveGame(next);
      const { tactical } = shown.store.getState();
      if (tactical) shown.store.getState().receiveTactical({ ...tactical, revision: next.revision });
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  /** A declare step in which only Osric has something to declare, and nobody plays him. */
  function unplayed(people: 'alone' | 'friends') {
    return declareOf('player', ({ table, game, tactical }) => {
      if (!table || !game || !tactical?.options) throw new Error('The fixture has no declare step.');
      table.kind = 'no_referee';
      table.settings.party_control = 'anyone';
      if (people === 'alone') table.members = table.members.filter((member) => member.name === 'Sam');
      for (const seat of game.seats) if (seat.name === 'Osric') seat.user_id = null;
      const osric = game.view.party.find((member) => member.name === 'Osric')?.id;
      tactical.options.members = tactical.options.members.filter((entry) => entry.character_id === osric);
    });
  }

  it('says what a member nobody plays loses in a game that friends share, and names no owner', async () => {
    const dialog = await questionOf(unplayed('friends'));
    expect(
      dialog.getByText("Osric won't get to make a fighting withdrawal or retreat this round."),
    ).toBeInTheDocument();
  });

  it('asks nothing of a person who plays alone, who gives every order', async () => {
    const { user, api } = unplayed('alone');
    await user.click(screen.getByRole('button', { name: /^Start round 1/ }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.openTacticalRound).toHaveBeenCalledTimes(1);
  });

  it("names the referee for a member in an empty player's seat", async () => {
    const empty = declareOf('player', ({ game, tactical, table }) => {
      if (!game || !tactical?.options || !table) throw new Error('The fixture has no declare step.');
      table.settings.party_control = 'anyone';
      const seat = game.seats.find(({ name }) => name === 'Osric');
      if (!seat) throw new Error('The fixture has no seat for Osric.');
      seat.user_id = null;
      const { options } = tactical;
      options.members = options.members.filter((entry) => entry.character_id === seat.member_id);
    });
    const dialog = await questionOf(empty);
    expect(
      dialog.getByText(
        "The referee hasn't finished giving orders. Osric won't get to make a fighting withdrawal or retreat this round.",
      ),
    ).toBeInTheDocument();
  });

  it('tells a referee with the lens off that they still have a companion to declare for', async () => {
    const snapshot = withCompany('tactical-declare', 'referee');
    const options = snapshot.tactical?.options;
    const [first] = options?.members ?? [];
    if (!options || !first) throw new Error('The fixture has no declare step.');
    options.members = [{ ...first, character_id: MIREL, moves: ['fighting_withdrawal', 'retreat'] }];
    const dialog = await questionOf(screenOf(snapshot, undefined, null, { refereeLens: false }));
    expect(
      dialog.getByText(
        "You haven't finished giving orders. Mirel won't get to make a fighting withdrawal or retreat this round.",
      ),
    ).toBeInTheDocument();
  });

  it('says that a member declared nothing, to the person who decided and to everyone else', () => {
    declareOf('player', (snapshot) => {
      if (snapshot.tactical)
        snapshot.tactical.declarations = {
          'character-0001': { character_id: 'character-0001', reversed: false },
          'character-0003': { character_id: 'character-0003', reversed: false },
        };
    });
    for (const name of ['Brenna', 'Osric'])
      expect(
        within(screen.getByRole('listitem', { name })).getByText('Declared nothing'),
      ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/nothing this round/i);
  });

  it("asks a referee, since every member is another person's, and names who hasn't decided", async () => {
    const { user, api } = declareOf('referee');
    await user.click(screen.getByRole('button', { name: /^Start round 1/ }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Start round 1?' });
    expect(
      within(dialog).getByText(/^You haven't finished|^Sam hasn't finished|^You and/),
    ).toBeInTheDocument();
    expect(api.openTacticalRound).not.toHaveBeenCalled();
  });

  it('asks a player nothing while only their own members are undecided', async () => {
    const { user, api } = declareOf('player', ({ tactical }) => {
      if (!tactical?.options) throw new Error('The fixture has no declare step.');
      tactical.declarations = Object.fromEntries(
        ['character-0003', 'character-0004'].map((id) => [id, { character_id: id, reversed: false }]),
      );
    });
    await user.click(screen.getByRole('button', { name: /^Start round 1/ }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.openTacticalRound).toHaveBeenCalledTimes(1);
  });
});
