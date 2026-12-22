import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { RefereePanel } from '../RefereePanel';
import { commandResult, refereeApi, withCommands } from '../testing/helpers';

async function open(name: RegExp, ...commands: string[]) {
  const api = refereeApi();
  const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), ...commands);
  api.sendCommand.mockResolvedValue(commandResult(snapshot));
  const rendered = renderWithTable(<RefereePanel />, { snapshot, api });
  await rendered.user.click(screen.getByRole('tab', { name: 'Quick actions' }));
  await rendered.user.click(screen.getByRole('button', { name }));
  return { ...rendered, api };
}

/** bxapi's 422 for dice it can't roll, or, with `ctx`, for dice that roll too high or too low. */
function diceProblem(
  command: string,
  field: string,
  ctx?: { highest: number; limit: number; minimum: number | null },
) {
  return new BxvttProblemError({
    type: 'about:blank',
    title: 'Unprocessable Entity',
    status: 422,
    code: 'validation_error',
    detail: 'The request failed validation. See `errors` for each field.',
    errors: [
      {
        path: [command, field],
        message: "Value error, invalid dice expression: 'abc'",
        ...(ctx === undefined
          ? { type: 'dice_invalid' as const }
          : { type: 'dice_out_of_range' as const, ctx }),
      },
    ],
  });
}

const UNREADABLE = "The game can't roll these dice. Write them as 2d6, 1d6+1, or 1d6x100.";

