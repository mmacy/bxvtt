import type { CharacterSummary, PlayableAdventure, RosterEntry, TableDetail } from '@bxvtt/shared/protocol';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetMyCharacters, useIdentity } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { PartyPage } from './PartyPage';
import {
  beginBlock,
  characterLine,
  friendsWithoutCharacter,
  mayRollAgain,
  rollAgainLabel,
  refusalOf,
} from './party';

const lobby = fixtureSnapshot('lobby', 'player');
const ME = lobby.user.id;
const BEN = 'usr_ben';
const GONE = 'usr_gone';
const [member] = lobby.table.members;
const [seat] = lobby.table.roster;
if (member === undefined || seat === undefined) throw new Error('The lobby fixture has nobody in it.');

const person = (user_id: string, name: string) => ({ ...member, user_id, name, role: 'player' as const });

function entry(name: string, owner_user_id = ME, more: Partial<RosterEntry> = {}): RosterEntry {
  return {
    ...seat,
    id: `ros_${name}`,
    character_id: `chr_${name}`,
    name,
    owner_user_id,
    ...more,
  } as RosterEntry;
}

const adventure = {
  id: 'adv_reeds',
  name: 'The Lantern in the Reeds',
  description: '',
  hooks: [],
  party: { min_level: 3, max_level: 5, min_size: 3, max_size: 4 },
  size: 'small',
  author: '',
  based_on: '',
  license_notice: '',
  document_version: '',
  town: { name: 'Sallow End', description: '' },
  map_name: null,
  source: 'added',
  added_at: '2026-12-01T00:00:00Z',
  ignored_fields: 0,
  wins_on_return: false,
  check: null,
} satisfies PlayableAdventure;

function game(more: Partial<TableDetail> = {}): TableDetail {
  return {
    ...lobby.table,
    kind: 'no_referee',
    name: adventure.name,
    adventure_id: adventure.id,
    ready_made_party: { size: 3 },
    invite_code: 'AAAAA-BBBBB-CCCCC-DDDDD',
    members: [person(ME, 'Ana')],
    created_by: ME,
    roster: [],
    ...more,
  };
}

