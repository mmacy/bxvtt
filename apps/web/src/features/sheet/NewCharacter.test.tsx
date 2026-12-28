/** The two steps that add a character in the town of a game with no referee, and the goodbye that leaves one there. */
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { Rejection, RecruitView } from '@bxvtt/shared/bxapi';
import type { AdjustmentLimits, CommandResult, FeedEntry, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useCompany, useTableUi } from '@/app';
import { fixtureSnapshot, restored } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import limits from '../wizard/__fixtures__/adjustment-limits.json';
import { gameEntry, offerExpeditionCommands } from '../town/testKit';
import { NewCharacter, NewCharacterOverlay } from './NewCharacter';
import { PersonActions } from './PersonActions';

const SCORES = limits.fighter_5.scores;
const REQUIREMENTS: Rejection = {
  code: 'creation.class.requirements_not_met',
  params: { class: 'dwarf', ability: 'con', minimum: 9, score: 7 },
} as unknown as Rejection;
const FULL = { code: 'town.recruit.party_full', params: { limit: 8 } } as unknown as Rejection;
const NO_ROOM = 'This adventure allows at most 8 living player characters.';

/** A fighter who can trade scores, a magic-user who chooses a spell, and a dwarf whom the scores don't allow. */
function recruit(str = SCORES.str): RecruitView {
  const trade = limits.fighter_5.limits as AdjustmentLimits;
  const none = { ...trade, can_trade: false };
  const entry = (class_id: string, more: object = {}) => ({
    class_id,
    class_name: class_id,
    rejections: [],
    adjustment: none,
    starting_spell_count: 0,
    starting_spell_ids: [],
    extra_language_ids: ['elvish'],
    ...more,
  });
  return {
    ability_rolls: { scores: { ...SCORES, str }, rolls: {}, dropped: {}, sub_par: false },
    classes: [
      entry('fighter', { adjustment: trade }),
      entry('magic_user', { starting_spell_count: 1, starting_spell_ids: ['sleep', 'mill_dust'] }),
      entry('dwarf', { rejections: [REQUIREMENTS] }),
    ],
    extra_languages_by_int: { [String(SCORES.int)]: 1 },
    language_names: { elvish: 'Elvish' },
  } as unknown as RecruitView;
}

const ME = fixtureSnapshot('town', 'player').user.id;

/** The story's entry for a roll. */
const rolled = (seq: number, { ability_rolls }: RecruitView, user_id: string): FeedEntry =>
  ({
    ...gameEntry(seq, 'roll_recruit', [
      { event_type: 'recruit_rolled', code: 'town.recruit.rolled', visibility: 'player', ability_rolls },
    ] as never),
    user_id,
  }) as FeedEntry;

/** Gives the party as many members as the game allows. */
function fill(game: GameState): void {
  game.view.marching_order = game.view.party.map((member) => member.id);
  game.max_party_size = game.view.party.length;
}

/** The town of a game with no referee. */
function town(view: Partial<GameState['view']> = {}) {
  const snapshot = fixtureSnapshot('town', 'player');
  const { game } = snapshot;
  if (game === null) throw new Error('The fixture has no game.');
  snapshot.table = { ...snapshot.table, kind: 'no_referee', created_by: snapshot.user.id };
  const listed = ['roll_recruit', 'enrol_recruit', 'leave_behind'].map((command_type) => ({
    ...game.commands[0],
    command_type,
    kind: 'play',
    class: command_type === 'leave_behind' ? 'member' : 'party',
    member_field: command_type === 'leave_behind' ? 'character_id' : null,
  }));
  game.commands = [...game.commands, ...listed] as GameState['commands'];
  game.view = {
    ...game.view,
    town_recruit: null,
    town_enrol_recruit_rejections: { fighter: [], magic_user: [], dwarf: [REQUIREMENTS] },
    ...view,
  };
  return { snapshot, game };
}

const accepted = (game: GameState, events: unknown[] = []) =>
  ({
    accepted: true,
    rejections: [],
    events,
    messages: [],
    game,
    revision: game.revision,
  }) as unknown as CommandResult;

const withRecruit = (game: GameState, next: RecruitView | null): GameState => ({
  ...game,
  revision: game.revision + 1,
  view: { ...game.view, town_recruit: next },
});

/** The button in the party column, and the dialog that the shell renders beside it. */
function Town({ column = 'dock' }: { column?: string }) {
  return (
    <>
      <main tabIndex={-1} />
      <NewCharacter key={column} />
      <NewCharacterOverlay />
    </>
  );
}

beforeEach(() => useTableUi.getState().reset());

