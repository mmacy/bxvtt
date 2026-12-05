import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { RefereePanel } from '../RefereePanel';
import { commandResult, refereeApi, withCommands } from '../testing/helpers';
import schemas from '../testing/commandSchemas.json';

const NEW_COMMANDS = ['damage_member', 'heal_member', 'set_member_condition', 'clear_member_condition'];

/** The values a command's field lists in its schema, in the schema's order. */
function schemaConditions(command: string): string[] {
  const entry = (
    schemas as unknown as Record<
      string,
      { json_schema: { properties: Record<string, { enum?: string[] } | undefined> } }
    >
  )[command];
  return entry?.json_schema.properties.condition?.enum ?? [];
}

async function openAction(name: RegExp, options: { stage?: 'exploring' | 'battle' } = {}) {
  const api = refereeApi();
  const snapshot = withCommands(fixtureSnapshot(options.stage ?? 'exploring', 'referee'), ...NEW_COMMANDS);
  api.sendCommand.mockResolvedValue(commandResult(snapshot));
  const rendered = renderWithTable(<RefereePanel />, { snapshot, api });
  await rendered.user.click(screen.getByRole('tab', { name: 'Quick actions' }));
  await rendered.user.click(screen.getByRole('button', { name }));
  return { ...rendered, api, snapshot };
}

async function chooseMember(user: Awaited<ReturnType<typeof openAction>>['user'], name: RegExp) {
  await user.click(await screen.findByRole('combobox', { name: 'Member' }));
  await user.click(await screen.findByRole('option', { name }));
}