function open(table: TableDetail, online = [ME, BEN], readable = [adventure], own: string[] = []) {
  const api = createFakeApi();
  api.listPlayableAdventures.mockResolvedValue({ items: readable });
  api.listCharacters.mockResolvedValue({ items: own.map((id) => ({ id })) as CharacterSummary[] });
  api.listRulesets.mockResolvedValue({
    items: [{ id: 'standard', ruleset: { ...table.settings.ruleset, companion_control: 'referee' } }],
  });
  api.getTableDefaults.mockResolvedValue({ defaults: null });
  const snapshot = { ...lobby, table, role: 'player' as const };
  return renderWithTable(<PartyPage />, { snapshot, api, data: { online } });
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const begin = () => button('Begin the adventure');

beforeEach(() => {
  localStorage.clear();
  resetMyCharacters();
  useIdentity.setState({ status: 'ready', user: { ...lobby.user, name: 'Ana' }, token: 'test-token' });
});

describe('who may do what', () => {
  const members = [person(ME, 'Ana'), person(BEN, 'Ben'), person('usr_cy', 'Cy')];

  it('lets a person begin only with a character in the party', () => {
    expect(beginBlock([], ME)).toBe('The party has no characters.');
    expect(beginBlock([entry('Wren', BEN)], ME)).toBe('You have no character in the party.');
    expect(beginBlock([entry('Wren')], ME)).toBeNull();
  });

  it('asks only about the friends who are here with no character', () => {
    const table = { members, roster: [entry('Wren')] };
    expect(friendsWithoutCharacter(table, new Set([ME]), ME)).toBeNull();
    expect(friendsWithoutCharacter(table, new Set([ME, BEN]), ME)).toBe(
      'Ben has no character, but can add one in town.',
    );
    expect(friendsWithoutCharacter(table, new Set([ME, BEN, 'usr_cy']), ME)).toBe(
      'Ben and Cy have no characters, but can add them in town.',
    );
  });

  it('offers to roll the party again only while the game rolled all of it and one is the person’s', () => {
    const rolled = { ready_made: true };
    expect(mayRollAgain({ members, roster: [entry('A', ME, rolled), entry('B', BEN, rolled)] }, ME)).toBe(
      true,
    );
    expect(mayRollAgain({ members, roster: [entry('A', GONE, rolled)] }, ME)).toBe(true);
    expect(mayRollAgain({ members, roster: [entry('A', BEN, rolled)] }, ME)).toBe(false);
    expect(mayRollAgain({ members, roster: [entry('A', ME, rolled), entry('B')] }, ME)).toBe(false);
  });

  it('rolls the party again only for the person who began the game, while every character is theirs to change', () => {
    const table = (created_by: string, ...roster: ReturnType<typeof entry>[]) => ({
      members,
      created_by,
      roster,
    });
    expect(rollAgainLabel(table(ME, entry('A', ME), entry('B', GONE)), ME)).toBe('Roll the party again');
    expect(rollAgainLabel(table(ME, entry('A', ME), entry('B', BEN)), ME)).toBe('Roll again');
    expect(rollAgainLabel(table(BEN, entry('A', ME), entry('B', BEN)), ME)).toBe('Roll again');
    expect(rollAgainLabel(table(BEN, entry('A', ME)), ME)).toBe('Roll again');
  });

  it('shows a refusal that the server worded as the whole message', () => {
    const general = { code: 'forbidden', title: "You can't do that here" };
    expect(refusalOf({ ...general, detail: 'Ben plays Wren.' })).toMatchObject({
      title: 'Ben plays Wren',
      detail: '',
    });
    const other = {
      code: 'party_invalid',
      title: "These characters can't form a party",
      detail: 'Try again.',
    };
    expect(refusalOf(other)).toBe(other);
  });

  it('names what each person has', () => {
    expect(characterLine([entry('Wren'), entry('Osric')], ME)).toBe('Wren and Osric');
    expect(characterLine([entry('Wren')], BEN)).toBe('No character');
  });
});

describe('the party that the adventure suits', () => {
  it('is said once, with a warning mark while the party is outside it', async () => {
    const { store } = open(game({ roster: [entry('Wren', ME, { level: 3 })] }));
    const line = await screen.findByText('For 3 to 4 characters of levels 3 to 5');
    expect(line.querySelector('svg')).not.toBeNull();
    expect(screen.queryByText(/^Written for/)).toBeNull();
    const roster = ['Wren', 'Osric', 'Pip'].map((name) => entry(name, ME, { level: 3 }));
    act(() => store.getState().receiveTable(game({ roster })));
    expect(line.querySelector('svg')).toBeNull();
  });
});

describe('an empty party', () => {
  it('rolls the size that the server gives, or the one the person sets', async () => {
    const { api, user, store } = open(game());
    api.rollParty.mockResolvedValue(game({ roster: [entry('Wren', ME, { ready_made: true })] }));
    expect(screen.getByRole('spinbutton', { name: 'Characters' })).toHaveValue('3');
    expect(begin()).toHaveAccessibleDescription('The party has no characters.');
    await user.click(button('Increase Characters'));
    await user.click(button('Roll a party'));
    expect(api.rollParty).toHaveBeenCalledWith(store.getState().tableId, { size: 4 });
    expect(await screen.findByText('Wren joined the party.')).toBeInTheDocument();
    expect(begin()).toBeEnabled();
    await waitFor(() => expect(begin()).toHaveFocus());
  });

  it('says why a roll failed, and the same button rolls again', async () => {
    const { api, user, store } = open(game());
    api.rollParty.mockRejectedValueOnce(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Too many requests',
        status: 429,
        code: 'rate_limited',
        detail: '',
        reason: 'rolling_fast',
        retry_after: 5,
        no_referee: true,
      }),
    );
    await user.click(button('Roll a party'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("You're rolling too quickly");
    expect(alert).toHaveTextContent('Wait 5 seconds.');
    api.rollParty.mockResolvedValue(
      game({ roster: ['Wren', 'Osric', 'Edda'].map((name) => entry(name, ME, { ready_made: true })) }),
    );
    await user.click(button('Roll a party'));
    expect(api.rollParty).toHaveBeenLastCalledWith(store.getState().tableId, { size: 3 });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByRole('heading', { name: 'Marching order' })).toBeInTheDocument();
  });
});

