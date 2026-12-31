/** The list of who stayed in town: who may bring each one back, what stops it, and where the refusal and the focus go. */
import type { AwayView } from '@bxvtt/shared/bxapi';
import type { CommandResult } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import { fixtureSnapshot, type FixtureRole, type FixtureStage } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { accepted, offerExpeditionCommands, refused, withNoReferee } from '@/features/town/testKit';
import { waitingEntries } from './joinGame';
import { InTown } from './InTown';
import { PartyPanel } from './PartyPanel';

const PIM = 'character-0009';
const EDDA = 'character-0010';

const person = (id: string, name: string, more: Partial<AwayView> = {}): AwayView => ({
  id,
  name,
  town_name: 'Hollin Ferry',
  class_id: 'thief',
  class_name: 'Thief',
  kind: 'player_character',
  conditions: [],
  dead: false,
  ...more,
});

/** Pim, whom the viewer or a friend plays, and Edda, a retainer whom nobody plays. */
function town(options: { role?: FixtureRole; stage?: FixtureStage; mine?: boolean } = {}) {
  const { role = 'player', stage = 'town', mine = true } = options;
  const base = fixtureSnapshot(stage, role);
  const snapshot = role === 'player' ? withNoReferee(base) : base;
  const game = offerExpeditionCommands(snapshot);
  game.view.away = [person(PIM, 'Pim'), person(EDDA, 'Edda', { kind: 'retainer' })];
  const other = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
  if (other === undefined) throw new Error('The fixture has no friend.');
  game.waiting = [{ member_id: PIM, name: 'Pim', user_id: mine ? snapshot.user.id : other.user_id }];
  return { snapshot, game, friend: other };
}

const row = (name: string) => {
  const found = screen.getByText(name).closest('li');
  if (found === null) throw new Error(`No row for ${name}.`);
  return found;
};
const back = (name: string) => screen.queryByRole('button', { name: `Bring back ${name}` });

beforeEach(() => useTableUi.getState().reset());

