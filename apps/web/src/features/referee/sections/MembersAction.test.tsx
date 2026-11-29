import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
});
