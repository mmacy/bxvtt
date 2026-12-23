/** The play screen of a game with no referee, for one person alone and for friends. */
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePreferences } from '@/app';
import { announceNotice } from '@/app/table/session';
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

  it('says once that the game changed first: in the line beside the actions, and as a notice where there is no line', async () => {
    const { container, unmount } = renderWithTable(<PlayShell />, { snapshot: gameSnapshot(true) });
    act(() => {
      useMapFeedback.getState().say('A wall blocks the way west.');
    });
    // The server's notice and the refused act both say it.
    act(() => announceNotice('table_changed', { noReferee: true }));
    act(() => announceNotice('table_changed', { noReferee: true }));
    const line = container.querySelector('[data-status-line]');
    expect(line).toHaveTextContent('The game changed before you acted.');
    expect(screen.getAllByText('The game changed before you acted.')).toHaveLength(1);
    // Something newer takes the line.
    act(() => useMapFeedback.getState().say('A wall blocks the way north.'));
    expect(line).toHaveTextContent('A wall blocks the way north.');
    unmount();
    // The town has the line too.
    const town = fixtureSnapshot('town', 'player');
    town.table = { ...town.table, kind: 'no_referee' };
    const inTown = renderWithTable(<PlayShell />, { snapshot: town });
    act(() => announceNotice('table_changed', { noReferee: true }));
    expect(inTown.container.querySelector('[data-status-line]')).toHaveTextContent(
      'The game changed before you acted.',
    );
    inTown.unmount();
    const over = gameSnapshot(true);
    if (!over.game) throw new Error('No game.');
    over.game = { ...over.game, mode: 'game_over' };
    renderWithTable(<PlayShell />, { snapshot: over });
    act(() => announceNotice('table_changed', { noReferee: true }));
    const notices = screen.getByRole('region', { name: 'Notifications' });
    expect(within(notices).getAllByRole('listitem')).toHaveLength(1);
    expect(within(notices).getByRole('listitem')).toHaveTextContent('The game changed before you acted.');
  });

  it('adds a pin at the party from the Map menu', async () => {
    const { user } = renderWithTable(<PlayShell />, { snapshot: gameSnapshot(true) });
    await user.click(await screen.findByRole('button', { name: 'Map' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Add a pin' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(/pin/i);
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
    // The tray takes focus from the menu, and gives it to the map when it closes.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a d4' })).toHaveFocus());
    const tray = screen.getByRole('region', { name: 'Dice tray' });
    await user.click(within(tray).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('application', { name: /^Dungeon map/ })).toHaveFocus();
  });
});

describe('a game with no referee, for friends', () => {
  it('has names, a message box, and four tools that go away with a second press', async () => {
    const { user } = renderWithTable(<PlayShell />, { snapshot: gameSnapshot(false) });
    expect(screen.getByRole('textbox', { name: 'Message your friends' })).toBeInTheDocument();
    expect(screen.getAllByText('You').length).toBeGreaterThan(0);
    expect(screen.queryByText('Yours')).toBeNull();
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
