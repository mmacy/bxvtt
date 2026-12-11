import type { CommandResult, GameState } from '@bxvtt/shared/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { BattleTab } from './BattleTab';
import { ConfirmHost } from './ConfirmHost';
import { resetPickState } from './pick';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';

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

function screenOf(snapshot: Snapshot, api = createFakeApi()) {
  return renderWithTable(
    <>
      <BattleTab />
      <ConfirmHost />
      <ActionBar aria-label="Party actions">
        <TacticalActions />
      </ActionBar>
    </>,
    { snapshot, api },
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

beforeEach(() => {
  resetTacticalUi();
  resetPickState();
});

describe('between rounds', () => {
  it('lists each member with what they can declare, and says nothing to declare for the rest', () => {
    screenOf(fixtureSnapshot('tactical-declare', 'player'));
    expect(screen.getByRole('heading', { name: 'Declare round 1' })).toBeInTheDocument();
    const rows = within(screen.getByRole('list', { name: 'Declare round 1' })).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Brenna', 'Wren', 'Osric', 'Tamsin']);
    expect(within(rows[0] as HTMLElement).getByText('Nothing to declare')).toBeInTheDocument();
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
    expect(api.openTacticalRound).toHaveBeenCalledWith(store.getState().tableId, snapshot.game?.revision);
  });

  it('tells a player who may not start the round who the table waits for', () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    if (snapshot.table) snapshot.table.settings.caller_user_id = snapshot.table.created_by;
    screenOf(snapshot);
    expect(screen.queryByRole('button', { name: /^Start round/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /^Waiting for .* \(the caller\) or the referee to start round 1\.$|^Waiting for the referee to start round 1\.$/,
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

  it("shows another person's member read-only and says who the table waits for", () => {
    const snapshot = actingOnly(fixtureSnapshot('tactical-round', 'player'), ['character-0003']);
    useTacticalUi.setState({ selected: 'character-0003' });
    screenOf(snapshot);
    const turn = screen.getByRole('region', { name: "Osric's turn" });
    expect(within(turn).queryByText(/highlighted square/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Waiting for .* \(Osric\)\.$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^End / })).not.toBeInTheDocument();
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
    expect(screen.getByRole('heading', { name: 'The monsters are acting' })).toBeInTheDocument();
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
    expect(within(dialog).getByText(/^Brenna can still /)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it("asks before ending the party's turn while members can still act", async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    useTacticalUi.setState({ selected: 'character-0001' });
    const { user } = screenOf(snapshot, api);
    await user.click(screen.getByRole('button', { name: "End the party's turn" }));
    const dialog = await screen.findByRole('alertdialog', { name: "End the party's turn?" });
    expect(within(dialog).getByText(/can still act this round\.$/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: "End the party's turn" }));
    expect(api.sendCommand).toHaveBeenCalledTimes(1);
  });
});