describe('Waiting in town', () => {
  it('lists who waits, with what each one is, and brings back the one whose button is pressed', async () => {
    const { snapshot, game } = town();
    const { api, user } = renderWithTable(<PartyPanel />, { snapshot });
    const list = screen.getByRole('list', { name: 'Waiting in town' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(row('Pim')).toHaveTextContent('Thief');
    expect(row('Edda')).toHaveTextContent('Retainer, thief');
    const [first] = game.view.party;
    if (first === undefined) throw new Error('The fixture has no party.');
    const party = [...game.view.party, { ...first, id: PIM, name: 'Pim' }];
    api.sendCommand.mockResolvedValue(
      accepted(game, [], { away: [person(EDDA, 'Edda', { kind: 'retainer' })], party }),
    );
    await user.click(screen.getByRole('button', { name: 'Bring back Pim' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({ command_type: 'rejoin', character_id: PIM });
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-member-id', PIM));
  });

  it("has a button for the viewer's own character and for one whom nobody plays, and none for a friend's", () => {
    const { snapshot } = town({ mine: false });
    renderWithTable(<InTown />, { snapshot });
    expect(back('Pim')).toBeNull();
    expect(back('Edda')).toBeEnabled();
  });

  it('gives the buttons to the referee at a table with one, off without the lens, and none to a player', () => {
    const first = renderWithTable(<InTown />, { snapshot: town({ role: 'referee' }).snapshot });
    expect(back('Pim')).toBeEnabled();
    first.unmount();
    const second = renderWithTable(<InTown />, {
      snapshot: town({ role: 'referee' }).snapshot,
      preferences: { refereeLens: false },
    });
    expect(back('Pim')).toHaveAttribute('aria-disabled', 'true');
    second.unmount();
    const snapshot = fixtureSnapshot('town', 'player');
    offerExpeditionCommands(snapshot).view.away = [person(PIM, 'Pim')];
    renderWithTable(<InTown />, { snapshot });
    expect(row('Pim')).toBeInTheDocument();
    expect(back('Pim')).toBeNull();
  });

  it('has no buttons outside the town', () => {
    renderWithTable(<InTown />, { snapshot: town({ stage: 'exploring' }).snapshot });
    expect(row('Pim')).toBeInTheDocument();
    expect(back('Pim')).toBeNull();
  });

  it('says that a fallen party brings nobody back, before it says that the party is full', () => {
    const { snapshot, game } = town();
    game.view.marching_order = game.view.party.map((member) => member.id);
    game.max_party_size = game.view.party.length;
    const first = renderWithTable(<InTown />, { snapshot });
    expect(back('Pim')).toHaveAccessibleDescription('The party is full.');
    first.unmount();
    game.view.party_fallen = true;
    renderWithTable(<InTown />, { snapshot });
    expect(back('Pim')).toHaveAccessibleDescription('No one who fell with the party is standing.');
  });

  it("puts a refusal in the row of the one who can't come back, and keeps focus on the button", async () => {
    const { snapshot, game } = town();
    const { api, user } = renderWithTable(<InTown />, { snapshot });
    api.sendCommand.mockResolvedValue(refused(game, 'town.recruit.party_full', { limit: 4 }));
    await user.click(screen.getByRole('button', { name: 'Bring back Pim' }));
    expect(
      await within(row('Pim')).findByText('This adventure allows at most 4 living player characters.'),
    ).toBeInTheDocument();
    expect(within(row('Edda')).queryByText(/allows at most/)).not.toBeInTheDocument();
    expect(back('Pim')).toHaveFocus();
  });

  it('drops a refusal once what it was about changes, and keeps it through anything else', async () => {
    const { snapshot, game } = town();
    const { api, user, store } = renderWithTable(<InTown />, { snapshot });
    api.sendCommand.mockResolvedValue(refused(game, 'town.recruit.party_full', { limit: 4 }));
    await user.click(screen.getByRole('button', { name: 'Bring back Pim' }));
    await within(row('Pim')).findByText(/allows at most/);
    act(() => store.setState({ game: { ...game, revision: game.revision + 1 } }));
    expect(within(row('Pim')).getByText(/allows at most/)).toBeInTheDocument();
    // Edda comes back, so the party isn't the one that the game answered for.
    const later = { ...game, view: { ...game.view, away: game.view.away.slice(0, 1) } };
    act(() => store.setState({ game: later }));
    expect(within(row('Pim')).queryByText(/allows at most/)).not.toBeInTheDocument();
    act(() => store.setState({ game }));
    expect(within(row('Pim')).queryByText(/allows at most/)).not.toBeInTheDocument();
  });

  it('shows no refusal that arrives after what it was about has changed', async () => {
    const { snapshot, game } = town();
    const { api, user, store } = renderWithTable(<InTown />, { snapshot });
    let answer: (result: CommandResult) => void = () => {};
    api.sendCommand.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await user.click(screen.getByRole('button', { name: 'Bring back Pim' }));
    const later = {
      ...game,
      revision: game.revision + 1,
      view: { ...game.view, away: game.view.away.slice(0, 1) },
    };
    act(() => store.setState({ game: later }));
    await act(async () => answer(refused(game, 'town.recruit.party_full', { limit: 4 })));
    expect(back('Pim')).toBeEnabled();
    expect(screen.queryByText(/allows at most/)).not.toBeInTheDocument();
  });

  it('follows the person whom someone else brings back, when focus was on their button', async () => {
    const { snapshot, game } = town();
    game.view.away = game.view.away.slice(1);
    const { store } = renderWithTable(<PartyPanel />, { snapshot });
    const [first] = game.view.party;
    if (first === undefined) throw new Error('The fixture has no party.');
    const together = {
      ...game.view,
      away: [],
      party: [...game.view.party, { ...first, id: EDDA, name: 'Edda' }],
    };
    act(() => back('Edda')?.focus());
    act(() => store.setState({ game: { ...game, view: together } }));
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-member-id', EDDA));
  });

  it('leaves focus where it is when someone else brings back a character', async () => {
    const { snapshot, game } = town();
    const { store } = renderWithTable(<PartyPanel />, { snapshot });
    act(() => back('Edda')?.focus());
    act(() => back('Pim')?.focus());
    act(() =>
      store.setState({ game: { ...game, view: { ...game.view, away: game.view.away.slice(0, 1) } } }),
    );
    await act(async () => {});
    expect(back('Pim')).toHaveFocus();
  });

  it.each(['player', 'referee'] as const)(
    "marks the viewer's own character with one word, as a %s",
    (role) => {
      const { snapshot } = town({ role });
      const { unmount } = renderWithTable(<InTown />, { snapshot });
      expect(within(row('Pim')).getByText('Yours')).toBeInTheDocument();
      unmount();
      // Alone too, where a retainer whom nobody plays can wait beside them.
      snapshot.table.members = snapshot.table.members.filter((member) => member.user_id === snapshot.user.id);
      renderWithTable(<InTown />, { snapshot });
      expect(within(row('Pim')).getByText('Yours')).toBeInTheDocument();
      expect(within(row('Edda')).queryByText('Yours')).not.toBeInTheDocument();
    },
  );

  it('shows a dead character by one chip, and says how old the other conditions are', () => {
    const { snapshot, game } = town();
    game.view.away = [person(PIM, 'Pim', { dead: true, conditions: ['dead', 'poisoned'] })];
    const first = renderWithTable(<InTown />, { snapshot });
    expect(within(row('Pim')).getAllByText('Dead')).toHaveLength(1);
    expect(row('Pim')).not.toHaveTextContent(/poison/i);
    expect(screen.queryByText(/at departure/)).not.toBeInTheDocument();
    first.unmount();
    game.view.away = [person(PIM, 'Pim', { conditions: ['petrified'] })];
    renderWithTable(<InTown />, { snapshot });
    expect(screen.getByText('Conditions at departure')).toBeInTheDocument();
  });

  it('comes first, with the main button, for someone whose only character waits', () => {
    const { snapshot, game } = town();
    game.seats = game.seats.filter((seat) => seat.user_id !== snapshot.user.id);
    renderWithTable(<PartyPanel />, { snapshot });
    const mine = screen.getByRole('button', { name: 'Bring back Pim' });
    const order = screen.getByRole('list', { name: 'Marching order' });
    expect(mine.compareDocumentPosition(order) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole('list', { name: 'Waiting in town' })).toHaveLength(1);
  });
});

it("doesn't offer someone in town as a character who waits to join", () => {
  const entry = {
    id: 'chr_1',
    owner_user_id: 'usr_1',
    name: 'Pim',
    class_id: 'thief',
    level: 1,
    member_id: null,
    left_game: false,
  };
  expect(waitingEntries([entry as never])).toHaveLength(1);
  expect(waitingEntries([{ ...entry, away_member_id: PIM } as never])).toEqual([]);
});
