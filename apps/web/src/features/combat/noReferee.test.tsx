/** A battle in a game with no referee: the board's footer by head count, who may declare for whom, and the banner. */
import type { DeclarationsState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { BattleBoard } from './BattleBoard';
import { CombatActions } from './CombatActions';
import { resetCombatMemory } from './memory';
import { acceptAll } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetQuickActions } from './quick';
import { resetCombatUi, useCombatUi } from './state';

/** The battle of the fixtures in a game with no referee: Sam reads it, and Brenna and Wren are Sam's. */
function battle({ alone = false } = {}): Snapshot {
  const snapshot = fixtureSnapshot('battle', 'player');
  const { table, game } = snapshot;
  if (!table || !game) throw new Error('The fixture has no game.');
  table.kind = 'no_referee';
  table.settings.auto_resolve = true;
  table.settings.party_control = 'anyone';
  if (alone) {
    table.members = table.members.filter((member) => member.user_id === snapshot.user?.id);
    game.seats = game.seats.map((seat) => ({ ...seat, user_id: snapshot.user?.id ?? null }));
  }
  return snapshot;
}

const footer = () => screen.getByRole('contentinfo');
const row = (name: string) => {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByText(name, { exact: true }));
  if (!item) throw new Error(`No row for ${name}.`);
  return item;
};
const ruthOf = (snapshot: Snapshot) => {
  const ruth = snapshot.table?.members.find((member) => member.name === 'Ruth')?.user_id;
  if (ruth === undefined) throw new Error('The fixture has no Ruth.');
  return ruth;
};

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetJudgements();
  resetQuickActions();
});

function show(snapshot: Snapshot) {
  const api = createFakeApi();
  api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.rules.mockResolvedValue({ abilities: [] } as never);
  return Object.assign(renderWithTable(<BattleBoard />, { snapshot, api }), { api });
}

