import type { GameState } from '@bxvtt/shared/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { commandResult, refereeApi, withCommands } from '../referee/testing/helpers';
import { MonsterRoster } from './RefereeTools';

/** The referee's roster for the fixture's goblins, with the morale ruling the referee state states for the group. */
function renderRoster(ruling: number | null, state: { fled?: boolean; fleeing?: boolean } = {}) {
  const api = refereeApi();
  const snapshot = withCommands(fixtureSnapshot('encounter', 'referee'), 'set_group_morale');
  const game = snapshot.game as GameState;
  const group = game.referee?.encounter?.groups[0];
  if (!group) throw new Error('The fixture has no goblins.');
  group.morale_ruling = ruling;
  group.fled = state.fled ?? false;
  group.fleeing = state.fleeing ?? false;
  api.sendCommand.mockResolvedValue(commandResult(snapshot));
  const rendered = renderWithTable(<MonsterRoster encounter={game.view.encounter ?? null} />, {
    snapshot,
    api,
  });
  return { ...rendered, api, snapshot, groupId: group.id };
}

describe("the referee's ruling on a group's morale", () => {
  it('shows a badge while a ruling stands and none when it does not', () => {
    const { unmount } = renderRoster(9);
    expect(screen.getByText('Morale 9')).toBeVisible();
    unmount();
    renderRoster(null);
    expect(screen.queryByText(/^Morale \d+$/)).toBeNull();
  });

  it('offers no ruling for a group that has escaped, and still offers one for a group that is running', () => {
    const { unmount } = renderRoster(null, { fled: true, fleeing: true });
    expect(screen.getByText('Escaped')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Morale: Goblins' })).toBeNull();
    unmount();
    renderRoster(null, { fleeing: true });
    expect(screen.getByText('Fleeing')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Morale: Goblins' })).toBeVisible();
  });

  it('sets a score from 2 to 12 and closes, and offers to clear a ruling only while one stands', async () => {
    const { user, api, groupId } = renderRoster(null);
    await user.click(screen.getByRole('button', { name: 'Morale: Goblins' }));
    // The button and the popover name the group, and the field inside keeps the short name.
    expect(await screen.findByRole('dialog', { name: 'Morale: Goblins' })).toBeVisible();
    const score = await screen.findByRole('spinbutton', { name: 'Morale' });
    expect(score).toHaveAttribute('aria-valuemin', '2');
    expect(score).toHaveAttribute('aria-valuemax', '12');
    expect(screen.queryByRole('button', { name: 'Clear ruling' })).toBeNull();
    // Nothing entered: the popover says the range and sends nothing.
    await user.click(screen.getByRole('button', { name: 'Set morale' }));
    expect(await screen.findByText('Enter 2 to 12.')).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.type(score, '2');
    await user.click(screen.getByRole('button', { name: 'Set morale' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'set_group_morale', group_id: groupId, score: 2 },
        expect.any(Number),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('spinbutton', { name: 'Morale' })).toBeNull());
  });

  it('sets the typed score when the referee presses Enter in the field', async () => {
    const { user, api, groupId } = renderRoster(null);
    await user.click(screen.getByRole('button', { name: 'Morale: Goblins' }));
    await user.type(await screen.findByRole('spinbutton', { name: 'Morale' }), '2{Enter}');
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'set_group_morale', group_id: groupId, score: 2 },
        expect.any(Number),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('spinbutton', { name: 'Morale' })).toBeNull());
  });

  it('steps the score, and sends nothing, when Enter lands on a step button', async () => {
    const { user, api } = renderRoster(4);
    await user.click(screen.getByRole('button', { name: 'Morale: Goblins' }));
    const score = await screen.findByRole('spinbutton', { name: 'Morale' });
    screen.getByRole('button', { name: 'Increase Morale' }).focus();
    await user.keyboard('{Enter}');
    expect(score).toHaveDisplayValue('5');
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('clears a ruling with a null score', async () => {
    const { user, api, groupId } = renderRoster(7);
    await user.click(screen.getByRole('button', { name: 'Morale: Goblins' }));
    expect(await screen.findByRole('spinbutton', { name: 'Morale' })).toHaveDisplayValue('7');
    await user.click(screen.getByRole('button', { name: 'Clear ruling' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'set_group_morale', group_id: groupId, score: null },
        expect.any(Number),
      ),
    );
  });

  it('shows bxapi’s refusal in the popover and keeps it open', async () => {
    const { user, api, snapshot } = renderRoster(null);
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        accepted: false,
        rejections: [{ code: 'encounter.group.unknown', params: { group: 'group-0001' } }],
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Morale: Goblins' }));
    await user.type(await screen.findByRole('spinbutton', { name: 'Morale' }), '9');
    await user.click(screen.getByRole('button', { name: 'Set morale' }));
    const popover = await screen.findByRole('dialog', { name: 'Morale: Goblins' });
    expect(await within(popover).findByText('That group is gone.')).toBeVisible();
  });
});
