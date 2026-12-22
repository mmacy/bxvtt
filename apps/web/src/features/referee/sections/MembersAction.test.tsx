import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { resetMyCharacters } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { RefereePanel } from '../RefereePanel';
import { refereeApi } from '../testing/helpers';

describe('the Add member form', () => {
  it('gives the reason the Add to party button gives when a battle makes adding illegal', async () => {
    const { user } = renderWithTable(<RefereePanel />, {
      snapshot: fixtureSnapshot('battle', 'referee'),
      api: refereeApi(),
    });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    await user.click(screen.getByRole('button', { name: /Add or remove a member/ }));
    const reasons = await screen.findAllByText("You can't add a party member during a battle.");
    expect(reasons.length).toBeGreaterThan(0);
    expect(screen.queryByText(/only in town or while exploring/)).not.toBeInTheDocument();
  });

  it('adds nobody when the referee has no stored characters, and says why', async () => {
    resetMyCharacters();
    const api = refereeApi();
    api.listCharacters.mockResolvedValue({ items: [] });
    const { user } = renderWithTable(<RefereePanel />, { snapshot: fixtureSnapshot('town', 'referee'), api });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    await user.click(screen.getByRole('button', { name: /Add or remove a member/ }));
    const form = await screen.findByRole('form', { name: 'Add a party member' });
    await waitFor(() =>
      expect(within(form).getByRole('button', { name: 'Add member' })).toHaveAccessibleDescription(
        'You have no characters to add.',
      ),
    );
    expect(form).not.toHaveTextContent('hit points');
    expect(within(form).queryByRole('button', { name: 'Edit sheet' })).not.toBeInTheDocument();
  });
});