describe('the party', () => {
  const rolled = ['Wren', 'Osric', 'Edda'].map((name) => entry(name, ME, { ready_made: true }));

  it('keeps focus on the button that moves a character, and moves one place at a time', async () => {
    const { api, user } = open(game({ roster: rolled }));
    const [wren, osric, edda] = rolled;
    let answer: (table: TableDetail) => void = () => undefined;
    api.reorderRoster.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    button('Move Wren back').focus();
    await user.keyboard('{Enter}{Enter}');
    expect(api.reorderRoster).toHaveBeenCalledOnce();
    expect(button('Move Wren back')).toHaveFocus();
    answer(game({ roster: [osric, wren, edda].flatMap((each) => each ?? []) }));
    await waitFor(() => expect(button('Move Osric forward')).toHaveAttribute('aria-disabled', 'true'));
    expect(button('Move Wren back')).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(api.reorderRoster).toHaveBeenCalledTimes(2));
    expect(api.reorderRoster.mock.lastCall?.[1]).toEqual(['ros_Osric', 'ros_Edda', 'ros_Wren']);
  });

  it('keeps a character and its menu in place until another is rolled, and begins only after the roll', async () => {
    const { api, user } = open(game({ roster: rolled }));
    let answer: (table: TableDetail) => void = () => undefined;
    api.rollPartyAgain.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await user.click(button('More actions for Osric'));
    await user.click(screen.getByRole('menuitem', { name: 'Roll another' }));
    expect(button('More actions for Osric')).toHaveAttribute('aria-busy', 'true');
    expect(begin()).toBeDisabled();
    const [wren, , edda] = rolled;
    const next = entry('Maud', ME, { ready_made: true, id: 'ros_Osric' });
    answer(game({ roster: [wren, next, edda].flatMap((each) => each ?? []) }));
    await waitFor(() => expect(button('More actions for Maud')).toHaveFocus());
    expect(begin()).toBeEnabled();
  });

  it('keeps what a friend changed when the answer to an older request arrives late', async () => {
    const { api, user, store } = open(game({ roster: rolled }));
    let answer: (table: TableDetail) => void = () => undefined;
    api.reorderRoster.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await user.click(button('Move Wren back'));
    const [wren, osric, edda] = rolled;
    // The new order arrives over the WebSocket, then Ben's character, and then the answer to the request.
    const ordered = [osric, wren, edda].flatMap((each) => each ?? []);
    store.getState().receiveTable(game({ roster: ordered }));
    store.getState().receiveTable(game({ roster: [...ordered, entry('Maud', BEN)] }));
    answer(game({ roster: ordered }));
    expect(await screen.findByText('Maud')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Party in marching order' })).getAllByRole('listitem'),
    ).toHaveLength(4);
  });

  it('renames a character in a dialog, and gives focus back to its menu', async () => {
    const { api, user, store } = open(game({ roster: rolled }));
    const [wren, osric, edda] = rolled;
    api.renameRosterEntry.mockResolvedValue(
      game({ roster: [wren, { ...osric, name: 'Maud' }, edda] as RosterEntry[] }),
    );
    await user.click(button('More actions for Osric'));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename Osric' });
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    expect(name).toHaveFocus();
    await user.clear(name);
    await user.keyboard('{Enter}');
    expect(name).toHaveAccessibleDescription('Enter a name.');
    expect(api.renameRosterEntry).not.toHaveBeenCalled();
    await user.type(name, ' Maud {Enter}');
    expect(api.renameRosterEntry).toHaveBeenCalledWith(store.getState().tableId, 'ros_Osric', 'Maud');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(button('More actions for Maud')).toHaveFocus());
  });

  it('has the adventure’s name with no link for a friend who may not read it, and asks for nothing refused', async () => {
    const { api } = open(game({ roster: rolled }), [ME], []);
    await waitFor(() => expect(api.listPlayableAdventures).toHaveBeenCalled());
    expect(screen.getByText(adventure.name)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: adventure.name })).toBeNull();
    expect(api.getPlayableAdventure).not.toHaveBeenCalled();
  });
});

describe('the start', () => {
  it('begins the game’s own adventure, and words a refusal without the game service’s message', async () => {
    const { api, user, store } = open(game({ roster: [entry('Wren')] }));
    api.startGame.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Invalid content',
        status: 422,
        code: 'content_invalid',
        detail: 'x',
        reason: 'adventure_included',
        engine_detail: 'dungeons.0.levels: bad',
        no_referee: true,
      }),
    );
    await user.click(begin());
    expect(api.startGame).toHaveBeenCalledWith(store.getState().tableId, { adventure_id: adventure.id });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("The game service can't load this adventure");
    expect(alert).toHaveTextContent('Ask the server host to update bxvtt.');
    expect(alert).not.toHaveTextContent('dungeons');
  });

  it('asks before it begins without a friend who is here', async () => {
    const { api, user } = open(
      game({ members: [person(ME, 'Ana'), person(BEN, 'Ben')], roster: [entry('Wren')] }),
    );
    api.startGame.mockReturnValue(new Promise(() => {}));
    await user.click(begin());
    expect(api.startGame).not.toHaveBeenCalled();
    const ask = await screen.findByRole('alertdialog');
    expect(ask).toHaveTextContent('Ben has no character, but can add one in town.');
    await user.click(within(ask).getByRole('button', { name: 'Begin' }));
    expect(api.startGame).toHaveBeenCalledOnce();
  });
});

