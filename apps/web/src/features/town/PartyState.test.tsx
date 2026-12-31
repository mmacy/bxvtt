/** The notice of an open expedition and of a fallen party in town, at both kinds of table. */
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import { fixtureSnapshot, type FixtureRole, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { useMapFeedback } from '@/features/explore';
import {
  accepted,
  offerExpeditionCommands,
  partyWithPackItem,
  refused,
  stubCatalog,
  withNoReferee,
} from './testKit';
import { TownStage } from './TownStage';
import { useTownUi } from './townUi';

type State = 'open' | 'fallen';

function town(state: State, options: { role?: FixtureRole; noReferee?: boolean } = {}) {
  const { role = 'player', noReferee = role === 'player' } = options;
  const snapshot = noReferee ? withNoReferee(fixtureSnapshot('town', role)) : fixtureSnapshot('town', role);
  const game = offerExpeditionCommands(snapshot);
  game.ruleset = { xp_award_timing: 'on_return' } as typeof game.ruleset;
  game.view.expedition_open = true;
  game.view.party_fallen = state === 'fallen';
  if (state === 'fallen')
    game.view.party = game.view.party.map((member) => ({ ...member, conditions: ['dead'], current_hp: 0 }));
  return { snapshot, game };
}

function open(snapshot: Snapshot, preferences = {}) {
  const api = createFakeApi();
  stubCatalog(api);
  return renderWithTable(<TownStage />, { snapshot, api, preferences });
}

const notice = (badge: string) => screen.getByText(badge).closest<HTMLElement>('[role="status"]');
const labels = (badge: string) =>
  within(notice(badge) as HTMLElement)
    .queryAllByRole('button')
    .map((button) => button.textContent);

beforeEach(() => {
  localStorage.clear();
  useTownUi.getState().reset();
  useTableUi.getState().reset();
});

describe('an open expedition', () => {
  it('says what it costs to wait, on every page of the town, and ends with one command', async () => {
    const { snapshot, game } = town('open');
    const { api, user, store } = open(snapshot);
    expect(notice('Expedition open')).toHaveTextContent(
      'Spending coin before the expedition ends can cost the party XP.',
    );
    expect(notice('Expedition open')).not.toHaveTextContent('left in town');
    act(() => useTownUi.getState().setSection('outfitter'));
    expect(screen.getAllByText('Expedition open')).toHaveLength(1);
    api.sendCommand.mockResolvedValue(accepted(game, [], { expedition_open: false }));
    await user.click(screen.getByRole('button', { name: 'End the expedition' }));
    await waitFor(() => expect(screen.queryByText('Expedition open')).not.toBeInTheDocument());
    expect(api.sendCommand.mock.calls.map(([, command]) => command)).toEqual([
      { command_type: 'end_expedition' },
    ]);
    // Focus goes to something on the page under the notice, and not to the document.
    await waitFor(() => expect(document.body).not.toHaveFocus());
    expect(store.getState().game?.view.expedition_open).toBe(false);
  });

  it('says what a character in town loses while someone waits there', () => {
    const { snapshot, game } = town('open');
    game.view.away = [
      {
        id: 'character-0009',
        town_name: 'Hollin Ferry',
        name: 'Pim',
        class_id: 'thief',
        class_name: 'Thief',
        kind: 'player_character',
        conditions: [],
        dead: false,
      },
    ];
    open(snapshot);
    expect(notice('Expedition open')).toHaveTextContent(
      'Characters left in town get no XP from the expedition, and their treasure earns none.',
    );
  });

  it('has the badge and the button alone where experience comes as the party earns it', () => {
    const { snapshot, game } = town('open');
    game.ruleset = { xp_award_timing: 'immediate' } as typeof game.ruleset;
    open(snapshot);
    expect(notice('Expedition open')).toHaveTextContent(/^Expedition openEnd the expedition$/);
  });

  it("doesn't call the party ready while it can't set out", () => {
    const { snapshot, game } = town('open');
    game.view.expedition_open = false;
    for (const id of ['torch', 'tinder_box', 'rations_iron', 'waterskin', 'rope'])
      game.view.party = partyWithPackItem(game, game.view.party[0]?.id ?? '', {
        id,
        name: id,
        itemType: 'gear',
      });
    const ready = open(snapshot);
    const checklist = () =>
      screen.getByRole('heading', { name: 'Health and supplies' }).closest('section') as HTMLElement;
    expect(within(checklist()).getByText('Ready')).toBeInTheDocument();
    ready.unmount();
    game.view.expedition_open = true;
    open(snapshot);
    expect(within(checklist()).queryByText('Ready')).not.toBeInTheDocument();
  });

  it('has no button for someone who may not act for the party', () => {
    const { snapshot } = town('open', { noReferee: false });
    snapshot.table.settings = { ...snapshot.table.settings, party_control: 'caller', caller_user_id: null };
    open(snapshot);
    expect(labels('Expedition open')).toEqual([]);
  });

  it('sends nothing more once the end of the expedition wins the adventure', async () => {
    const { snapshot, game } = town('open');
    const { api, user } = open(snapshot);
    const won = accepted(game, [], { expedition_open: false });
    api.sendCommand.mockResolvedValue({
      ...won,
      mode: 'victory',
      ended: true,
      game: won.game && { ...won.game, mode: 'victory' },
    });
    await user.click(screen.getByRole('button', { name: 'End the expedition' }));
    await waitFor(() => expect(screen.queryByText('Expedition open')).not.toBeInTheDocument());
    expect(api.sendCommand).toHaveBeenCalledTimes(1);
  });
});

describe('a fallen party in town', () => {
  it('hides the open expedition, which it cannot end, and offers the saves and the end of the game', async () => {
    const { snapshot, game } = town('fallen');
    const { api, user } = open(snapshot);
    expect(screen.queryByText('Expedition open')).not.toBeInTheDocument();
    expect(notice('Fallen')).toHaveTextContent("The party can't win until one of the fallen stands again.");
    expect(labels('Fallen')).toEqual(['Restore a save', 'End the game']);
    await user.click(screen.getByRole('button', { name: 'End the game' }));
    const confirm = screen.getByRole('alertdialog', { name: 'End the game?' });
    expect(confirm).toHaveAccessibleDescription(
      'You give up the rescue for everyone. The party loses any XP still due for this expedition.',
    );
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(within(confirm).getByRole('button', { name: 'End the game' }));
    expect(api.sendCommand.mock.calls.map(([, command]) => command)).toEqual([
      { command_type: 'leave_adventure' },
    ]);
  });

  it('has one button for the temple, which leaves focus on the temple page', async () => {
    const { snapshot, game } = town('fallen');
    game.view.town_healing_prices = { ...game.view.town_healing_prices, raise_dead: 10 };
    game.view.town_healing_funds_gp = 10;
    game.view.town_healing_rejections = Object.fromEntries(
      game.view.party.map((member) => [member.id, { raise_dead: [] }]),
    );
    const { user } = open(snapshot);
    expect(labels('Fallen')[0]).toMatch(/^Go to the temple/);
    const temples = screen.getAllByRole('button', { name: /^Go to the temple/ });
    expect(temples).toHaveLength(1);
    await user.click(temples[0] as HTMLElement);
    // The notice's own rescue runs after the page has taken focus.
    await act(async () => {});
    const heading = document.querySelector('[data-town-page] h2');
    expect(heading).toBeInTheDocument();
    expect(heading).toHaveFocus();
  });

  it('is one notice, with one button for the saves, when someone can go on as a companion', () => {
    const { snapshot, game } = town('fallen');
    const last = game.view.party[3];
    if (last === undefined) throw new Error('The fixture has no fourth member.');
    Object.assign(last, { conditions: [], current_hp: 4, kind: 'retainer' });
    game.last_standing = [last.id];
    game.view.promote_rejections = { [last.id]: [] };
    open(snapshot);
    expect(screen.queryByText('No player character is standing')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Restore a save' })).toHaveLength(1);
    expect(labels('Fallen')[0]).toBe(`Play as ${last.name}`);
  });

  it('gives a referee the saves and the end of the game, and a player neither', () => {
    const first = open(town('fallen', { role: 'referee' }).snapshot);
    expect(labels('Fallen')).toEqual(['View saves', 'End the game']);
    first.unmount();
    const second = open(town('fallen', { role: 'referee' }).snapshot, { refereeLens: false });
    expect(screen.getByRole('button', { name: 'End the game' })).toHaveAttribute('aria-disabled', 'true');
    second.unmount();
    open(town('fallen', { noReferee: false }).snapshot);
    expect(labels('Fallen')).toEqual([]);
  });

  it('keeps the notice and says why when the game refuses to end', async () => {
    const { snapshot, game } = town('fallen');
    const { api, user } = open(snapshot);
    api.sendCommand.mockResolvedValue(refused(game, 'party.fallen'));
    await user.click(screen.getByRole('button', { name: 'End the game' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'End the game' }));
    // The line beside the actions says it.
    await waitFor(() =>
      expect(useMapFeedback.getState().message?.text).toBe('No one who fell with the party is standing.'),
    );
    expect(notice('Fallen')).toBeInTheDocument();
  });
});
