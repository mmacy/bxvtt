import type { MemberView } from '@bxvtt/shared/bxapi';
import type { CommandResult } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCombatStage, usePreferences, useRefereePerson, useTableUi } from '@/app';
import { fixtureSnapshot, type FixtureRole, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { CharacterSheet } from './CharacterSheet';
import { PartyPanel } from './PartyPanel';

const BRENNA = 'character-0001';
const WREN = 'character-0002';
const OSRIC = 'character-0003';
const TAMSIN = 'character-0004';
const HILD = 'character-0005';
const MIREL = 'character-0006';
const ALDOUS = 'character-0007';

type Game = NonNullable<Snapshot['game']>;

function gameOf(snapshot: Snapshot): Game {
  if (snapshot.game === null) throw new Error('The fixture has no game.');
  return snapshot.game;
}

/** Sends the panel and the sheet a drawer or a stored preference from another test never reaches. */
beforeEach(() => localStorage.clear());
afterEach(() => useTableUi.getState().reset());

interface Changes {
  mode?: string;
  hild?: Partial<MemberView>;
  terms?: Partial<NonNullable<MemberView['retainer']>>;
  /** Members who are dead. */
  dead?: string[];
}

/**
 * Sam plays Brenna and Wren, and Ruth, the referee, plays Osric and Tamsin. Brenna employs Hild, a normal human. The
 * referee controls Mirel, a thief whom the players see as a fighter. Brother Aldous takes orders from Wren.
 */
function party(role: FixtureRole, { mode = 'exploring', hild, terms, dead = [] }: Changes = {}): Snapshot {
  const snapshot = fixtureSnapshot('exploring', role);
  const game = gameOf(snapshot);
  const [brenna] = game.view.party;
  if (brenna === undefined) throw new Error('The fixture has no party.');
  game.mode = mode;
  // The commands about people, as bxvtt's server classifies them.
  game.commands.push(
    ...(['choose_class', 'promote_retainer', 'take_control', 'dismiss_retainer'] as const).map(
      (command_type): Game['commands'][number] => ({
        command_type,
        kind: 'play',
        class: 'member',
        member_field: 'member_id',
      }),
    ),
    ...(['grant_control', 'revoke_control'] as const).map((command_type): Game['commands'][number] => ({
      command_type,
      kind: 'referee',
      class: 'referee',
      member_field: null,
    })),
  );
  game.view.party.push(
    {
      ...brenna,
      id: HILD,
      name: 'Hild',
      kind: 'retainer',
      controller_id: BRENNA,
      ordered_by: BRENNA,
      class_id: 'normal_human',
      class_name: 'Normal Human',
      title: null,
      level: 0,
      xp: 25,
      xp_next_level: null,
      current_hp: 2,
      max_hp: 4,
      armour_class: 9,
      conditions: [],
      retainer: {
        employer_id: BRENNA,
        wage_cp_per_day: 50,
        treasure_share_pct: 0,
        xp_share_pct: 50,
        owed_cp: 0,
        deserting: false,
        unsettled: false,
        adventure_share_cp: 0,
        ...terms,
      },
      ...hild,
    },
    {
      ...brenna,
      id: ALDOUS,
      name: 'Brother Aldous',
      kind: 'companion',
      controller_id: WREN,
      ordered_by: WREN,
      conditions: [],
    },
  );
  game.view.party = game.view.party.map((member) =>
    dead.includes(member.id) ? { ...member, current_hp: 0, conditions: ['dead'] } : member,
  );
  game.view.companions = [
    {
      id: MIREL,
      name: 'Mirel',
      class_id: 'fighter',
      class_name: 'Fighter',
      wielded: [
        {
          instance_type: 'item',
          quantity: 1,
          template: { id: 'sword', name: 'Sword', item_type: 'weapon' },
        },
      ],
      conditions: ['charmed'],
      dead: false,
    },
  ];
  game.view.marching_order = [BRENNA, HILD, WREN, MIREL, OSRIC, TAMSIN, ALDOUS];
  const [first] = game.referee?.party.members ?? [];
  if (first !== undefined)
    game.referee?.party.members.push({
      ...first,
      id: MIREL,
      name: 'Mirel',
      class_id: 'thief',
      level: 3,
      current_hp: 9,
      max_hp: 12,
    });
  return snapshot;
}

/** The party after bxapi accepts a command that changes the game. */
function accepted(snapshot: Snapshot, change: (game: Game) => void = () => undefined): CommandResult {
  const game = structuredClone(gameOf(snapshot));
  game.revision += 1;
  change(game);
  return { accepted: true, rejections: [], events: [], messages: [], game } as unknown as CommandResult;
}

function refused(snapshot: Snapshot, code: string): CommandResult {
  return {
    accepted: false,
    rejections: [{ code, params: { character: HILD } }],
    events: [],
    messages: [],
    game: gameOf(snapshot),
  } as unknown as CommandResult;
}

function SheetFromUi() {
  const memberId = useTableUi((s) => s.sheetMemberId);
  const tab = useTableUi((s) => s.sheetTab);
  const close = useTableUi((s) => s.closeCharacterSheet);
  return <CharacterSheet memberId={memberId} tab={tab ?? undefined} onClose={close} />;
}

function open(snapshot: Snapshot, sheet: string | null = null, api: FakeApi = createFakeApi()) {
  const rendered = renderWithTable(
    <>
      <PartyPanel />
      <SheetFromUi />
    </>,
    { snapshot, api },
  );
  if (sheet !== null) act(() => useTableUi.getState().openCharacterSheet(sheet));
  return rendered;
}

const order = () => screen.getByRole('list', { name: 'Marching order' });
const row = (name: string) => {
  const item = within(order()).getByRole('button', { name }).closest('li');
  if (item === null) throw new Error(`${name} has no row.`);
  return item;
};
const sent = (api: FakeApi) => api.sendCommand.mock.calls.map((call) => call[1]);

describe('the party panel', () => {
  it('lists the whole party in marching order, and says whose each person is', () => {
    open(party('player'));
    const names = within(order())
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(names).toEqual(['Brenna', 'Hild', 'Wren', 'Mirel', 'Osric', 'Tamsin', 'Brother Aldous']);
    expect(within(row('Hild')).getByText("Brenna's retainer")).toBeInTheDocument();
    expect(within(row('Mirel')).getByText('Companion, fighter')).toBeInTheDocument();
    expect(within(row('Brother Aldous')).getByText(/^Companion, \w+, level 1$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mirel' })).toHaveAccessibleDescription(
      'referee, fighter, companion, charmed. Opens the character sheet.',
    );
  });

  it('shows the hit points of a companion the referee controls only to a referee with the lens on', () => {
    const { unmount } = open(party('player'));
    expect(within(row('Mirel')).queryByLabelText(/hit points/)).not.toBeInTheDocument();
    unmount();
    open(party('referee'));
    expect(within(row('Mirel')).getByLabelText("Mirel's hit points")).toBeInTheDocument();
  });
  it('hides those hit points as soon as the lens goes off, also while a round plays back', () => {
    open(party('referee'));
    act(() => useCombatStage.getState().setPlaying(true));
    expect(within(row('Mirel')).getByLabelText("Mirel's hit points")).toBeInTheDocument();
    act(() => usePreferences.getState().set('refereeLens', false));
    expect(within(row('Mirel')).queryByLabelText(/hit points/)).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
  });

  it('states those hit points in the description that a referee with the lens on hears', () => {
    open(party('referee'));
    expect(screen.getByRole('button', { name: 'Mirel' })).toHaveAccessibleDescription(
      'referee, fighter, companion, 9 of 12 hit points, charmed. Opens the character sheet.',
    );
  });

  it('says whose each follower is before their class, and gives the whole of it in the tooltip', async () => {
    const { user } = open(
      party('player', { hild: { class_id: 'magic_user', class_name: 'Magic-User', level: 2 } }),
    );
    expect(within(row('Hild')).getByText("Brenna's magic-user, level 2")).toBeInTheDocument();
    await user.hover(screen.getByRole('button', { name: 'Hild' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent("Brenna's retainer, level 2 magic-user");
  });

  it('has one pill for everyone who has gone without the same things for the same time', async () => {
    const snapshot = party('player');
    gameOf(snapshot).view.deprivation = {
      [BRENNA]: { food_days: 1, water_days: 0 },
      [WREN]: { food_days: 2, water_days: 1 },
      [OSRIC]: { food_days: 1, water_days: 0 },
      [HILD]: { food_days: 1, water_days: 0 },
      [ALDOUS]: { food_days: 2, water_days: 2 },
      [TAMSIN]: { food_days: 0, water_days: 0 },
    } as Game['view']['deprivation'];
    const { user } = open(snapshot);
    const pills = screen.getByRole('region', { name: 'Party conditions' });
    expect(within(pills).getByText('Wren: 2 days without food, 1 day without water')).toBeInTheDocument();
    expect(within(pills).getByText('Brother Aldous: 2 days without food or water')).toBeInTheDocument();
    expect(within(pills).queryByText(/Tamsin/)).not.toBeInTheDocument();
    const count = within(pills).getByRole('button', { name: '3 people: 1 day without food' });
    expect(count).toHaveAccessibleDescription('Brenna, Hild, and Osric');
    await user.click(count);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Brenna, Hild, and Osric');
  });

  it('marks a retainer who deserts', () => {
    open(party('player', { terms: { deserting: true } }));
    expect(within(row('Hild')).getByText('Deserting')).toBeInTheDocument();
    expect(within(row('Hild')).queryByText('Yours')).not.toBeInTheDocument();
  });

  it('keeps a companion as they were before a round that plays back, until the board shows more', () => {
    const { store } = open(party('player'));
    act(() => useCombatStage.getState().setPlaying(true));
    const live = gameOf(party('player'));
    live.revision += 1;
    live.view.companions = live.view.companions.map((companion) => ({ ...companion, dead: true }));
    act(() => store.setState({ game: live }));
    expect(within(row('Mirel')).queryByText('Dead')).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(within(row('Mirel')).getByText('Dead')).toBeInTheDocument();
  });

  it('sends the whole party in a new order, companions included, when a key moves someone to the end', async () => {
    const snapshot = party('player');
    gameOf(snapshot).caller_user_id = snapshot.user.id;
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = open(snapshot, null, api);
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    act(() => screen.getByRole('button', { name: /^Hild, place 2 of 7/ }).focus());
    await user.keyboard('{End}');
    await waitFor(() =>
      expect(sent(api)).toEqual([
        { command_type: 'reorder_party', order: [BRENNA, WREN, MIREL, OSRIC, TAMSIN, ALDOUS, HILD] },
      ]),
    );
  });

  it('drops an accepted order once the game has it, so an order someone else restores shows', async () => {
    const snapshot = party('player');
    gameOf(snapshot).caller_user_id = snapshot.user.id;
    const first = gameOf(snapshot).view.marching_order ?? [];
    const moved = [WREN, ...first.filter((id) => id !== WREN)];
    const reordered = (ids: string[]) => accepted(snapshot, (game) => (game.view.marching_order = ids)).game;
    const api = createFakeApi();
    // The table's update comes before the answer to the command, as it can over a socket.
    let answer: (result: CommandResult) => void = () => undefined;
    api.sendCommand.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { user, store } = open(snapshot, null, api);
    const names = () =>
      within(order())
        .getAllByRole('listitem')
        .map((item) => item.querySelector('[data-member-id]')?.getAttribute('data-member-id'));
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    act(() => screen.getByRole('button', { name: /^Wren, place/ }).focus());
    await user.keyboard('{Home}');
    await waitFor(() => expect(names()).toEqual(moved));
    act(() => store.setState({ game: reordered(moved) }));
    act(() => store.setState({ game: reordered(first) }));
    expect(names()).toEqual(first);
    await act(async () => answer(accepted(snapshot)));
    expect(names()).toEqual(first);
  });

  it('keeps focus on an arrow as it moves someone, and goes to the other arrow at the end', async () => {
    const snapshot = party('player');
    gameOf(snapshot).caller_user_id = snapshot.user.id;
    const api = createFakeApi();
    let answer: (result: CommandResult) => void = () => undefined;
    api.sendCommand.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { user } = open(snapshot, null, api);
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    const arrow = (way: string) => screen.getByRole('button', { name: `Move Wren ${way}` });
    const accept = (ids: string[]) =>
      act(async () => answer(accepted(snapshot, (game) => (game.view.marching_order = ids))));
    act(() => arrow('forward').focus());
    await user.keyboard('{Enter}');
    expect(arrow('forward')).toHaveFocus();
    // A press while the move is on its way does nothing.
    await user.keyboard('{Enter}');
    expect(sent(api)).toHaveLength(1);
    await accept([BRENNA, WREN, HILD, MIREL, OSRIC, TAMSIN, ALDOUS]);
    expect(arrow('forward')).toHaveFocus();
    await user.keyboard('{Enter}');
    await accept([WREN, BRENNA, HILD, MIREL, OSRIC, TAMSIN, ALDOUS]);
    expect(sent(api)).toHaveLength(2);
    expect(arrow('back')).toHaveFocus();
  });

  it('gives each person a list of places when the party has more than 8 people', async () => {
    const snapshot = party('player');
    const game = gameOf(snapshot);
    const hild = game.view.party.find((member) => member.id === HILD);
    if (hild === undefined) throw new Error('Hild is missing.');
    for (const n of [8, 9]) game.view.party.push({ ...hild, id: `character-000${n}`, name: `Hand ${n}` });
    game.view.marching_order = [...(game.view.marching_order ?? []), 'character-0008', 'character-0009'];
    game.caller_user_id = snapshot.user.id;
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = open(snapshot, null, api);
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    await user.click(screen.getByRole('combobox', { name: "Hand 9's place in the marching order" }));
    await user.click(await screen.findByRole('option', { name: '1' }));
    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0]).toMatchObject({
      order: ['character-0009', BRENNA, HILD, WREN, MIREL, OSRIC, TAMSIN, ALDOUS, 'character-0008'],
    });
  });
});

describe("a retainer's sheet", () => {
  it('states the terms, the share of experience, and a class without a level', () => {
    open(party('player', { terms: { owed_cp: 600 } }), HILD);
    const sheet = screen.getByRole('dialog', { name: 'Hild' });
    const terms = within(sheet).getByLabelText('Terms');
    expect(terms).toHaveTextContent('Wage5 sp a dayTreasureNo shareOwed6 gp');
    expect(within(sheet).getByText("Brenna's retainer")).toBeInTheDocument();
    expect(within(sheet).getByText('Earns half')).toBeInTheDocument();
    expect(within(sheet).queryByText(/Level 0/)).not.toBeInTheDocument();
    expect(within(sheet).queryByText(/highest level/)).not.toBeInTheDocument();
  });

  it('offers Dismiss in town with the reason that bxapi gives, and nothing outside town', () => {
    const inTown = party('player', { mode: 'town' });
    gameOf(inTown).view.town_dismiss_rejections = {
      [HILD]: [{ code: 'party.remove.last_standing', params: { character: HILD } }],
    };
    const { unmount } = open(inTown, HILD);
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    expect(dismiss).toHaveAttribute('aria-disabled', 'true');
    expect(dismiss).toHaveAccessibleDescription('Hild is the last party member standing.');
    unmount();
    open(party('player'), HILD);
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });

  it('closes when the party dismisses the retainer, and moves focus to the marching order', async () => {
    const snapshot = party('player', { mode: 'town' });
    gameOf(snapshot).view.town_dismiss_rejections = { [HILD]: [] };
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(
      accepted(snapshot, (game) => {
        game.view.party = game.view.party.filter((member) => member.id !== HILD);
        game.view.marching_order = game.view.marching_order?.filter((id) => id !== HILD) ?? [];
      }),
    );
    const { user } = open(snapshot, HILD, api);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Dismiss Hild?' });
    await user.click(within(dialog).getByRole('button', { name: 'Dismiss' }));
    expect(sent(api)).toEqual([{ command_type: 'dismiss_retainer', member_id: HILD }]);
    await waitFor(() => expect(useTableUi.getState().sheetMemberId).toBeNull());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Marching order' })).toHaveFocus());
  });

  it('closes when someone else sends the person away', async () => {
    const snapshot = party('player', { mode: 'town' });
    const { store } = open(snapshot, HILD);
    expect(screen.getByRole('dialog', { name: 'Hild' })).toBeInTheDocument();
    const left = accepted(snapshot, (game) => {
      game.view.party = game.view.party.filter((member) => member.id !== HILD);
    }).game;
    act(() => store.setState({ game: left }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(useTableUi.getState().sheetMemberId).toBeNull();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Marching order' })).toHaveFocus());
  });

  it('lets the person who gave the orders remove the dead', () => {
    open(party('player', { dead: [HILD] }), HILD);
    expect(screen.getByRole('button', { name: 'Remove from party' })).toBeEnabled();
  });
});

describe('Retire and Remove from party', () => {
  /** Brenna's retainers: Hild, and Wat, who is dead. */
  function employer(dead: string[] = []): Snapshot {
    const snapshot = party('player', { mode: 'town', dead });
    gameOf(snapshot).view.town_healing_rejections = {};
    const { party: members } = gameOf(snapshot).view;
    const hild = members.find((member) => member.id === HILD);
    if (hild === undefined) throw new Error('Hild is missing.');
    members.unshift({ ...hild, id: 'character-0008', name: 'Wat', conditions: ['dead'] });
    return snapshot;
  }

  it('names every retainer who leaves with their employer, and gives none of them the belongings', async () => {
    const { user } = open(employer([BRENNA]), BRENNA);
    await user.click(screen.getByRole('button', { name: 'Remove from party' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Brenna from the party?' });
    expect(dialog).toHaveAccessibleDescription('Brenna leaves the party for good. Wat and Hild leave too.');
    const taker = within(dialog).getByRole('combobox', { name: "Give Brenna's belongings to" });
    expect(taker).toHaveTextContent('Wren');
    await user.click(taker);
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Wren',
      'Osric',
      'Tamsin',
      'Brother Aldous',
      'No one',
    ]);
  });

  it("says that a character who isn't on the roster can't join again", async () => {
    const snapshot = party('player', { mode: 'town' });
    snapshot.table.roster = snapshot.table.roster.map((entry, index) => ({
      ...entry,
      member_id: index === 0 ? null : (gameOf(snapshot).view.party[index]?.id ?? null),
    }));
    const { user } = open(snapshot, BRENNA);
    await user.click(screen.getByRole('button', { name: 'Retire' }));
    expect(await screen.findByRole('alertdialog', { name: 'Retire Brenna?' })).toHaveAccessibleDescription(
      "Brenna leaves the party. Brenna can't join again later. Hild leaves too.",
    );
  });
});

describe('a companion the referee controls', () => {
  it('shows a player what the party can see, and nothing the referee state has', () => {
    open(party('player'), MIREL);
    const sheet = screen.getByRole('dialog', { name: 'Mirel' });
    expect(within(sheet).getByText('The referee controls Mirel.')).toBeInTheDocument();
    expect(within(sheet).getByText('Sword')).toBeInTheDocument();
    expect(within(sheet).getAllByText('None')).toHaveLength(2);
    expect(within(sheet).getByText('Charmed')).toBeInTheDocument();
    expect(within(sheet).queryByRole('tab')).not.toBeInTheDocument();
    expect(within(sheet).queryByText('Hit points')).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Hand over' })).not.toBeInTheDocument();
  });

  it('shows a referee the true class, what the players see, and the way to the referee panel', async () => {
    const { user } = open(party('referee'), MIREL);
    const sheet = screen.getByRole('dialog', { name: 'Mirel' });
    expect(within(sheet).getByText('Thief')).toBeInTheDocument();
    expect(within(sheet).getByText(/The players see Mirel as a fighter\./)).toBeInTheDocument();
    expect(within(sheet).getByText('Hit points')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Referee panel for Mirel' }));
    expect(useRefereePerson.getState().request?.memberId).toBe(MIREL);
    expect(useTableUi.getState().sheetMemberId).toBeNull();
  });
});

describe('Hand over', () => {
  it("sends a player's companion to another character, and moves focus to the sheet's name", async () => {
    const snapshot = party('player');
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(
      accepted(snapshot, (game) => {
        game.view.party = game.view.party.map((member) =>
          member.id === ALDOUS ? { ...member, controller_id: OSRIC, ordered_by: OSRIC } : member,
        );
      }),
    );
    const { user } = open(snapshot, ALDOUS, api);
    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    const items = await screen.findAllByRole('menuitemradio');
    expect(items.map((item) => item.getAttribute('aria-label'))).toEqual([
      'Brenna, You',
      'Wren, You',
      'Osric, Ruth',
      'Tamsin, Ruth',
    ]);
    expect(screen.getByRole('menuitemradio', { name: 'Wren, You' })).toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: 'Osric, Ruth' }));
    expect(sent(api)).toEqual([{ command_type: 'take_control', member_id: ALDOUS, character_id: OSRIC }]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Hand over' })).not.toBeInTheDocument());
    const sheet = screen.getByRole('dialog', { name: 'Brother Aldous' });
    await waitFor(() => expect(within(sheet).getByText('Brother Aldous', { selector: 'p' })).toHaveFocus());
  });

  it('says which characters are dead', async () => {
    const { user } = open(party('player', { dead: [OSRIC] }), ALDOUS);
    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(await screen.findByRole('menuitemradio', { name: 'Osric, dead, Ruth' })).toBeEnabled();
  });

  it('asks a referee before a disguise is lost, and takes orders back at once', async () => {
    const snapshot = party('referee');
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user, unmount } = open(snapshot, MIREL, api);
    await user.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(await screen.findByRole('menuitemradio', { name: 'The referee' })).toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: /^Wren/ }));
    const dialog = await screen.findByRole('alertdialog', { name: "Show Mirel's true class?" });
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Show class' }));
    expect(sent(api)).toEqual([{ command_type: 'grant_control', member_id: MIREL, character_id: WREN }]);
    unmount();

    const again = createFakeApi();
    again.sendCommand.mockResolvedValue(accepted(snapshot));
    const second = open(party('referee'), ALDOUS, again);
    await second.user.click(screen.getByRole('button', { name: 'Hand over' }));
    await second.user.click(await screen.findByRole('menuitemradio', { name: 'The referee' }));
    expect(sent(again)).toEqual([{ command_type: 'revoke_control', member_id: ALDOUS }]);
  });
});

describe('Choose a class', () => {
  it('waits while a round plays back, in the panel and on the sheet', () => {
    open(canTakeClass('player'), HILD);
    const choices = () => screen.queryAllByRole('button', { name: 'Choose a class for Hild', hidden: true });
    expect(choices().length).toBeGreaterThan(0);
    act(() => useCombatStage.getState().setPlaying(true));
    expect(choices()).toHaveLength(0);
    expect(screen.queryByText(/can take a class/)).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(choices().length).toBeGreaterThan(0);
  });

  function canTakeClass(role: FixtureRole): Snapshot {
    const snapshot = party(role);
    gameOf(snapshot).view.class_choice_rejections = {
      [HILD]: {
        fighter: [],
        magic_user: [],
        elf: [{ code: 'creation.class.race_mismatch', params: { character: HILD } }],
      },
    };
    return snapshot;
  }
  const magicUser = {
    id: 'magic_user',
    hit_die: 4,
    abilities: [{ tag: 'arcane_magic', params: { spell_list: 'magic_user' } }],
    armour: { kind: 'none', shields_allowed: false },
    weapons: { kind: 'allowed', weapon_ids: ['dagger'], manual_notes: [] },
    progression: [{ level: 1, spell_slots: [1] }],
  };
  const fighter = {
    id: 'fighter',
    hit_die: 8,
    abilities: [],
    armour: { kind: 'any', shields_allowed: true },
    weapons: { kind: 'any', weapon_ids: [], manual_notes: [] },
    progression: [{ level: 1, spell_slots: [] }],
  };
  function apiWithCatalogs(): FakeApi {
    const api = createFakeApi();
    const items: Record<string, unknown[]> = {
      classes: [fighter, magicUser],
      spells: [
        { id: 'sleep', name: 'Sleep', spell_list: 'magic_user', level: 1 },
        { id: 'web', name: 'Web', spell_list: 'magic_user', level: 2 },
        { id: 'light', name: 'Light', spell_list: 'cleric', level: 1 },
      ],
    };
    const page = (kind: string) => {
      const found = items[kind] ?? [];
      return { catalog: kind, total: found.length, items: found };
    };
    api.fullCatalog.mockImplementation((kind) => Promise.resolve(page(kind) as never));
    api.rules.mockImplementation((path) => Promise.resolve(page(path) as never));
    return api;
  }

  it('offers only the classes bxapi accepts, and needs a first spell from a magic-user', async () => {
    const snapshot = canTakeClass('player');
    const api = apiWithCatalogs();
    const { user } = open(snapshot, null, api);
    await user.click(screen.getByRole('button', { name: 'Choose a class for Hild' }));
    const dialog = await screen.findByRole('dialog', { name: 'Choose a class for Hild' });
    const classes = within(dialog).getAllByRole('radio');
    expect(classes).toHaveLength(2);
    expect(classes[0]).toHaveFocus();
    expect(
      await within(dialog).findByText('Hit die d8. Any armour, shields allowed. Any weapon.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Choose class' })).toHaveAccessibleDescription(
      "You haven't chosen a class.",
    );
    await user.click(within(dialog).getByRole('radio', { name: /^Magic-User/i }));
    expect(within(dialog).getByRole('button', { name: 'Choose magic-user' })).toHaveAccessibleDescription(
      "You haven't chosen a first spell.",
    );
    await user.click(within(dialog).getByRole('combobox', { name: 'First spell' }));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Sleep']);
    await user.click(screen.getByRole('option', { name: 'Sleep' }));

    api.sendCommand.mockResolvedValueOnce(refused(snapshot, 'creation.class.no_experience'));
    await user.click(within(dialog).getByRole('button', { name: 'Choose magic-user' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't choose the class");

    api.sendCommand.mockResolvedValueOnce(
      accepted(snapshot, (game) => {
        game.view.class_choice_rejections = {};
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Choose magic-user' }));
    expect(sent(api).at(-1)).toEqual({
      command_type: 'choose_class',
      character_id: HILD,
      class_id: 'magic_user',
      spell_ids: ['sleep'],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // The marker that opened the dialog is gone, so focus goes to the name in the row.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hild' })).toHaveFocus());
  });

  it('closes when someone else makes the choice', async () => {
    const snapshot = canTakeClass('player');
    const { user, store } = open(snapshot, HILD, apiWithCatalogs());
    await user.click(screen.getByRole('button', { name: 'Choose a class' }));
    expect(await screen.findByRole('dialog', { name: 'Choose a class for Hild' })).toBeInTheDocument();
    act(() => store.setState({ game: accepted(party('player')).game }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Choose a class for Hild' })).not.toBeInTheDocument(),
    );
  });

  it("doesn't offer the choice to a player who doesn't give the orders", () => {
    const snapshot = canTakeClass('player');
    gameOf(snapshot).seats = gameOf(snapshot).seats.map((seat) =>
      seat.member_id === BRENNA ? { ...seat, user_id: null } : seat,
    );
    open(snapshot);
    expect(within(row('Hild')).queryByText('Choose a class')).not.toBeInTheDocument();
    act(() => useTableUi.getState().openCharacterSheet(HILD));
    expect(screen.queryByText(/can take a class/)).not.toBeInTheDocument();
  });
});

describe('the sheet while it closes', () => {
  /** Has the drawer slide away, as the style sheet does in a browser. */
  const animate = () => {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const styles = real(element, pseudo);
      return new Proxy(styles, {
        get: (target, name) => {
          if (name === 'animationName') return `drawer-${element.getAttribute('data-state')}`;
          const value: unknown = Reflect.get(target, name);
          return typeof value === 'function' ? (value.bind(target) as unknown) : value;
        },
      });
    });
  };
  afterEach(() => vi.restoreAllMocks());

  const closing = () => {
    const drawer = document.querySelector('[role="dialog"][data-state="closed"]');
    if (!(drawer instanceof HTMLElement)) throw new Error('No sheet is closing.');
    return drawer;
  };

  it('shows the same tab of the same character', () => {
    animate();
    open(party('player'));
    act(() => useTableUi.getState().openCharacterSheet(BRENNA, 'inventory'));
    act(() => useTableUi.getState().closeCharacterSheet());
    expect(closing()).not.toHaveTextContent('Character not in party');
    expect(closing()).toHaveTextContent('Brenna');
    expect(
      within(closing()).getByRole('tab', { name: 'Inventory', hidden: true }).getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('shows a character who has left', () => {
    animate();
    const snapshot = party('player');
    const { store } = open(snapshot, HILD);
    const game = gameOf(snapshot);
    const left = game.view.party.filter((member) => member.id !== HILD);
    act(() =>
      store.getState().receiveGame({
        ...game,
        revision: game.revision + 1,
        view: { ...game.view, party: left },
      }),
    );
    expect(closing()).toHaveTextContent('Hild');
    expect(closing()).not.toHaveTextContent('Character not in party');
  });
});

describe('Playing as a retainer', () => {
  function employerDead(role: FixtureRole, terms: Changes['terms'] = {}): Snapshot {
    const snapshot = party(role, { dead: [BRENNA], terms });
    gameOf(snapshot).view.promote_rejections = { [HILD]: [] };
    return snapshot;
  }

  it("offers the retainer on the dead character's sheet, and sends the command", async () => {
    const snapshot = employerDead('player', { owed_cp: 600 });
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(
      accepted(snapshot, (game) => {
        game.view.promote_rejections = {};
        game.view.party = game.view.party.map((member) =>
          member.id === HILD ? { ...member, kind: 'player_character', retainer: null } : member,
        );
      }),
    );
    const { user } = open(snapshot, BRENNA, api);
    const sheet = screen.getByRole('dialog', { name: 'Brenna' });
    expect(within(sheet).getByRole('heading', { name: 'Play as a retainer' })).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Play as Hild' }));
    const dialog = await screen.findByRole('dialog', { name: 'Play as Hild?' });
    expect(within(dialog).getByText('Their wages stop.')).toBeInTheDocument();
    expect(within(dialog).getByText('The party no longer owes them 6 gp.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Play as Hild' }));
    expect(sent(api)).toEqual([{ command_type: 'promote_retainer', member_id: HILD }]);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Play as Hild?' })).not.toBeInTheDocument(),
    );
    // The player goes on as Hild, so Hild's sheet takes the place of Brenna's.
    const next = await screen.findByRole('dialog', { name: 'Hild' });
    await waitFor(() => expect(within(next).getByText('Hild', { selector: 'p' })).toHaveFocus());
  });

  it("tells a referee whose character the retainer becomes, and leaves out pay that doesn't change", async () => {
    const { user } = open(employerDead('referee', { wage_cp_per_day: 0 }), HILD);
    const sheet = screen.getByRole('dialog', { name: 'Hild' });
    expect(within(sheet).getByText('Brenna is dead')).toBeInTheDocument();
    expect(within(sheet).getByText("Hild can become Sam's character.")).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Promote Hild' }));
    const dialog = await screen.findByRole('dialog', { name: 'Promote Hild?' });
    const lines = within(dialog)
      .getAllByRole('listitem')
      .map((line) => line.textContent);
    expect(lines).toEqual(['Hild becomes a player character.']);
  });

  it('waits while a round plays back, in the panel and on the sheet', () => {
    open(employerDead('player'), HILD);
    const buttons = () => screen.queryAllByRole('button', { name: 'Play as Hild', hidden: true });
    expect(buttons()).toHaveLength(2);
    act(() => useCombatStage.getState().setPlaying(true));
    expect(buttons()).toHaveLength(0);
    expect(screen.queryByText('Brenna is dead')).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(buttons()).toHaveLength(2);
  });

  it('offers nobody a dead retainer, though bxapi accepts the promotion', () => {
    const snapshot = party('player', { dead: [BRENNA, HILD] });
    gameOf(snapshot).view.promote_rejections = { [HILD]: [] };
    open(snapshot, BRENNA);
    expect(screen.queryByRole('heading', { name: 'Play as a retainer' })).not.toBeInTheDocument();
    act(() => useTableUi.getState().openCharacterSheet(HILD));
    expect(screen.queryByText('Brenna is dead')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play as Hild', hidden: true })).not.toBeInTheDocument();
  });

  it('closes when the retainer leaves the party, and moves focus to the heading of the marching order', async () => {
    const snapshot = employerDead('player');
    const { user, store } = open(snapshot);
    await user.click(within(row('Hild')).getByRole('button', { name: 'Play as Hild' }));
    await screen.findByRole('dialog', { name: 'Play as Hild?' });
    const left = accepted(snapshot, (game) => {
      game.view.party = game.view.party.filter((member) => member.id !== HILD);
      game.view.marching_order = game.view.marching_order?.filter((id) => id !== HILD) ?? [];
      game.view.promote_rejections = {};
    }).game;
    act(() => store.setState({ game: left }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Marching order' })).toHaveFocus());
  });

  it('offers the retainer at the top of the panel to a player with no living character', async () => {
    const snapshot = employerDead('player');
    const game = gameOf(snapshot);
    const mine = new Set(
      game.seats.filter((seat) => seat.user_id === snapshot.user.id).map((seat) => seat.member_id),
    );
    for (const member of game.view.party) if (mine.has(member.id)) member.conditions = ['dead'];
    const { user } = open(snapshot);
    expect(screen.queryByText(/You have no living character/)).not.toBeInTheDocument();
    const [top, inRow] = screen.getAllByRole('button', { name: 'Play as Hild' });
    expect(order()).not.toContainElement(top ?? null);
    expect(order()).toContainElement(inRow ?? null);
    if (top !== undefined) await user.click(top);
    expect(await screen.findByRole('dialog', { name: 'Play as Hild?' })).toBeInTheDocument();
  });

  it('offers nobody in a game with no referee while no player character stands, because the notice does', () => {
    const snapshot = employerDead('player');
    snapshot.table = {
      ...snapshot.table,
      kind: 'no_referee',
      members: snapshot.table.members.map((member) => ({ ...member, role: 'player' as const })),
    };
    const { store } = open(snapshot, HILD);
    const offers = () => screen.queryAllByRole('button', { name: 'Play as Hild', hidden: true });
    // A friend's character stands, so nothing else on screen offers Hild.
    expect(offers()).not.toHaveLength(0);
    const game = gameOf(snapshot);
    act(() => store.setState({ game: { ...game, last_standing: [HILD] } as typeof game }));
    expect(offers()).toHaveLength(0);
  });

  it('shows nothing while bxapi refuses the promotion', () => {
    const snapshot = employerDead('player');
    gameOf(snapshot).view.promote_rejections = {
      [HILD]: [{ code: 'party.promote.deserting', params: { character: HILD } }],
    };
    open(snapshot);
    expect(within(row('Hild')).queryByText('Play as Hild')).not.toBeInTheDocument();
    act(() => useTableUi.getState().openCharacterSheet(HILD));
    expect(screen.queryByText('Brenna is dead')).not.toBeInTheDocument();
  });
});
