import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useRefereePerson, useTableUi } from '@/app';
import type { Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { RefereePanel } from '../RefereePanel';
import { commandResult } from '../testing/helpers';
import { BRENNA, HILD, MIREL, peopleApi, peopleSnapshot, WREN } from '../testing/people';

function renderPanel(snapshot: Snapshot = peopleSnapshot()) {
  const api = peopleApi();
  api.sendCommand.mockResolvedValue(commandResult(snapshot));
  return renderWithTable(<RefereePanel />, { snapshot, api });
}

async function openItem(name: RegExp, snapshot?: Snapshot) {
  const rendered = renderPanel(snapshot);
  await rendered.user.click(screen.getByRole('tab', { name: 'Quick actions' }));
  await rendered.user.click(await screen.findByRole('button', { name }));
  const sent = () => rendered.api.sendCommand.mock.calls.map((call) => call[1]);
  return { ...rendered, sent };
}

/** The value beside a fact's label. */
function fact(label: string): string | null | undefined {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
}

describe('A request to open a person', () => {
  it('turns to the Act tab, opens the person, moves focus to them, and ends the request', async () => {
    renderPanel();
    expect(screen.getByRole('tab', { name: 'Quick actions' })).toHaveAttribute('aria-selected', 'false');
    act(() => useRefereePerson.getState().show(MIREL));
    const item = await screen.findByRole('button', { name: /^Mirel/ });
    expect(item).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(useRefereePerson.getState().request).toBeNull());
    expect(item).toHaveFocus();
  });

  it('opens on a person who was asked for before the panel mounted', async () => {
    const { rerender } = renderWithTable(<p />, { snapshot: peopleSnapshot(), api: peopleApi() });
    act(() => useRefereePerson.getState().show(HILD));
    rerender(<RefereePanel />);
    const item = await screen.findByRole('button', { name: /^Hild/ });
    expect(item).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(item).toHaveFocus());
  });
});

describe('Retainers and companions', () => {
  it('lists them in marching order before the other actions, and after ending an encounter', async () => {
    const { user, unmount } = renderPanel();
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    const group = screen.getByRole('region', { name: 'Retainers and companions' });
    await screen.findByRole('button', { name: /^Add a companion/ });
    const names = [...group.querySelectorAll('h3 > button')].map((button) => button.textContent);
    expect(names).toEqual([
      'Hild,Loyalty 8',
      'Mirel,Companion',
      'Add a companion',
      'Reputation and ill will',
    ]);
    const regions = () => screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'));
    expect(regions().slice(0, 2)).toEqual(['Retainers and companions', 'Party']);
    unmount();
    const fight = renderPanel(peopleSnapshot({ stage: 'encounter' }));
    await fight.user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    expect(regions().slice(0, 2)).toEqual(['Monsters', 'Retainers and companions']);
  });
});

