/** The play screen of a game with no referee, for one person alone and for friends. */
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePreferences } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { useMapFeedback } from '@/features/explore';
import { PlayShell } from './PlayShell';

/** The player's exploring game as one with no referee, with only the reader in it or with everyone at the table. */
function gameSnapshot(alone: boolean): Snapshot {
  const snapshot = fixtureSnapshot('exploring', 'player');
  const me = snapshot.user.id;
  snapshot.table = {
    ...snapshot.table,
    kind: 'no_referee',
    name: 'The Drowned Bell',
    created_by: me,
    members: snapshot.table.members
      .filter((member) => !alone || member.user_id === me)
      .map((member) => ({ ...member, role: 'player' as const })),
    settings: { ...snapshot.table.settings, party_control: 'anyone', caller_user_id: null },
  };
  if (alone) {
    snapshot.feed.entries = snapshot.feed.entries
      .filter((entry) => entry.kind === 'game')
      .map((entry) => ({ ...entry, user_id: me }));
  }
  return snapshot;
}

async function menuLabels(user: ReturnType<typeof renderWithTable>['user']) {
  await user.click(screen.getByRole('button', { name: 'Game menu' }));
  const items = await screen.findAllByRole('menuitem');
  return items.map((item) => item.querySelector('[data-menu-label]')?.textContent ?? item.textContent);
}

describe('a game with no referee, for one person alone', () => {
  it('names nobody, and has no message box, no tools for friends, and no caller', () => {
    renderWithTable(<PlayShell />, { snapshot: gameSnapshot(true) });
    expect(screen.queryByText('Yours')).toBeNull();
    expect(screen.queryByText(/caller|Anyone with a character/)).toBeNull();
    expect(screen.queryByRole('toolbar', { name: 'Map tools' })).toBeNull();
    expect(screen.queryByRole('group', { name: /in the game|at the table/ })).toBeNull();
    const column = screen.getByRole('complementary', { name: 'Room and story' });
    expect(within(column).queryByRole('textbox')).toBeNull();
    expect(within(column).queryByText('Sam')).toBeNull();
  });

  it('has a game menu with no way to leave but deleting the game', async () => {
    const { user } = renderWithTable(<PlayShell />, { snapshot: gameSnapshot(true) });
    const labels = (await menuLabels(user)).join(' | ');
    for (const label of ['Save game', 'Saves', 'Game rules', 'About', 'Home', 'Delete game'])
      expect(labels).toContain(label);
    for (const label of ['Leave game', 'Table', 'Seats', 'lobby', 'Command palette'])
      expect(labels).not.toContain(label);
  });

  it('says a refusal in the line beside the actions, which is on the page before it', () => {
    const { container } = renderWithTable(<PlayShell />, { snapshot: gameSnapshot(true) });
    const line = container.querySelector('[data-status-line]');
    expect(line).toHaveAttribute('data-empty');
    act(() => useMapFeedback.getState().say('A wall blocks the way west.'));
    expect(container.querySelector('[data-status-line]')).toBe(line);
    expect(line).toHaveTextContent('A wall blocks the way west.');
    expect(screen.getAllByText('A wall blocks the way west.')).toHaveLength(1);
  });

  it('brings the folded story back for the dice', async () => {
    const { user } = renderWithTable(<PlayShell />, {
      snapshot: gameSnapshot(true),
      preferences: { pageCollapsed: true },
    });
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Roll dice' }));
    expect(usePreferences.getState().pageCollapsed).toBe(false);
    expect(screen.getByRole('button', { name: 'Add a d6' })).toBeInTheDocument();
  });
});

describe('a game with no referee, for friends', () => {
  it('has names, a message box, and four tools that go away with a second press', async () => {
    const { user } = renderWithTable(<PlayShell />, { snapshot: gameSnapshot(false) });
    expect(screen.getByRole('textbox', { name: 'Message your friends' })).toBeInTheDocument();
    expect(screen.getAllByText('Yours').length).toBeGreaterThan(0);
    const tools = screen.getByRole('toolbar', { name: 'Map tools' });
    expect(within(tools).getAllByRole('button')).toHaveLength(4);
    const draw = within(tools).getByRole('button', { name: 'Draw' });
    await user.click(draw);
    expect(draw).toHaveAttribute('aria-pressed', 'true');
    await user.click(draw);
    expect(draw).toHaveAttribute('aria-pressed', 'false');
    const labels = (await menuLabels(user)).join(' | ');
    expect(labels).toContain('Leave game');
    expect(labels).toContain('Delete game');
  });
});