describe('Dice in coins', () => {
  it('offers the roll on giving only, and keeps the fixed form as it was', async () => {
    const { user } = await open(/Give or take coins/, 'grant_coins', 'remove_coins');
    expect(screen.getByRole('radio', { name: 'Fixed' })).toBeChecked();
    expect(await screen.findByRole('spinbutton', { name: 'Gold pieces' })).toBeVisible();
    await user.click(screen.getByRole('radio', { name: 'Take coins' }));
    expect(screen.queryByRole('radiogroup', { name: 'Amount' })).toBeNull();
  });

  it('rolls coins of the default kind, and sends the dice with the kind', async () => {
    const { user, api } = await open(/Give or take coins/, 'grant_coins', 'remove_coins');
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    const dice = await screen.findByRole('textbox', { name: 'Dice' });
    expect(dice).toHaveAttribute('placeholder', '1d6x100');
    expect(screen.getByRole('combobox', { name: 'Coin' })).toHaveTextContent('Gold');
    await user.click(screen.getByRole('combobox', { name: 'Coin' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([
      'Copper',
      'Silver',
      'Electrum',
      'Gold',
      'Platinum',
    ]);
    await user.click(screen.getByRole('option', { name: 'Silver' }));
    // No receiver chosen: the form says so and sends nothing.
    await user.type(dice, '1d6x100');
    await user.click(screen.getByRole('button', { name: 'Grant coins' }));
    expect(await screen.findByText('Choose a member.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(screen.getByRole('combobox', { name: 'Receiver' }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    await user.click(screen.getByRole('button', { name: 'Grant coins' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'grant_coins',
          character_id: 'character-0002',
          coins_dice: '1d6x100',
          denomination: 'sp',
        },
        expect.any(Number),
      ),
    );
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Dice' })).toHaveDisplayValue(''));
    expect(screen.getByRole('radio', { name: 'Roll' })).toBeChecked();
  });
});

describe('Dice in coins, receiver and empty field', () => {
  it('keeps the receiver when the amount switches between roll and fixed', async () => {
    const { user } = await open(/Give or take coins/, 'grant_coins', 'remove_coins');
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await user.click(await screen.findByRole('combobox', { name: 'Receiver' }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    await user.click(screen.getByRole('radio', { name: 'Fixed' }));
    expect(await screen.findByRole('combobox', { name: 'Receiver' })).toHaveTextContent('Wren');
    await user.click(screen.getByRole('combobox', { name: 'Receiver' }));
    await user.click(await screen.findByRole('option', { name: /^Brenna/ }));
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    expect(await screen.findByRole('combobox', { name: 'Receiver' })).toHaveTextContent('Brenna');
  });

  it('asks for dice when the field is empty, and sends nothing', async () => {
    const { user, api } = await open(/Give or take coins/, 'grant_coins', 'remove_coins');
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await user.click(await screen.findByRole('combobox', { name: 'Receiver' }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    await user.type(screen.getByRole('textbox', { name: 'Dice' }), '   ');
    await user.click(screen.getByRole('button', { name: 'Grant coins' }));
    expect(await screen.findByText('Enter a value.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
  });
});

describe('Dice that bxapi refuses', () => {
  it('shows the refusal on the dice field, in place of the outcome, and clears it with a change', async () => {
    const { user, api } = await open(/Give or take coins/, 'grant_coins', 'remove_coins');
    api.sendCommand.mockRejectedValueOnce(diceProblem('grant_coins', 'coins_dice'));
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await user.click(await screen.findByRole('combobox', { name: 'Receiver' }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    await user.type(screen.getByRole('textbox', { name: 'Dice' }), '1d6 x 100');
    await user.click(screen.getByRole('button', { name: 'Grant coins' }));
    expect(await screen.findByText(UNREADABLE)).toBeVisible();
    expect(screen.queryByText(/Check what you entered/)).toBeNull();
    // It goes when the referee changes the dice.
    await user.clear(screen.getByRole('textbox', { name: 'Dice' }));
    expect(screen.queryByText(UNREADABLE)).toBeNull();
  });

  it('keeps the alert for a refusal that names another field', async () => {
    const { user, api } = await open(/Give or take coins/, 'grant_coins', 'remove_coins');
    api.sendCommand.mockRejectedValueOnce(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Unprocessable Entity',
        status: 422,
        code: 'validation_error',
        detail: 'The request failed validation. See `errors` for each field.',
        errors: [{ path: ['grant_coins', 'denomination'], message: 'Input should be a coin.' }],
      }),
    );
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await user.click(await screen.findByRole('combobox', { name: 'Receiver' }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    await user.type(screen.getByRole('textbox', { name: 'Dice' }), '1d6');
    await user.click(screen.getByRole('button', { name: 'Grant coins' }));
    expect(await screen.findByText(/Check what you entered/)).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Dice' })).not.toHaveAccessibleDescription();
  });
});

describe('Dice in time', () => {
  it('asks for dice when the field is empty, and sends nothing', async () => {
    const { user, api } = await open(/Advance time/, 'advance_time');
    await user.click(screen.getByText('Custom amount'));
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await user.click(await screen.findByRole('combobox', { name: 'Unit' }));
    await user.click(await screen.findByRole('option', { name: /^Turns/ }));
    await user.click(screen.getByRole('button', { name: 'Advance' }));
    expect(await screen.findByText('Enter a value.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('rolls how long the clock advances, with the unit', async () => {
    const { user, api } = await open(/Advance time/, 'advance_time');
    await user.click(screen.getByText('Custom amount'));
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    const dice = await screen.findByRole('textbox', { name: 'Dice' });
    expect(dice).toHaveAttribute('placeholder', '1d4');
    await user.type(dice, '1d4');
    // The unit has no default, so the form asks for one.
    await user.click(screen.getByRole('button', { name: 'Advance' }));
    expect(await screen.findByText('Choose one.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(screen.getByRole('combobox', { name: 'Unit' }));
    await user.click(await screen.findByRole('option', { name: /^Turns/ }));
    await user.click(screen.getByRole('button', { name: 'Advance' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'advance_time', n_dice: '1d4', unit: 'turn' },
        expect.any(Number),
      ),
    );
  });

  it('keeps the fixed custom amount as it was, without the dice field', async () => {
    const { user } = await open(/Advance time/, 'advance_time');
    await user.click(screen.getByText('Custom amount'));
    const form = await screen.findByRole('form', { name: 'Advance time' });
    expect(within(form).queryByRole('textbox', { name: 'Dice' })).toBeNull();
    expect(within(form).getByRole('spinbutton', { name: 'How many' })).toBeVisible();
  });
});

describe('Dice that roll too high or too low', () => {
  it('gives the numbers for time, and forgets them with another unit', async () => {
    const { user, api } = await open(/Advance time/, 'advance_time');
    api.sendCommand.mockRejectedValueOnce(
      diceProblem('advance_time', 'n_dice', { highest: 101, limit: 100, minimum: 1 }),
    );
    await user.click(screen.getByText('Custom amount'));
    await user.click(screen.getByRole('radio', { name: 'Roll' }));
    await user.type(await screen.findByRole('textbox', { name: 'Dice' }), '1d101');
    await user.click(screen.getByRole('combobox', { name: 'Unit' }));
    await user.click(await screen.findByRole('option', { name: /^Turns/ }));
    const advance = screen.getByRole('button', { name: 'Advance' });
    await user.click(advance);
    const sentence = 'These dice can roll 101, and the limit is 100.';
    expect(await screen.findByRole('alert')).toHaveTextContent(sentence);
    expect(screen.getByRole('textbox', { name: 'Dice' })).toHaveAccessibleDescription(sentence);
    expect(advance).toHaveFocus();
    await user.click(screen.getByRole('combobox', { name: 'Unit' }));
    await user.click(await screen.findByRole('option', { name: /^Rounds/ }));
    expect(screen.queryByText(sentence)).toBeNull();
  });

  it('shows it on the field of a roll', async () => {
    const { user, api } = await open(/^Roll dice/, 'roll_dice');
    api.sendCommand.mockRejectedValueOnce(diceProblem('roll_dice', 'expression'));
    const dice = screen.getByRole('textbox', { name: 'Dice' });
    await user.clear(dice);
    await user.type(dice, 'abc');
    await user.click(screen.getByRole('button', { name: 'Roll' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(UNREADABLE);
    expect(dice).toHaveAccessibleDescription(UNREADABLE);
    expect(screen.queryByText(/Check what you entered/)).toBeNull();
  });
});
