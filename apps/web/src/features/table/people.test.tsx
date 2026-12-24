import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useTableUi, type TableStore } from '@/app';
import { fixtureSnapshot, type FixtureRole, type Snapshot } from '@/app/testing/fixtures';
import { StoryProvider } from '@/features/feed';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { EndScreen } from './EndScreen';
import { Moments, MomentsNews } from './Moments';
import { SeatsDialog } from './SeatsDialog';

const BRENNA = 'character-0001';
const HILD = 'character-0005';
const MIREL = 'character-0006';

afterEach(() => useTableUi.getState().reset());

/** Sam's Brenna employs Hild, who can be dead, and the referee controls Mirel, who is. */
function company(role: FixtureRole, hildDead = true): Snapshot {
  const snapshot = fixtureSnapshot('exploring', role);
  const game = snapshot.game;
  const [brenna] = game?.view.party ?? [];
  if (game === null || brenna === undefined) throw new Error('The fixture has no party.');
  game.view.party.push({
    ...brenna,
    id: HILD,
    name: 'Hild',
    kind: 'retainer',
    controller_id: BRENNA,
    ordered_by: BRENNA,
    conditions: hildDead ? ['dead'] : [],
    current_hp: hildDead ? 0 : 4,
    retainer: {
      employer_id: BRENNA,
      wage_cp_per_day: 50,
      treasure_share_pct: 0,
      xp_share_pct: 50,
      owed_cp: 0,
      deserting: false,
      unsettled: false,
      adventure_share_cp: 0,
    },
  });
  game.view.companions = [
    {
      id: MIREL,
      name: 'Mirel',
      class_id: 'fighter',
      class_name: 'Fighter',
      wielded: [],
      conditions: [],
      dead: true,
    },
  ];
  game.view.marching_order = game.view.party.map((member) => member.id).concat(MIREL);
  return snapshot;
}

it("tells the referee who else a seat's player gives orders to", () => {
  renderWithTable(<SeatsDialog />, { snapshot: company('referee', false) });
  act(() => useTableUi.getState().setSeatsOpen(true));
  const seats = screen.getByRole('list', { name: 'Seats in marching order' });
  // Nobody but a player character has a seat.
  expect(within(seats).getAllByRole('listitem')).toHaveLength(4);
  expect(within(seats).getAllByText(/^Also gives orders to/)).toHaveLength(1);
  expect(within(seats).getByText('Also gives orders to Hild')).toBeInTheDocument();
});

it('leaves the dead out of the people a seat gives orders to', () => {
  renderWithTable(<SeatsDialog />, { snapshot: company('referee') });
  act(() => useTableUi.getState().setSeatsOpen(true));
  expect(screen.queryByText(/^Also gives orders to/)).not.toBeInTheDocument();
});

it("ends the game with everyone in the party, the referee's companion included", () => {
  const snapshot = company('player');
  if (snapshot.game !== null) snapshot.game.mode = 'game_over';
  renderWithTable(<EndScreen />, { snapshot });
  expect(screen.getByText('Hild and Mirel', { selector: 'dd' })).toBeInTheDocument();
  const rows = within(screen.getByRole('list', { name: 'The party' })).getAllByRole('listitem');
  expect(rows).toHaveLength(6);
  const mirel = rows.at(-1);
  if (mirel === undefined) throw new Error('Mirel has no row.');
  expect(mirel).toHaveTextContent('Mirel');
  expect(within(mirel).getByText('Dead')).toBeInTheDocument();
  expect(mirel).not.toHaveTextContent('XP');
});

describe('the card for a change in the party', () => {
  function arrive(store: TableStore, events: Array<Record<string, unknown>>): void {
    const state = store.getState();
    const entry: FeedEntry = {
      seq: (state.feed.at(-1)?.seq ?? 0) + 1,
      created_at: '2026-12-18T20:00:00Z',
      user_id: 'usr_referee',
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'join_party',
      revision: (state.game?.revision ?? 0) + 1,
      session_id: state.game?.session_id ?? '',
      messages: events.map(() => ''),
      events: events as GameEntry['events'],
    };
    act(() => store.setState({ feed: [...state.feed, entry] }));
  }
  const joins = {
    event_type: 'member_added',
    code: 'session.member.added',
    visibility: 'player',
    character_id: MIREL,
    name: 'Mirel',
    class_id: 'fighter',
    shown_class_id: 'fighter',
    level: 1,
    kind: 'companion',
    controller_id: null,
  };

  const cards = (
    <StoryProvider visible={false}>
      <MomentsNews />
      <Moments place="map" />
    </StoryProvider>
  );

  it('stays until the viewer closes it', async () => {
    const { store, user } = renderWithTable(cards, { snapshot: company('player') });
    arrive(store, [joins]);
    const card = screen.getByRole('region', { name: 'Party changes' });
    expect(within(card).getByText('Mirel, a fighter, joins the party as a companion.')).toBeInTheDocument();
    expect(within(card).getByText('The referee controls Mirel.')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Party changes' })).not.toBeInTheDocument();
  });

  it('is read once, and leaves nothing for a screen reader to find after it closes', async () => {
    const { container, store, user } = renderWithTable(cards, { snapshot: company('player') });
    const said = () =>
      [...container.querySelectorAll('[aria-live="polite"]')].map((region) => region.textContent).join('');
    arrive(store, [joins]);
    expect(said()).toBe('Mirel, a fighter, joins the party as a companion. The referee controls Mirel.');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(said()).toBe('');
  });

  it('closes when a fight begins', () => {
    const { store } = renderWithTable(cards, { snapshot: company('player') });
    arrive(store, [joins]);
    const game = store.getState().game;
    if (game === null) throw new Error('No game.');
    act(() => store.setState({ game: { ...game, mode: 'encounter' } }));
    expect(screen.queryByRole('region', { name: 'Party changes' })).not.toBeInTheDocument();
  });
});