describe('A retainer', () => {
  it('shows what they work for, and checks their loyalty with the modifier', async () => {
    const { user, sent } = await openItem(/^Hild/, peopleSnapshot({ hild: { owed_cp: 450 } }));
    expect(fact('Employer')).toBe('Brenna');
    expect(fact('Pay')).toBe('2 gp a day and a half share of treasure');
    expect(fact('Owed')).toBe('4 gp and 5 sp');
    expect(fact('Experience')).toBe('50% of each award');
    const modifier = await screen.findByRole('spinbutton', { name: 'Modifier' });
    expect(modifier).toHaveAccessibleDescription(
      'A positive number helps them pass. If they fail, they desert.',
    );
    expect(modifier).toHaveAttribute('aria-valuemin', '-12');
    await user.clear(modifier);
    await user.type(modifier, '-2');
    await user.click(screen.getByRole('button', { name: 'Check loyalty' }));
    expect(sent()).toEqual([{ command_type: 'check_loyalty', member_id: HILD, modifier: -2 }]);
  });

  it('sends only the terms that changed, and gives focus back to the button', async () => {
    const { user, sent } = await openItem(/^Hild/);
    await user.click(screen.getByRole('button', { name: 'Set terms' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Employer' })).toHaveFocus());
    const submit = screen.getByRole('button', { name: 'Set terms' });
    expect(submit).toHaveAccessibleDescription("You haven't changed anything.");
    const silver = screen.getByRole('spinbutton', { name: 'Wage a day, silver pieces' });
    await user.clear(silver);
    await user.type(silver, '5');
    await user.tab();
    await user.click(submit);
    expect(sent()).toEqual([{ command_type: 'set_retainer', member_id: HILD, wage_cp_per_day: 250 }]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Set terms' })).toHaveFocus());
    expect(screen.queryByRole('combobox', { name: 'Employer' })).not.toBeInTheDocument();
  });

  it('shows what changes while the form is open, and sends only what the referee edited', async () => {
    const { user, sent, store } = await openItem(/^Hild/, peopleSnapshot({ hild: { owed_cp: 600 } }));
    await user.click(screen.getByRole('button', { name: 'Set terms' }));
    const gold = await screen.findByRole('spinbutton', { name: 'Wage a day, gold pieces' });
    await user.clear(gold);
    await user.type(gold, '3');
    expect(screen.getByRole('spinbutton', { name: 'Owed, gold pieces' })).toHaveValue('6');
    // The party pays her, and she fails a check, while the form is open.
    act(() => store.setState({ game: peopleSnapshot({ hild: { owed_cp: 0, deserting: true } }).game }));
    expect(screen.getByRole('spinbutton', { name: 'Owed, gold pieces' })).toHaveValue('0');
    expect(screen.getByRole('switch', { name: 'Deserting' })).toBeChecked();
    expect(gold).toHaveValue('3');
    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Set terms' }));
    expect(sent()).toEqual([{ command_type: 'set_retainer', member_id: HILD, wage_cp_per_day: 300 }]);
  });

  it('follows the record again in a field the referee puts back', async () => {
    const { user, store } = await openItem(/^Hild/);
    await user.click(screen.getByRole('button', { name: 'Set terms' }));
    const loyalty = await screen.findByRole('spinbutton', { name: 'Loyalty' });
    await user.click(loyalty);
    await user.keyboard('{ArrowUp}{ArrowDown}');
    act(() => store.setState({ game: peopleSnapshot({ hild: { loyalty: 6 } }).game }));
    expect(loyalty).toHaveValue('6');
    expect(screen.getByRole('button', { name: 'Set terms' })).toHaveAccessibleDescription(
      "You haven't changed anything.",
    );
  });

  it('keeps the copper of an amount, and shows no copper where there is none', async () => {
    const { user, sent } = await openItem(/^Hild/, peopleSnapshot({ hild: { owed_cp: 157 } }));
    await user.click(screen.getByRole('button', { name: 'Set terms' }));
    const gold = await screen.findByRole('spinbutton', { name: 'Owed, gold pieces' });
    expect(screen.getByRole('spinbutton', { name: 'Owed, copper pieces' })).toHaveValue('7');
    expect(screen.queryByRole('spinbutton', { name: 'Wage a day, copper pieces' })).not.toBeInTheDocument();
    await user.clear(gold);
    await user.type(gold, '2');
    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Set terms' }));
    expect(sent()).toEqual([{ command_type: 'set_retainer', member_id: HILD, owed_cp: 257 }]);
  });

  it('closes the form on Escape without sending anything', async () => {
    const { user, sent } = await openItem(/^Hild/);
    await user.click(screen.getByRole('button', { name: 'Set terms' }));
    await screen.findByRole('combobox', { name: 'Employer' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Set terms' })).toHaveFocus());
    expect(sent()).toEqual([]);
  });

  it('says what deserting means now', async () => {
    const town = await openItem(/^Hild/);
    await town.user.click(screen.getByRole('button', { name: 'Set terms' }));
    expect(await screen.findByRole('switch', { name: 'Deserting' })).toHaveAccessibleDescription(
      'They leave the party as soon as you set the terms.',
    );
    town.unmount();
    const fight = await openItem(/^Hild/, peopleSnapshot({ stage: 'battle' }));
    await fight.user.click(screen.getByRole('button', { name: 'Set terms' }));
    expect(await screen.findByRole('switch', { name: 'Deserting' })).toHaveAccessibleDescription(
      'They can only flee, and they leave the party when the encounter ends.',
    );
  });

  it('takes and gives control, which only the employer can have', async () => {
    const taken = await openItem(/^Hild/);
    await taken.user.click(screen.getByRole('button', { name: 'Take control' }));
    expect(taken.sent()).toEqual([{ command_type: 'revoke_control', member_id: HILD }]);
    taken.unmount();
    const given = await openItem(/^Hild/, peopleSnapshot({ hild: { controller_id: null } }));
    await given.user.click(screen.getByRole('button', { name: 'Give control' }));
    expect(given.sent()).toEqual([{ command_type: 'grant_control', member_id: HILD, character_id: BRENNA }]);
  });

  it('offers a deserter no check and no control, because they take no orders', async () => {
    await openItem(
      /^Hild/,
      peopleSnapshot({ stage: 'battle', hild: { deserting: true, controller_id: null } }),
    );
    expect(screen.getByRole('button', { name: /^Hild/ })).toHaveTextContent('Deserting');
    expect(screen.getByRole('button', { name: 'Set terms' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check loyalty' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /control/ })).not.toBeInTheDocument();
  });

  it('asks before they become a player character, with what the party no longer owes', async () => {
    const { user, sent } = await openItem(/^Hild/, peopleSnapshot({ hild: { owed_cp: 600 } }));
    await user.click(screen.getByRole('button', { name: 'Make player character' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Make Hild a player character?' });
    expect(dialog).toHaveAccessibleDescription(
      'They stop working for Brenna, and the party no longer owes them 6 gp.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Make player character' }));
    expect(sent()).toEqual([{ command_type: 'make_player_character', member_id: HILD }]);
  });
});

describe('A companion', () => {
  it('shows the true class beside the class the players see, and opens the sheet', async () => {
    const { user } = await openItem(/^Mirel/);
    expect(fact('Class')).toBe('Level 2 Thief');
    expect(fact('Players see')).toBe('Fighter');
    expect(fact('Hit points')).toBe('5 of 6');
    await user.click(screen.getByRole('button', { name: 'Open sheet' }));
    expect(useTableUi.getState().sheetMemberId).toBe(MIREL);
  });

  it('asks before a player takes a disguised companion’s orders', async () => {
    const { user, sent } = await openItem(/^Mirel/);
    await user.click(screen.getByRole('combobox', { name: 'Takes orders from' }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    const dialog = await screen.findByRole('alertdialog', { name: "Show Mirel's true class?" });
    expect(sent()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Show class' }));
    await waitFor(() =>
      expect(sent()).toEqual([{ command_type: 'grant_control', member_id: MIREL, character_id: WREN }]),
    );
  });

  it('goes back to the referee at once, and leaves out what the sheet shows', async () => {
    const { user, sent } = await openItem(/^Mirel/, peopleSnapshot({ mirelRunBy: WREN }));
    expect(screen.queryByText('Class', { selector: 'dt' })).not.toBeInTheDocument();
    expect(fact('Experience')).toBe('100% of each award');
    await user.click(screen.getByRole('combobox', { name: 'Takes orders from' }));
    await user.click(await screen.findByRole('option', { name: 'The referee' }));
    expect(sent()).toEqual([{ command_type: 'revoke_control', member_id: MIREL }]);
  });

  it('becomes a retainer of the employer the referee chooses, once the referee agrees to show the class', async () => {
    const { user, sent } = await openItem(/^Mirel/);
    await user.click(screen.getByRole('button', { name: 'Make a retainer' }));
    const submit = await screen.findByRole('button', { name: 'Make a retainer' });
    expect(screen.getByRole('group', { name: 'Make a retainer' })).toHaveAccessibleDescription(
      'Anything you leave empty gets the usual terms.',
    );
    await user.click(submit);
    expect(screen.getByText('Choose one.')).toBeVisible();
    await user.click(screen.getByRole('combobox', { name: 'Employer' }));
    await user.click(await screen.findByRole('option', { name: 'Brenna' }));
    await user.click(submit);
    await user.click(await screen.findByRole('button', { name: 'Show class' }));
    await waitFor(() =>
      expect(sent()).toEqual([{ command_type: 'set_retainer', member_id: MIREL, employer_id: BRENNA }]),
    );
  });

  it('says in one dialog that a player character’s true class shows', async () => {
    const { user, sent } = await openItem(/^Mirel/);
    await user.click(screen.getByRole('button', { name: 'Make player character' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Make Mirel a player character?' });
    expect(dialog).toHaveTextContent('The players will see that Mirel is a thief, not a fighter');
    await user.click(within(dialog).getByRole('button', { name: 'Make player character' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(sent()).toEqual([{ command_type: 'make_player_character', member_id: MIREL }]);
  });

  it('leaves the party by the adventure’s own ID, or when the encounter ends', async () => {
    const town = await openItem(/^Mirel/);
    await town.user.click(screen.getByRole('button', { name: 'Remove companion' }));
    const ask = screen.getByRole('alertdialog', { name: 'Remove Mirel from the party?' });
    await town.user.click(within(ask).getByRole('button', { name: 'Remove companion' }));
    const leave = { command_type: 'leave_party', character_ref: 'false-guard' };
    expect(town.sent()).toEqual([leave]);
    town.unmount();
    const fight = await openItem(/^Mirel/, peopleSnapshot({ stage: 'encounter' }));
    await fight.user.click(screen.getByRole('button', { name: 'Leave after encounter' }));
    await fight.user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Leave after encounter' }),
    );
    expect(fight.sent()).toEqual([{ command_type: 'hold_until_encounter_ends', command: leave }]);
  });
});

describe('Adding a companion', () => {
  it('adds one who hasn’t joined, now or when the encounter ends', async () => {
    const town = await openItem(/^Add a companion/);
    const join = { command_type: 'join_party', character_ref: 'toll-clerk' };
    expect(screen.getByText('Level 1 Magic-User, seen as a normal human')).toBeVisible();
    await town.user.click(screen.getByRole('button', { name: 'Add companion: Odo Pell' }));
    expect(town.sent()).toEqual([join]);
    town.unmount();
    const fight = await openItem(/^Add a companion/, peopleSnapshot({ stage: 'encounter' }));
    await fight.user.click(screen.getByRole('button', { name: 'Join after encounter: Odo Pell' }));
    expect(fight.sent()).toEqual([{ command_type: 'hold_until_encounter_ends', command: join }]);
  });

  it('asks first in a game whose players control companions, and says nothing of a disguise there', async () => {
    const open = (stage: 'town' | 'encounter') =>
      openItem(/^Add a companion/, peopleSnapshot({ stage, playersControl: true }));
    const join = { command_type: 'join_party', character_ref: 'toll-clerk' };
    const town = await open('town');
    expect(await screen.findByText('Level 1 Magic-User')).toBeVisible();
    await town.user.click(screen.getByRole('button', { name: 'Add companion: Odo Pell' }));
    const dialog = await screen.findByRole('alertdialog', { name: "Show Odo Pell's true class?" });
    expect(dialog).toHaveTextContent(
      'The players will see that Odo Pell is a magic-user, not a normal human',
    );
    await town.user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(town.sent()).toEqual([]);
    await town.user.click(screen.getByRole('button', { name: 'Add companion: Odo Pell' }));
    await town.user.click(await screen.findByRole('button', { name: 'Show class' }));
    await waitFor(() => expect(town.sent()).toEqual([join]));
    town.unmount();
    const fight = await open('encounter');
    await fight.user.click(await screen.findByRole('button', { name: 'Join after encounter: Odo Pell' }));
    await fight.user.click(await screen.findByRole('button', { name: 'Show class' }));
    await waitFor(() =>
      expect(fight.sent()).toEqual([{ command_type: 'hold_until_encounter_ends', command: join }]),
    );
  });

  it('offers nobody twice', async () => {
    const waiting = peopleSnapshot({ stage: 'encounter' });
    if (!waiting.game?.referee) throw new Error('No referee state.');
    waiting.game.referee.held_commands = [{ command_type: 'join_party', character_ref: 'toll-clerk' }];
    const held = await openItem(/^Add a companion/, waiting);
    expect(screen.getByText('Odo Pell will join the party when the encounter ends.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Odo Pell/ })).not.toBeInTheDocument();
    held.unmount();
    const all = peopleSnapshot();
    if (!all.game?.referee) throw new Error('No referee state.');
    all.game.referee.joined_characters = { 'false-guard': MIREL, 'toll-clerk': 'character-0009' };
    await openItem(/^Add a companion/, all);
    expect(screen.getByText('Everyone who can join has joined.')).toBeVisible();
  });
});

describe('Reputation and ill will', () => {
  it('sends each change at once', async () => {
    const { user, sent } = await openItem(/^Reputation and ill will/);
    const choice = await screen.findByRole('radiogroup', { name: "Brenna's reputation" });
    expect(
      within(choice)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['0', '−1', '−2']);
    await user.click(within(choice).getByRole('radio', { name: '−1' }));
    await user.click(screen.getByRole('switch', { name: 'Ill will' }));
    expect(sent()).toEqual([
      { command_type: 'set_reputation', character_id: BRENNA, reputation: -1 },
      { command_type: 'set_hiring_ill_will', ill_will: true },
    ]);
  });
});

describe('What the referee gives a companion', () => {
  it('warns that the players don’t see it, and only for one the referee runs', async () => {
    const { user } = await openItem(/^Give a gem or jewellery/);
    await user.click(await screen.findByRole('combobox', { name: 'Member' }));
    await user.click(await screen.findByRole('option', { name: /^Hild/ }));
    expect(screen.queryByText(/The players see only/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Member' }));
    await user.click(await screen.findByRole('option', { name: /^Mirel/ }));
    expect(screen.getByRole('combobox', { name: 'Member' })).toHaveAccessibleDescription(
      'The players see only what Mirel wears and holds. If Mirel leaves, coins, treasure, and magic items stay with the party.',
    );
  });

  it('lists a companion with the hit points only the referee sees', async () => {
    const { user } = await openItem(/^Damage or heal a member/);
    await user.click(await screen.findByRole('combobox', { name: 'Member' }));
    expect(await screen.findByRole('option', { name: 'Mirel, 5 of 6 hit points' })).toBeVisible();
  });
});