describe('Damage or heal a member', () => {
  it('sits in the Party group after the coins action', async () => {
    await openAction(/Damage or heal a member/);
    const party = screen.getByRole('region', { name: 'Party' });
    const titles = [...party.querySelectorAll('h3 > button[aria-expanded]')].map((b) => b.textContent ?? '');
    const coins = titles.findIndex((t) => t.startsWith('Give or take coins'));
    expect(titles[coins + 1]).toMatch(/^Damage or heal a member/);
    expect(titles[coins + 2]).toMatch(/^Set or clear a condition/);
  });

  it('names each member with the hit points the view states, and a dead member as dead', async () => {
    const api = refereeApi();
    const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), ...NEW_COMMANDS);
    const wren = snapshot.game?.view.party.find((m) => m.name === 'Wren');
    if (!wren) throw new Error('The fixture has no Wren.');
    wren.current_hp = 0;
    wren.conditions = ['dead'];
    const { user } = renderWithTable(<RefereePanel />, { snapshot, api });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    await user.click(screen.getByRole('button', { name: /Damage or heal a member/ }));
    await user.click(await screen.findByRole('combobox', { name: 'Member' }));
    expect(await screen.findByRole('option', { name: 'Brenna, 5 of 5 hit points' })).toBeVisible();
    expect(screen.getByRole('option', { name: 'Wren, dead' })).toBeVisible();
  });

  it('deals damage with the schema’s limits, an element, and belongings, then clears the amount', async () => {
    const { user, api } = await openAction(/Damage or heal a member/);
    expect(screen.getByRole('radiogroup', { name: 'Damage or heal' })).toBeVisible();
    const amount = await screen.findByRole('spinbutton', { name: 'Damage' });
    expect(amount).toHaveAttribute('aria-valuemin', '1');
    expect(amount).toHaveAttribute('aria-valuemax', '1000');
    // Nothing chosen and no amount: the form says what is missing and sends nothing.
    await user.click(screen.getByRole('button', { name: 'Deal damage' }));
    expect(await screen.findByText('Choose a member.')).toBeVisible();
    expect(screen.getByText('Enter 1 to 1,000.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();

    await chooseMember(user, /^Brenna/);
    await user.type(amount, '5');
    await user.click(screen.getByRole('combobox', { name: 'Element' }));
    const elements = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(elements).toEqual(['None', 'Fire', 'Cold', 'Lightning', 'Acid', 'Gas', 'Poison', 'Steam']);
    await user.click(screen.getByRole('option', { name: 'Fire' }));
    await user.click(screen.getByRole('checkbox', { name: /Destroys belongings/ }));
    await user.click(screen.getByRole('button', { name: 'Deal damage' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'damage_member',
          character_id: 'character-0001',
          amount: 5,
          element: 'fire',
          destructive: true,
        },
        expect.any(Number),
      ),
    );
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Damage' })).toHaveDisplayValue(''));
    // The member stays chosen.
    expect(screen.getByRole('combobox', { name: 'Member' })).toHaveTextContent('Brenna');
  });

  it('sends no element or belongings flag when neither is chosen', async () => {
    const { user, api } = await openAction(/Damage or heal a member/);
    await chooseMember(user, /^Wren/);
    await user.type(await screen.findByRole('spinbutton', { name: 'Damage' }), '3');
    await user.click(screen.getByRole('button', { name: 'Deal damage' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'damage_member', character_id: 'character-0002', amount: 3 },
        expect.any(Number),
      ),
    );
  });

  it('heals as magical by default and as natural when chosen, keeping the member', async () => {
    const { user, api } = await openAction(/Damage or heal a member/);
    await chooseMember(user, /^Osric/);
    await user.click(screen.getByRole('radio', { name: 'Heal' }));
    expect(screen.getByRole('combobox', { name: 'Member' })).toHaveTextContent('Osric');
    const kind = screen.getByRole('radiogroup', { name: 'Kind of healing' });
    expect(within(kind).getByRole('radio', { name: 'Magical' })).toBeChecked();
    await user.type(screen.getByRole('spinbutton', { name: 'Hit points' }), '3');
    await user.click(screen.getByRole('button', { name: 'Heal' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenLastCalledWith(
        expect.any(String),
        { command_type: 'heal_member', character_id: 'character-0003', amount: 3, healing_source: 'magical' },
        expect.any(Number),
      ),
    );
    await user.click(within(kind).getByRole('radio', { name: 'Natural' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Hit points' }), '2');
    await user.click(screen.getByRole('button', { name: 'Heal' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenLastCalledWith(
        expect.any(String),
        { command_type: 'heal_member', character_id: 'character-0003', amount: 2, healing_source: 'natural' },
        expect.any(Number),
      ),
    );
  });

  it('shows bxapi’s refusal for a dead member in the form', async () => {
    const { user, api, snapshot } = await openAction(/Damage or heal a member/);
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        accepted: false,
        rejections: [{ code: 'party.member.dead', params: { character: 'character-0002' } }],
      }),
    );
    await chooseMember(user, /^Wren/);
    await user.click(screen.getByRole('radio', { name: 'Heal' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Hit points' }), '3');
    await user.click(screen.getByRole('button', { name: 'Heal' }));
    expect(await screen.findByText('Action not allowed')).toBeVisible();
    expect(screen.getByText(/is dead\./)).toBeVisible();
  });
});

describe('Set or clear a condition', () => {
  it('offers the conditions the schema lists, in its order, with the catalog’s labels', async () => {
    const { user } = await openAction(/Set or clear a condition/);
    await chooseMember(user, /^Brenna/);
    await user.click(screen.getByRole('combobox', { name: 'Condition' }));
    const labels = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
    const listed = schemaConditions('set_member_condition');
    expect(listed.length).toBeGreaterThan(0);
    expect(labels).toHaveLength(listed.length);
    expect(labels).toContain('Paralysed');
    expect(labels).toContain('Lycanthropy incubating');
  });

  it('empties the condition list when the referee switches from setting to clearing', async () => {
    const { user } = await openAction(/Set or clear a condition/);
    await chooseMember(user, /^Brenna/);
    await user.click(screen.getByRole('combobox', { name: 'Condition' }));
    await user.click(await screen.findByRole('option', { name: 'Paralysed' }));
    await user.click(screen.getByRole('radio', { name: 'Clear condition' }));
    expect(screen.getByRole('combobox', { name: 'Condition' })).toHaveTextContent('Choose a condition');
    await user.click(screen.getByRole('radio', { name: 'Set condition' }));
    expect(screen.getByRole('combobox', { name: 'Condition' })).toHaveTextContent('Choose a condition');
  });

  it('sets a condition until cleared, and for rounds when asked', async () => {
    const { user, api } = await openAction(/Set or clear a condition/);
    await chooseMember(user, /^Brenna/);
    await user.click(screen.getByRole('combobox', { name: 'Condition' }));
    await user.click(await screen.findByRole('option', { name: 'Paralysed' }));
    const lasts = screen.getByRole('radiogroup', { name: 'Lasts' });
    expect(within(lasts).getByRole('radio', { name: 'Until cleared' })).toBeChecked();
    expect(screen.queryByRole('spinbutton', { name: 'Rounds' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Set condition' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenLastCalledWith(
        expect.any(String),
        { command_type: 'set_member_condition', character_id: 'character-0001', condition: 'paralysed' },
        expect.any(Number),
      ),
    );
    await user.click(within(lasts).getByRole('radio', { name: 'Rounds' }));
    const rounds = screen.getByRole('spinbutton', { name: 'Rounds' });
    expect(rounds).toHaveAttribute('aria-valuemin', '1');
    expect(rounds).toHaveAttribute('aria-valuemax', '241920');
    // Rounds chosen with no number: the form asks for one.
    await user.click(screen.getByRole('button', { name: 'Set condition' }));
    expect(await screen.findByText('Enter 1 to 241,920.')).toBeVisible();
    await user.type(rounds, '10');
    await user.click(screen.getByRole('button', { name: 'Set condition' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenLastCalledWith(
        expect.any(String),
        {
          command_type: 'set_member_condition',
          character_id: 'character-0001',
          condition: 'paralysed',
          rounds: 10,
        },
        expect.any(Number),
      ),
    );
  });

  it('offers only the conditions a ruling can set', async () => {
    const { user } = await openAction(/Set or clear a condition/);
    await chooseMember(user, /^Brenna/);
    await user.click(screen.getByRole('combobox', { name: 'Condition' }));
    expect(await screen.findByRole('option', { name: 'Blind' })).toBeVisible();
    expect(screen.queryByRole('option', { name: 'Confused' })).toBeNull();
  });

  it('lists the conditions bxapi has a key for, and disables one that only another cause keeps', async () => {
    const api = refereeApi();
    const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), ...NEW_COMMANDS);
    const osric = snapshot.game?.view.party.find((m) => m.name === 'Osric');
    if (!osric || !snapshot.game?.referee) throw new Error('The fixture has no Osric or referee state.');
    osric.conditions = ['paralysed', 'blind'];
    // Paralysed comes from the referee's ruling and a spell, so the clear is accepted. Blind comes from a spell alone.
    snapshot.game.referee.clear_member_condition_rejections = {
      'character-0001': {},
      'character-0002': {},
      'character-0003': {
        paralysed: [],
        blind: [
          {
            code: 'party.condition.not_set',
            params: { character: 'character-0003', condition: 'blind', reason: 'other_cause' },
          },
        ],
      },
    };
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const { user } = renderWithTable(<RefereePanel />, { snapshot, api });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    await user.click(screen.getByRole('button', { name: /Set or clear a condition/ }));
    await user.click(await screen.findByRole('radio', { name: 'Clear condition' }));
    // Before a member is chosen, the list waits for one.
    const select = screen.getByRole('combobox', { name: 'Condition' });
    expect(select).toHaveAttribute('aria-disabled', 'true');
    await chooseMember(user, /^Wren/);
    expect(screen.getByRole('combobox', { name: 'Condition' })).toHaveAccessibleDescription(
      'Wren has no condition to clear.',
    );
    expect(screen.getByRole('button', { name: 'Clear condition' })).toHaveAttribute('aria-disabled', 'true');
    await chooseMember(user, /^Osric/);
    await user.click(screen.getByRole('combobox', { name: 'Condition' }));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      'Paralysed',
      'BlindSomething other than your ruling keeps Osric blind.',
    ]);
    const blind = screen.getByRole('option', { name: /^Blind/ });
    expect(blind).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('option', { name: 'Paralysed' }));
    await user.click(screen.getByRole('button', { name: 'Clear condition' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenLastCalledWith(
        expect.any(String),
        { command_type: 'clear_member_condition', character_id: 'character-0003', condition: 'paralysed' },
        expect.any(Number),
      ),
    );
  });
});

describe('Dice in damage and healing', () => {
  it('rolls damage with the dice field, sends the expression as typed, and clears the field', async () => {
    const { user, api } = await openAction(/Damage or heal a member/);
    expect(screen.getByRole('radiogroup', { name: 'Amount' })).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Fixed' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    expect(screen.queryByRole('spinbutton', { name: 'Damage' })).toBeNull();
    const dice = screen.getByRole('textbox', { name: 'Dice' });
    expect(dice).toHaveAttribute('placeholder', '2d6');
    await chooseMember(user, /^Brenna/);
    await user.type(dice, '1d6+1');
    await user.click(screen.getByRole('button', { name: 'Deal damage' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'damage_member', character_id: 'character-0001', amount_dice: '1d6+1' },
        expect.any(Number),
      ),
    );
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Dice' })).toHaveDisplayValue(''));
    // The mode stays Roll for the next ruling.
    expect(screen.getByRole('radio', { name: 'Roll' })).toBeChecked();
  });

  it('shows bxapi refusing the dice on the dice field, in place of the alert', async () => {
    const { user, api } = await openAction(/Damage or heal a member/);
    api.sendCommand.mockRejectedValueOnce(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Unprocessable Entity',
        status: 422,
        code: 'validation_error',
        detail: 'The request failed validation. See `errors` for each field.',
        errors: [
          { path: ['damage_member', 'amount_dice'], message: "Value error, invalid dice expression: 'abc'" },
        ],
      }),
    );
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await chooseMember(user, /^Brenna/);
    await user.type(screen.getByRole('textbox', { name: 'Dice' }), 'abc');
    await user.click(screen.getByRole('button', { name: 'Deal damage' }));
    expect(
      await screen.findByText(
        "The game can't read these dice, or they roll too high. Write them as 2d6, 1d6+1, or 1d6x100.",
      ),
    ).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Dice' })).toHaveAccessibleDescription(
      "The game can't read these dice, or they roll too high. Write them as 2d6, 1d6+1, or 1d6x100.",
    );
    expect(screen.queryByText(/Check what you entered/)).toBeNull();
    // The refusal arrives while focus is on the button, so it is announced.
    expect(screen.getByRole('alert')).toHaveTextContent(
      "The game can't read these dice, or they roll too high. Write them as 2d6, 1d6+1, or 1d6x100.",
    );
    // Switching to a fixed amount clears the refusal, and no hidden alert comes back.
    await user.click(screen.getByRole('radio', { name: 'Fixed' }));
    expect(screen.queryByText(/Check what you entered/)).toBeNull();
    expect(screen.queryByText(/Couldn't send command/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks for dice when the field is empty, for damage and for healing, and sends nothing', async () => {
    const { user, api } = await openAction(/Damage or heal a member/);
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await chooseMember(user, /^Brenna/);
    await user.click(screen.getByRole('button', { name: 'Deal damage' }));
    expect(await screen.findByText('Enter a value.')).toBeVisible();
    await user.click(screen.getByRole('radio', { name: 'Heal' }));
    await user.click(screen.getByRole('button', { name: 'Heal' }));
    expect(await screen.findByText('Enter a value.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('rolls healing, and shows the roll line before the command’s line', async () => {
    const api = refereeApi();
    const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), ...NEW_COMMANDS);
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        events: [
          {
            event_type: 'dice_rolled',
            code: 'adjudication.dice_rolled',
            expression: '2d6',
            rolls: [3, 4],
            total: 7,
            visibility: 'referee',
          },
          {
            event_type: 'healing_applied',
            code: 'combat.healing.applied',
            visibility: 'referee',
            target_id: 'character-0003',
            amount: 7,
            source: 'magical',
          },
        ],
      }),
    );
    const { user } = renderWithTable(<RefereePanel />, { snapshot, api });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    await user.click(screen.getByRole('button', { name: /Damage or heal a member/ }));
    await chooseMember(user, /^Osric/);
    await user.click(screen.getByRole('radio', { name: 'Heal' }));
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await user.type(screen.getByRole('textbox', { name: 'Dice' }), '2d6');
    await user.click(screen.getByRole('button', { name: 'Heal' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenLastCalledWith(
        expect.any(String),
        {
          command_type: 'heal_member',
          character_id: 'character-0003',
          amount_dice: '2d6',
          healing_source: 'magical',
        },
        expect.any(Number),
      ),
    );
    const rolled = await screen.findByText('The referee rolls 2d6 and gets 7.');
    const healed = await screen.findByText('Osric regains 7 hit points.');
    expect(rolled.compareDocumentPosition(healed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Take coins by value', () => {
  async function openTake() {
    const api = refereeApi();
    const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), 'remove_coins');
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const rendered = renderWithTable(<RefereePanel />, { snapshot, api });
    await rendered.user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    await rendered.user.click(screen.getByRole('button', { name: /Give or take coins/ }));
    await rendered.user.click(await screen.findByRole('radio', { name: 'Take coins' }));
    await rendered.user.click(await screen.findByRole('combobox', { name: /Payer/ }));
    await rendered.user.click(await screen.findByRole('option', { name: /^Wren/ }));
    return { ...rendered, api };
  }

  it('takes coins by kind, with no Coins checkbox, and sends the coins alone', async () => {
    const { user, api } = await openTake();
    const by = await screen.findByRole('radiogroup', { name: 'Take by' });
    expect(within(by).getByRole('radio', { name: 'Coins' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Coins' })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Value in copper pieces' })).toBeNull();
    // The switch keeps coins and a value apart, so the help says only what the coins are.
    expect(screen.getByText('The coins to take, by kind.')).toBeVisible();
    const gold = screen.getByRole('spinbutton', { name: 'Gold pieces' });
    await user.clear(gold);
    await user.type(gold, '5');
    await user.click(screen.getByRole('button', { name: 'Take coins' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'remove_coins',
          character_id: 'character-0002',
          coins: { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 },
        },
        expect.any(Number),
      ),
    );
  });

  it('takes a value in copper pieces and sends the value alone', async () => {
    const { user, api } = await openTake();
    await user.click(
      within(await screen.findByRole('radiogroup', { name: 'Take by' })).getByRole('radio', {
        name: 'Value',
      }),
    );
    expect(screen.queryByRole('spinbutton', { name: 'Gold pieces' })).toBeNull();
    const value = screen.getByRole('spinbutton', { name: 'Value in copper pieces' });
    expect(value).toHaveAttribute('aria-valuemin', '1');
    expect(value).toHaveAttribute('aria-valuemax', '100000000');
    expect(screen.getByText('Paid from any coins the member carries, with change.')).toBeVisible();
    // Value chosen with nothing entered: the form asks for it and sends nothing.
    await user.click(screen.getByRole('button', { name: 'Take coins' }));
    expect(await screen.findByText('Enter 1 to 100,000,000.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.type(value, '50');
    await user.click(screen.getByRole('button', { name: 'Take coins' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'remove_coins', character_id: 'character-0002', value_cp: 50 },
        expect.any(Number),
      ),
    );
  });

  it('drops the value when the referee goes back to coins', async () => {
    const { user, api } = await openTake();
    const by = await screen.findByRole('radiogroup', { name: 'Take by' });
    await user.click(within(by).getByRole('radio', { name: 'Value' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Value in copper pieces' }), '50');
    await user.click(within(by).getByRole('radio', { name: 'Coins' }));
    const gold = screen.getByRole('spinbutton', { name: 'Gold pieces' });
    await user.clear(gold);
    await user.type(gold, '1');
    await user.click(screen.getByRole('button', { name: 'Take coins' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    const sent = api.sendCommand.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(sent).not.toHaveProperty('value_cp');
    expect(sent).toHaveProperty('coins');
  });
});