describe('friends', () => {
  it('asks for a name before the link, and copies the link then', async () => {
    const { api, user } = open(game({ invite_code: undefined }));
    useIdentity.setState({ user: { ...lobby.user, name: '' } });
    api.updateMe.mockResolvedValue({ ...lobby.user, name: 'Ana' });
    api.getTable.mockResolvedValue(game());
    expect(screen.queryByRole('textbox', { name: 'Invite link' })).toBeNull();
    await user.click(button('Copy link'));
    const name = screen.getByRole('textbox', { name: 'Your name' });
    expect(name).toHaveFocus();
    expect(name).toHaveAccessibleDescription('Your friends see this name.');
    await user.type(name, 'Ana{Enter}');
    expect(api.updateMe).toHaveBeenCalledWith({ name: 'Ana' });
    const link = await screen.findByRole('textbox', { name: 'Invite link' });
    expect((link as HTMLInputElement).value).toMatch(/\/join\/AAAAA-BBBBB-CCCCC-DDDDD$/);
    expect(await navigator.clipboard.readText()).toBe((link as HTMLInputElement).value);
  });

  it('offers Rename for a stored character to its owner, whoever plays it, and to nobody else', async () => {
    const { api, user } = open(
      game({
        members: [person(ME, 'Ana'), person(BEN, 'Ben')],
        roster: [
          entry('Wren'),
          entry('Osric', BEN),
          entry('Edda'),
          entry('Maud', ME, { ready_made: true }),
          entry('Tamsin', BEN, { ready_made: true }),
        ],
      }),
      [ME, BEN],
      [adventure],
      ['chr_Wren', 'chr_Osric'],
    );
    await waitFor(() => expect(api.listCharacters).toHaveBeenCalled());
    const renames = async (name: string) => {
      await user.click(await screen.findByRole('button', { name: `More actions for ${name}` }));
      const found = screen.queryByRole('menuitem', { name: 'Rename' }) !== null;
      await user.keyboard('{Escape}');
      return found;
    };
    expect(await renames('Wren')).toBe(true);
    // Ben plays Osric, whom Ana made.
    expect(await renames('Osric')).toBe(true);
    // Ana plays Edda, whom Ben made.
    expect(await renames('Edda')).toBe(false);
    expect(await renames('Maud')).toBe(true);
    expect(screen.queryByRole('button', { name: 'More actions for Tamsin' })).toBeNull();
  });

  it('offers each row’s actions by who plays the character', async () => {
    const { api, user, store } = open(
      game({
        members: [person(ME, 'Ana'), person(BEN, 'Ben')],
        roster: [entry('Wren', ME, { ready_made: true }), entry('Osric', BEN), entry('Edda', GONE)],
      }),
    );
    const actions = async (name: string) => {
      await user.click(button(`More actions for ${name}`));
      return screen.getAllByRole('menuitem').map((item) => item.textContent);
    };
    // The name opens a friend's character's sheet, and nothing else is this person's to do.
    expect(screen.queryByRole('button', { name: 'More actions for Osric' })).toBeNull();
    expect(await actions('Wren')).toEqual([
      'Open sheet',
      'Roll another',
      'Rename',
      'Give to Ben',
      'Remove from party',
    ]);
    await user.keyboard('{Escape}');
    expect(screen.getByText('No player')).toBeInTheDocument();
    expect(await actions('Edda')).toEqual(['Open sheet', 'Play this character', 'Remove from party']);
    api.setRosterPlayer.mockResolvedValue(store.getState().table ?? game());
    await user.click(screen.getByRole('menuitem', { name: 'Play this character' }));
    expect(api.setRosterPlayer).toHaveBeenCalledWith(store.getState().tableId, 'ros_Edda', ME);
  });

  it('moves focus to the name of a character that went to a friend, whose menu is gone', async () => {
    const { api, user, store } = open(
      game({ members: [person(ME, 'Ana'), person(BEN, 'Ben')], roster: [entry('Wren')] }),
    );
    const given = game({
      members: [person(ME, 'Ana'), person(BEN, 'Ben')],
      roster: [entry('Wren', BEN)],
    });
    api.setRosterPlayer.mockResolvedValue(given);
    await user.click(button('More actions for Wren'));
    await user.click(screen.getByRole('menuitem', { name: 'Give to Ben' }));
    await user.click(await screen.findByRole('button', { name: 'Give Wren' }));
    expect(api.setRosterPlayer).toHaveBeenCalledWith(store.getState().tableId, 'ros_Wren', BEN);
    await waitFor(() => expect(button('Wren')).toHaveFocus());
    expect(screen.queryByRole('button', { name: 'More actions for Wren' })).toBeNull();
  });

  it('names the character and the friend when a gift fails', async () => {
    const { api, user } = open(
      game({ members: [person(ME, 'Ana'), person(BEN, 'Ben')], roster: [entry('Wren')] }),
    );
    api.setRosterPlayer.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        code: 'forbidden',
        detail: 'Ben plays Wren.',
        no_referee: true,
      }),
    );
    await user.click(button('More actions for Wren'));
    await user.click(screen.getByRole('menuitem', { name: 'Give to Ben' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Give Wren to Ben?' });
    expect(ask).toHaveAccessibleDescription("Ben gives Wren's orders from then on.");
    expect(api.setRosterPlayer).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole('button', { name: 'Give Wren' }));
    expect((await screen.findAllByText("Couldn't give Wren to Ben")).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ben plays Wren.').length).toBeGreaterThan(0);
  });

  it('says that the invite link was replaced', async () => {
    const { api, user } = open(game());
    api.regenerateInviteCode.mockResolvedValue({ ...game(), invite_code: 'EEEEE-FFFFF-GGGGG-HHHHH' });
    await user.click(button('Replace link'));
    const ask = await screen.findByRole('alertdialog', { name: 'Replace the invite link?' });
    expect(ask).toHaveAccessibleDescription('The current link stops working.');
    await user.click(within(ask).getByRole('button', { name: 'Replace link' }));
    expect((await screen.findAllByText('Invite link replaced')).length).toBeGreaterThan(0);
  });

  it('gives a person with no character their own choices, and only the starter removes someone', () => {
    open(
      game({
        created_by: BEN,
        members: [person(BEN, 'Ben'), person(ME, 'Ana')],
        roster: [entry('Osric', BEN)],
      }),
    );
    expect(screen.getByRole('heading', { name: 'Add your character' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Roll a character' })).toHaveLength(1);
    expect(begin()).toHaveAccessibleDescription('You have no character in the party.');
    expect(screen.queryByRole('button', { name: 'More actions for Ben' })).toBeNull();
  });

  it('says that a full party has no place for a friend', () => {
    open(
      game({
        members: [person(BEN, 'Ben'), person(ME, 'Ana')],
        roster: Array.from({ length: 20 }, (_, n) => entry(`Hand ${n}`, BEN)),
      }),
    );
    expect(screen.getByText('The party is full.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Roll a character' })).toBeNull();
  });
});

describe('the game’s rules', () => {
  it('shows Default rules when players order companions and saves a default without changing existing tables', async () => {
    const { api, user } = open(
      game({
        settings: {
          ...lobby.table.settings,
          party_control: 'anyone',
          ruleset: { ...lobby.table.settings.ruleset, companion_control: 'player' },
        },
      }),
    );
    expect(await screen.findByText('Default rules')).toBeInTheDocument();
    await user.click(button('Change rules'));
    const dialog = await screen.findByRole('dialog', { name: 'Game rules' });
    expect(
      within(dialog)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['Creating characters', 'Rules of play']);
    expect(within(dialog).queryByRole('textbox', { name: 'Table name' })).toBeNull();
    api.setTableDefaults.mockImplementation(async (defaults) => ({ defaults }));
    await user.click(await within(dialog).findByRole('button', { name: 'Save as my default' }));
    expect(api.setTableDefaults.mock.calls[0]?.[0].settings).toMatchObject({
      party_control: 'caller',
      ruleset: { companion_control: 'referee' },
    });
    expect(await within(dialog).findByText('Your default')).toBeInTheDocument();
    api.clearTableDefaults.mockResolvedValue();
    await user.click(within(dialog).getByRole('button', { name: 'Clear my default' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Clear your default rules?' });
    await user.click(within(confirm).getByRole('button', { name: 'Clear my default' }));
    expect(api.clearTableDefaults).toHaveBeenCalledOnce();
  });

  it('is read-only once the adventure has begun', async () => {
    const { store, user } = open(game({ roster: [entry('Wren')] }));
    await user.click(button('Change rules'));
    await screen.findByRole('dialog', { name: 'Game rules' });
    const { table } = store.getState();
    if (table === null) throw new Error('No table.');
    store.getState().receiveTable({ ...table, phase: 'playing' });
    expect(await screen.findByText('This game plays by the rules it began with.')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText('Running the table')).toBeNull();
  });
});
