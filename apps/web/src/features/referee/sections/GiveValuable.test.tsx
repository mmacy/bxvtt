import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { RefereePanel } from '../RefereePanel';
import { commandResult, refereeApi, withCommands } from '../testing/helpers';

async function openAction() {
  const api = refereeApi();
  const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), 'grant_valuable');
  api.sendCommand.mockResolvedValue(commandResult(snapshot));
  const rendered = renderWithTable(<RefereePanel />, { snapshot, api });
  await rendered.user.click(screen.getByRole('tab', { name: 'Quick actions' }));
  await rendered.user.click(screen.getByRole('button', { name: /Give a gem or jewellery/ }));
  return { ...rendered, api };
}

describe('Give a gem or jewellery', () => {
  it('sits in the Party group after Give or take an item', async () => {
    await openAction();
    const party = screen.getByRole('region', { name: 'Party' });
    const titles = [...party.querySelectorAll('h3 > button[aria-expanded]')].map((b) => b.textContent ?? '');
    const items = titles.findIndex((t) => t.startsWith('Give or take an item'));
    expect(titles[items + 1]).toMatch(/^Give a gem or jewellery/);
  });

  it('gives a gem with a rolled value and the usual weight, and never sends a phrase', async () => {
    const { user, api } = await openAction();
    expect(await screen.findByRole('radio', { name: 'Gem' })).toBeChecked();
    expect(screen.getByText('Leave it empty to name it by its kind.')).toBeVisible();
    expect(screen.queryByRole('spinbutton', { name: 'Value in gold pieces' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Give' }));
    expect(await screen.findByText('Choose a member.')).toBeVisible();
    await user.click(screen.getByRole('combobox', { name: 'Member' }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    await user.click(screen.getByRole('button', { name: 'Give' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'grant_valuable',
          character_id: 'character-0002',
          kind: 'gem',
          name: '',
          value_gp: null,
          weight_coins: null,
        },
        expect.any(Number),
      ),
    );
  });

  it('gives named jewellery at a set value and weight, within the schema’s limits', async () => {
    const { user, api } = await openAction();
    await user.click(await screen.findByRole('combobox', { name: 'Member' }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    await user.click(screen.getByRole('radio', { name: 'Jewellery' }));
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Silver torc');
    const [valueSet, weightSet] = screen.getAllByRole('radio', { name: 'Set' });
    if (!valueSet || !weightSet) throw new Error('The form has no Set segments.');
    await user.click(valueSet);
    await user.click(weightSet);
    const value = screen.getByRole('spinbutton', { name: 'Value in gold pieces' });
    expect(value).toHaveAttribute('aria-valuemin', '0');
    expect(value).toHaveAttribute('aria-valuemax', '1000000');
    const weight = screen.getByRole('spinbutton', { name: 'Weight in coins' });
    expect(weight).toHaveAttribute('aria-valuemax', '10000');
    // Set with nothing entered: the form states the range and sends nothing.
    await user.click(screen.getByRole('button', { name: 'Give' }));
    expect(await screen.findByText('Enter 0 to 1,000,000.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.type(value, '500');
    await user.type(weight, '10');
    await user.click(screen.getByRole('button', { name: 'Give' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'grant_valuable',
          character_id: 'character-0002',
          kind: 'jewellery',
          name: 'Silver torc',
          value_gp: 500,
          weight_coins: 10,
        },
        expect.any(Number),
      ),
    );
  });
});