describe("the board's footer in a game with no referee", () => {
  it('has only the count and Declare all for a person alone', () => {
    show(battle({ alone: true }));
    expect(footer()).toHaveTextContent('1 of 4 declared');
    expect(footer()).not.toHaveTextContent(/Waiting|resolves|Declare for/);
    expect(screen.queryByRole('button', { name: /^Resolve/ })).not.toBeInTheDocument();
  });

  it('says whom the round waits for with a friend, and has no Resolve now', () => {
    const snapshot = battle();
    show(snapshot);
    expect(footer()).toHaveTextContent('Waiting for you (Wren) and Ruth (Osric and Tamsin).');
    expect(screen.queryByRole('button', { name: /^Resolve/ })).not.toBeInTheDocument();
    expect(within(row('Osric')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('opens the rows of a friend who is away, or for whom the round has waited long', async () => {
    const snapshot = battle();
    const { store } = show(snapshot);
    act(() =>
      store.setState({
        away: [{ user_id: ruthOf(snapshot), since: '2026-12-23T08:00:00Z', stepped_away: false }],
      }),
    );
    expect(footer()).toHaveTextContent('Ruth is away, so anyone here can declare for Osric and Tamsin.');
    expect(within(row('Osric')).getAllByRole('button').length).toBeGreaterThan(0);
    act(() => store.setState({ away: [], longWaits: ['character-0003'] }));
    expect(footer()).toHaveTextContent('Anyone can declare for Osric.');
    expect(within(row('Osric')).getAllByRole('button').length).toBeGreaterThan(0);
    expect(within(row('Tamsin')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('has the characters of someone away hold with one button', async () => {
    const snapshot = battle();
    const { store, user, api } = show(snapshot);
    expect(screen.queryByRole('button', { name: 'Have them hold' })).not.toBeInTheDocument();
    act(() =>
      store.setState({
        away: [{ user_id: ruthOf(snapshot), since: '2026-12-23T08:00:00Z', stepped_away: false }],
      }),
    );
    api.holdForAway.mockResolvedValue(snapshot.declarations as DeclarationsState);
    await user.click(screen.getByRole('button', { name: 'Have them hold' }));
    expect(api.holdForAway).toHaveBeenCalledWith(snapshot.table?.id, snapshot.declarations?.round);
  });

  it('offers Flee for the deserter of a friend who is away, whose row has no other control', async () => {
    const snapshot = battle();
    const osric = snapshot.game?.view.party.find((member) => member.id === 'character-0003');
    if (!osric) throw new Error('The fixture has no Osric.');
    osric.kind = 'retainer';
    osric.retainer = { ...osric.retainer, deserting: true } as never;
    const { store } = show(snapshot);
    expect(within(row('Osric')).queryByRole('button')).not.toBeInTheDocument();
    act(() => store.setState({ longWaits: ['character-0003'] }));
    expect(await within(row('Osric')).findByRole('button', { name: /^Flee/ })).toBeInTheDocument();
  });

  it('credits the friend who declared in place of the player', () => {
    const snapshot = battle();
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declared_by['character-0001'] = ruthOf(snapshot);
    declarations.declared_for = { 'character-0001': snapshot.user?.id ?? '' };
    show(snapshot);
    expect(within(row('Brenna')).getByText(/^Declared by Ruth:/)).toBeInTheDocument();
  });

  it('offers to resolve a round that failed, because no referee can', async () => {
    const snapshot = battle({ alone: true });
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declared = [...declarations.declarers];
    declarations.resolve_failed = 'bxapi_error';
    const { user, api } = show(snapshot);
    api.resolveRound.mockRejectedValue(new Error('stop here'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      "The round didn't resolve. Change an action or try again. If it keeps happening, tell the server host.",
    );
    await user.click(screen.getByRole('button', { name: 'Resolve round' }));
    await waitFor(() => expect(api.resolveRound).toHaveBeenCalled());
  });
});

describe('the action bar in a game with no referee', () => {
  const inBar = (name: RegExp) =>
    within(screen.getByRole('toolbar', { name: 'Party actions' })).queryByRole('button', { name });

  it('leaves declaring to the open board, keeps its keys, and has the buttons while the board is collapsed', async () => {
    const snapshot = battle({ alone: true });
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.previous = Object.fromEntries(
      ['character-0002', 'character-0003'].map((id) => [id, { character_id: id, action: 'hold' }]),
    ) as never;
    const api = createFakeApi();
    api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
    api.rules.mockResolvedValue({ abilities: [] } as never);
    api.declare.mockResolvedValue(declarations);
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <BattleBoard />
        <ActionBar aria-label="Party actions">
          <CombatActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
    await within(footer()).findByRole('button', { name: /^Declare all/ });
    expect(inBar(/Declare|Actions for/)).not.toBeInTheDocument();
    await user.keyboard('{Shift>}A{/Shift}');
    await waitFor(() => expect(api.declare).toHaveBeenCalled());
    act(() => useCombatUi.getState().setCollapsed(true));
    await waitFor(() => expect(inBar(/^Declare all/)).toBeInTheDocument());
  });
});

describe('a fight with no player character standing', () => {
  it('says who still takes orders, and goes on', () => {
    const snapshot = battle();
    if (snapshot.game)
      snapshot.game.last_standing = { kind: 'retainer', member_ids: ['character-0003'], may_play_on: [] };
    show(snapshot);
    const banner = screen.getByText('No player character is standing').closest('[role="status"]');
    expect(banner).toHaveTextContent('Osric still takes orders.');
    expect(screen.queryByRole('button', { name: /^Play on/ })).not.toBeInTheDocument();
  });

  it('counts several, and says nothing at a table with a referee', () => {
    const snapshot = battle();
    if (snapshot.game)
      snapshot.game.last_standing = {
        kind: 'retainer',
        member_ids: ['character-0003', 'character-0004'],
        may_play_on: [],
      };
    const { unmount } = show(snapshot);
    expect(screen.getByText('Osric and Tamsin still take orders.')).toBeInTheDocument();
    unmount();
    if (snapshot.table) snapshot.table.kind = 'refereed';
    show(snapshot);
    expect(screen.queryByText('No player character is standing')).not.toBeInTheDocument();
  });
});