describe('Add a character', () => {
  it('keeps what the person entered when the party column becomes a drawer, and gives focus back', async () => {
    const { snapshot } = town({ town_recruit: recruit() });
    const { user, rerender } = renderWithTable(<Town />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Una');
    await user.click(screen.getByRole('radio', { name: 'Fighter' }));
    // The column is rendered again in its new place, so the button that opened the dialog is gone.
    rerender(<Town column="drawer" />);
    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveValue('Una');
    expect(screen.getByRole('radio', { name: 'Fighter' })).toBeChecked();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a character' })).toHaveFocus());
  });

  it('closes when the party sets out, and stays closed when it comes back', async () => {
    const { snapshot, game } = town({ town_recruit: recruit() });
    const { store, user } = renderWithTable(<Town />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    act(() => store.getState().receiveGame({ ...game, revision: game.revision + 1, mode: 'exploring' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => store.getState().receiveGame({ ...game, revision: game.revision + 2 }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('rolls, and then sends the choices that the class asks for', async () => {
    const { snapshot, game } = town();
    const { api, user } = renderWithTable(<Town />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a character' });
    expect(dialog).toHaveAccessibleDescription('A new character arrives with coin and no gear.');
    const rolled = withRecruit(game, recruit());
    api.sendCommand.mockResolvedValueOnce(accepted(rolled));
    // What a roll costs is on screen before each one.
    const roll = within(dialog).getByRole('button', { name: 'Roll ability scores' });
    expect(within(dialog).getByText('Each roll takes a day.')).toBeInTheDocument();
    expect(roll).toHaveAccessibleDescription('Each roll takes a day.');
    await user.click(roll);
    await waitFor(() => expect(screen.getByRole('group', { name: 'Ability scores' })).toHaveFocus());
    expect(within(dialog).getByRole('button', { name: 'Roll again' })).toHaveAccessibleDescription(
      'Each roll takes a day.',
    );

    const add = within(dialog).getByRole('button', { name: 'Add to party' });
    await user.click(add);
    for (const problem of ['Enter a name.', 'Choose a class.', 'Choose an alignment.'])
      expect(within(dialog).getByText(problem)).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: /Name/ })).toHaveFocus();
    // The dwarf is off, with the game's reason.
    const dwarf = within(dialog).getByRole('radio', { name: 'Dwarf' });
    expect(dwarf).toBeDisabled();
    expect(dwarf).toHaveAccessibleDescription(/Constitution 9 or higher/);

    await user.keyboard('Una');
    await user.click(add);
    expect(within(dialog).getByRole('radio', { name: 'Fighter' })).toHaveFocus();
    await user.click(within(dialog).getByRole('radio', { name: 'Fighter' }));
    expect(within(dialog).getByText(/raises a prime requisite/)).toBeInTheDocument();
    expect(within(dialog).queryByText('First spell')).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: /magic-user/i }));
    expect(within(dialog).queryByText(/raises a prime requisite/)).toBeNull();
    await user.click(add);
    expect(within(dialog).getByRole('radio', { name: 'Lawful' })).toHaveFocus();
    await user.click(within(dialog).getByRole('radio', { name: 'Neutral' }));
    await user.click(add);
    expect(within(dialog).getByText('Choose a spell.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^Sleep/ })).toHaveFocus();
    expect(api.sendCommand).toHaveBeenCalledTimes(1);
    await user.click(within(dialog).getByRole('button', { name: /^Sleep/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Elvish' }));
    api.sendCommand.mockResolvedValueOnce(accepted(withRecruit(rolled, null)));
    await user.click(add);
    expect(api.sendCommand.mock.calls[1]?.[1]).toEqual({
      command_type: 'enrol_recruit',
      name: 'Una',
      class_id: 'magic_user',
      alignment: 'neutral',
      adjustment: null,
      starting_spell_ids: ['sleep'],
      extra_languages: ['elvish'],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it("opens on the scores that wait, and drops the class when a friend's roll replaces them", async () => {
    const { snapshot, game } = town({ town_recruit: recruit() });
    const { store, user, api } = renderWithTable(<Town />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Una');
    await user.click(screen.getByRole('radio', { name: 'Fighter' }));
    expect(screen.getByRole('radio', { name: 'Fighter' })).toBeChecked();
    act(() => store.getState().receiveGame(withRecruit(game, recruit(6))));
    expect(screen.getByRole('radio', { name: 'Fighter' })).not.toBeChecked();
    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveValue('Una');
    await user.click(screen.getByRole('button', { name: 'Add to party' }));
    expect(screen.getByText('Choose a class.')).toBeInTheDocument();
    expect(api.sendCommand).not.toHaveBeenCalled();
    const friend = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
    if (friend === undefined) throw new Error('No friend.');
    const roll = rolled(990, recruit(6), friend.user_id);
    act(() => store.setState((state) => ({ feed: [...state.feed, roll] })));
    const line = within(screen.getByRole('dialog')).getByText(`${friend.name} rolled these scores.`);
    expect(line).toHaveTextContent(new RegExp(`^${friend.name} rolled these scores\\.$`));
  });

  describe("on a friend's roll", () => {
    async function opened() {
      const { snapshot, game } = town({ town_recruit: recruit() });
      const friend = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
      if (friend === undefined) throw new Error('No friend.');
      const roll = rolled(990, recruit(), friend.user_id);
      snapshot.feed.entries = [roll];
      const rendered = renderWithTable(<Town />, { snapshot });
      await rendered.user.click(screen.getByRole('button', { name: 'Add a character' }));
      const add = () => screen.getByRole('button', { name: 'Add to party' });
      return { ...rendered, game, friend, add, line: `${friend.name} rolled these scores.` };
    }

    it('says whose it is, keeps Add to party off, and asks before it rolls again', async () => {
      const { user, api, game, friend, add, line } = await opened();
      expect(within(screen.getByRole('dialog')).getByText(line)).toBeInTheDocument();
      expect(add()).toHaveAttribute('aria-disabled', 'true');
      expect(add()).toHaveAccessibleDescription(line);
      const again = () => screen.getByRole('button', { name: 'Roll again' });
      await user.click(again());
      const question = screen.getByRole('alertdialog', { name: `Replace ${friend.name}'s scores?` });
      await user.click(within(question).getByRole('button', { name: 'Cancel' }));
      expect(api.sendCommand).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      await user.click(again());
      api.sendCommand.mockResolvedValueOnce(accepted(withRecruit(game, recruit(6))));
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Roll again' }));
      await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
      expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({ command_type: 'roll_recruit' });
    });

    it('is anyone’s once the friend is away or has left the game', async () => {
      const { store, friend, add, line } = await opened();
      const { table } = store.getState();
      const gone = { user_id: friend.user_id, since: '2026-12-24T00:00:00Z', stepped_away: false };
      act(() => store.setState({ away: [gone] }));
      expect(screen.queryByText(line)).toBeNull();
      expect(add()).not.toHaveAttribute('aria-disabled', 'true');
      act(() => store.setState({ away: [] }));
      expect(add()).toHaveAttribute('aria-disabled', 'true');
      if (table === null) throw new Error('No table.');
      const members = table.members.filter((member) => member.user_id !== friend.user_id);
      act(() => store.setState({ table: { ...table, members } }));
      expect(add()).not.toHaveAttribute('aria-disabled', 'true');
    });

    it('never names the friend of another roll, before the entry of a new one arrives or after a restore', async () => {
      const { store, game, add, line } = await opened();
      act(() => store.setState({ game: withRecruit(game, recruit(6)) }));
      expect(within(screen.getByRole('dialog')).queryByText(line)).toBeNull();
      expect(add()).not.toHaveAttribute('aria-disabled', 'true');
      // The save has the friend's scores again, although the viewer rolled last.
      act(() => store.setState((state) => ({ feed: [...state.feed, rolled(991, recruit(6), ME)] })));
      act(() => store.setState({ game: withRecruit(game, recruit()) }));
      expect(within(screen.getByRole('dialog')).getByText(line)).toBeInTheDocument();
    });

    it('takes its question away with the scores that it is about', async () => {
      const { user, store, friend } = await opened();
      await user.click(screen.getByRole('button', { name: 'Roll again' }));
      expect(screen.getByRole('alertdialog')).toBeInTheDocument();
      const gone = { user_id: friend.user_id, since: '2026-12-24T00:00:00Z', stepped_away: false };
      act(() => store.setState({ away: [gone] }));
      act(() => store.setState({ away: [] }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    });
  });

  it('shows the one reason of every class on Add to party alone', async () => {
    const { snapshot } = town({
      town_recruit: recruit(),
      town_roll_recruit_rejections: [FULL],
      town_enrol_recruit_rejections: { fighter: [FULL], magic_user: [FULL], dwarf: [FULL] },
    });
    const { user } = renderWithTable(<Town />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    expect(screen.getByRole('radio', { name: 'Fighter' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Fighter' })).not.toHaveAccessibleDescription();
    for (const name of ['Add to party', 'Roll again']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription(new RegExp(NO_ROOM));
    }
  });

  it('is off with the reason of the game while nobody waits and nobody can come', () => {
    const { snapshot } = town({ town_roll_recruit_rejections: [FULL] });
    renderWithTable(<Town />, { snapshot });
    const add = screen.getByRole('button', { name: 'Add a character' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).toHaveAccessibleDescription(NO_ROOM);
  });

  it('is off while the party has as many members as the game allows, before the roll and with scores', async () => {
    const before = town();
    fill(before.game);
    const first = renderWithTable(<Town />, { snapshot: before.snapshot });
    const add = screen.getByRole('button', { name: 'Add a character' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).toHaveAccessibleDescription('The party is full.');
    first.unmount();
    const { snapshot, game } = town({ town_recruit: recruit() });
    const { store, user } = renderWithTable(<Town />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    // A friend's character takes the last place while the dialog is open.
    const full = { ...game, revision: game.revision + 1, view: { ...game.view } };
    fill(full);
    act(() => store.getState().receiveGame(full));
    for (const name of ['Add to party', 'Roll again']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription(/The party is full\./);
    }
  });

  it("says why the game refused, under the act's title", async () => {
    const { snapshot, game } = town();
    const { api, user } = renderWithTable(<Town />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    api.sendCommand.mockResolvedValueOnce({ ...accepted(game), accepted: false, rejections: [FULL] });
    await user.click(screen.getByRole('button', { name: 'Roll ability scores' }));
    // That there is no room says it all.
    expect(await screen.findByText(NO_ROOM)).toBeInTheDocument();
    expect(screen.queryByText("Couldn't roll ability scores")).not.toBeInTheDocument();
    const none = { code: 'town.recruit.none_held', params: {} } as unknown as Rejection;
    api.sendCommand.mockResolvedValueOnce({ ...accepted(game), accepted: false, rejections: [none] });
    await user.click(screen.getByRole('button', { name: 'Roll ability scores' }));
    expect(await screen.findByText("Couldn't roll ability scores")).toBeInTheDocument();
    expect(screen.getByText('No recruit is waiting.')).toBeInTheDocument();
  });

  it('says that the game changed when a friend acted before the new character joined', async () => {
    const { snapshot, game } = town({ town_recruit: recruit() });
    const { api, user } = renderWithTable(<Town />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Una');
    await user.click(screen.getByRole('radio', { name: 'Fighter' }));
    await user.click(screen.getByRole('radio', { name: 'Neutral' }));
    api.getGame.mockResolvedValue({ ...game, revision: game.revision + 1 });
    api.sendCommand.mockRejectedValueOnce(
      new BxvttProblemError({
        code: 'revision_conflict',
        title: 'Conflict',
        status: 409,
        detail: '',
      } as never),
    );
    await user.click(screen.getByRole('button', { name: 'Add to party' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a character' });
    expect(await within(dialog).findByText("Couldn't add Una")).toBeInTheDocument();
    expect(within(dialog).getByText('The game changed before you acted.')).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: 'Fighter' })).toBeChecked();
  });
});

function Actions({ id }: { id: string }) {
  const person = useCompany().find((each) => each.id === id);
  return person === undefined ? null : <PersonActions person={person} />;
}

describe('Leave in town', () => {
  const mine = (snapshot: ReturnType<typeof town>['snapshot']) => {
    const seat = snapshot.game?.seats.find((each) => each.user_id === snapshot.user.id);
    if (seat === undefined) throw new Error('The viewer plays nobody.');
    return seat;
  };

  it('asks, and sends the command', async () => {
    const { snapshot, game } = town();
    const seat = mine(snapshot);
    game.view = { ...game.view, town_name: 'Hollin', town_leave_behind_rejections: { [seat.member_id]: [] } };
    const { api, user } = renderWithTable(<Actions id={seat.member_id} />, { snapshot });
    expect(screen.queryByRole('button', { name: 'Retire' })).toBeNull();
    await user.click(screen.getByRole('button', { name: `More actions for ${seat.name}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Leave in town' }));
    const dialog = await screen.findByRole('alertdialog', { name: `Leave ${seat.name} in Hollin?` });
    expect(dialog).toHaveAccessibleDescription(
      `${seat.name} keeps everything except items the adventure still needs.`,
    );
    api.sendCommand.mockResolvedValueOnce(accepted(game));
    await user.click(within(dialog).getByRole('button', { name: 'Leave in town' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'leave_behind',
      character_id: seat.member_id,
    });
  });

  it('says what a character loses while an expedition is open, and that a fallen party loses them for good', async () => {
    const ask = async (view: Partial<GameState['view']>) => {
      const { snapshot, game } = town();
      const seat = mine(snapshot);
      game.ruleset = { xp_award_timing: 'on_return' } as typeof game.ruleset;
      game.view = { ...game.view, ...view, town_leave_behind_rejections: { [seat.member_id]: [] } };
      const { user, unmount } = renderWithTable(<Actions id={seat.member_id} />, { snapshot });
      await user.click(screen.getByRole('button', { name: `More actions for ${seat.name}` }));
      await user.click(await screen.findByRole('menuitem', { name: 'Leave in town' }));
      const text = document.getElementById(
        (await screen.findByRole('alertdialog')).getAttribute('aria-describedby') ?? '',
      )?.textContent;
      unmount();
      return text?.replaceAll(seat.name, 'Una');
    };
    expect(await ask({ expedition_open: true })).toBe(
      'Una keeps everything except items the adventure still needs. If the expedition ends before Una returns, they get no XP from it and their treasure earns none.',
    );
    expect(await ask({ expedition_open: true, party_fallen: true })).toBe('Una leaves the party for good.');
  });

  it("is in the sheet's header for a referee, for a retainer turned to stone too, and never for a player there", async () => {
    const at = (role: 'referee' | 'player', refereeLens = true) => {
      const snapshot = fixtureSnapshot('town', role);
      const game = offerExpeditionCommands(snapshot);
      const [person] = game.view.party;
      if (person === undefined) throw new Error('The fixture has no party.');
      Object.assign(person, { kind: 'retainer', conditions: ['petrified'] });
      game.view.town_leave_behind_rejections = { [person.id]: [] };
      const rendered = renderWithTable(<Actions id={person.id} />, {
        snapshot,
        preferences: { refereeLens },
      });
      return { ...rendered, person, game };
    };
    const { api, user, unmount, person, game } = at('referee');
    await user.click(screen.getByRole('button', { name: 'Leave in town' }));
    api.sendCommand.mockResolvedValueOnce(accepted(game));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave in town' }),
    );
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'leave_behind',
      character_id: person.id,
    });
    unmount();
    const off = at('referee', false);
    expect(screen.getByRole('button', { name: 'Leave in town' })).toHaveAttribute('aria-disabled', 'true');
    off.unmount();
    at('player');
    expect(screen.queryByRole('button', { name: 'Leave in town' })).toBeNull();
  });

  it.each(['player', 'referee'] as const)(
    'closes the question of a %s when a save is restored, so its answer never reaches the other game',
    async (role) => {
      const player = town();
      const snapshot = role === 'player' ? player.snapshot : fixtureSnapshot('town', 'referee');
      const game = role === 'player' ? player.game : offerExpeditionCommands(snapshot);
      const person = game.view.party.find(
        (each) => role === 'referee' || each.id === mine(snapshot).member_id,
      );
      if (person === undefined) throw new Error('The fixture has no party.');
      game.view = { ...game.view, town_leave_behind_rejections: { [person.id]: [] } };
      const { api, user, store } = renderWithTable(<Actions id={person.id} />, { snapshot });
      const ask = async () => {
        if (role === 'player')
          await user.click(screen.getByRole('button', { name: `More actions for ${person.name}` }));
        await user.click(
          await screen.findByRole(role === 'player' ? 'menuitem' : 'button', { name: 'Leave in town' }),
        );
        return within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave in town' });
      };
      const old = await ask();
      const next = restored({ ...game, view: { ...game.view, party_fallen: true } });
      act(() => store.setState({ game: next }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      act(() => old.click());
      expect(api.sendCommand).not.toHaveBeenCalled();
      // The person asks again, and reads what the restored game takes.
      api.sendCommand.mockResolvedValueOnce(accepted(next));
      const again = await ask();
      expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
        `${person.name} leaves the party for good.`,
      );
      await user.click(again);
      expect(api.sendCommand).toHaveBeenCalledTimes(1);
    },
  );

  it('is off with the reason of the game', async () => {
    const { snapshot, game } = town();
    const seat = mine(snapshot);
    const last = { code: 'party.leave_behind.last_player_character', params: {} } as unknown as Rejection;
    game.view = { ...game.view, town_leave_behind_rejections: { [seat.member_id]: [last] } };
    const { user } = renderWithTable(<Actions id={seat.member_id} />, { snapshot });
    await user.click(screen.getByRole('button', { name: `More actions for ${seat.name}` }));
    const item = await screen.findByRole('menuitem', { name: /Leave in town/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('The party has no other player character standing.')).toBeInTheDocument();
  });
});
