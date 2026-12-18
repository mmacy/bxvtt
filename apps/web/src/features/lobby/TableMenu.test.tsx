import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMyCharacters, STORAGE_KEYS, usePreferences } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import type { MenuEntry } from '@/ui';
import { LobbyPage } from './LobbyPage';
import { tableMenuItems, type TableMenuActions } from './TableMenu';

function lobbyApi() {
  const api = createFakeApi();
  api.listAdventures.mockResolvedValue({ items: [] });
  api.listCharacters.mockResolvedValue({ items: [] });
  api.listSaves.mockResolvedValue({ items: [] });
  return api;
}

/** The labels of a menu's items, with `-` for each separator. */
function labels(items: MenuEntry[]): string[] {
  return items.map((item) => (item.type === 'separator' ? '-' : item.label));
}

function actions(): TableMenuActions {
  return {
    save: vi.fn(),
    openSaves: vi.fn(),
    openSettings: vi.fn(),
    openSeats: vi.fn(),
    copyInvite: vi.fn(),
    openRules: vi.fn(),
    openShortcuts: vi.fn(),
    openPalette: vi.fn(),
    openSoundMotion: vi.fn(),
    goHome: vi.fn(),
    returnToLobby: vi.fn(),
    exitItems: [{ label: 'Leave table' }, { label: 'Delete table' }],
  };
}

beforeEach(() => resetMyCharacters());

describe('tableMenuItems', () => {
  it('gives a referee every item on the play screen, and leaves out the ones the lobby has no use for', () => {
    expect(labels(tableMenuItems('play', true, actions()))).toEqual([
      'Save game',
      'Saves',
      '-',
      'Table settings',
      'Seats',
      'Copy invite link',
      '-',
      'Rules reference',
      'Keyboard shortcuts',
      'Command palette',
      'Sound and motion',
      '-',
      'Your tables',
      'Return to lobby',
      'Leave table',
      'Delete table',
    ]);
    expect(labels(tableMenuItems('lobby', true, actions()))).toEqual([
      'Saves',
      '-',
      'Table settings',
      'Copy invite link',
      '-',
      'Rules reference',
      'Keyboard shortcuts',
      'Command palette',
      'Sound and motion',
      '-',
      'Your tables',
      'Leave table',
      'Delete table',
    ]);
  });

  it("leaves a player's menu without the referee's items", () => {
    const player = { ...actions(), copyInvite: undefined, exitItems: [{ label: 'Leave table' }] };
    expect(labels(tableMenuItems('play', false, player))).toEqual([
      'Save game',
      'Saves',
      '-',
      'Table settings',
      '-',
      'Rules reference',
      'Keyboard shortcuts',
      'Command palette',
      'Sound and motion',
      '-',
      'Your tables',
      'Leave table',
    ]);
  });
});

describe('the lobby table menu', () => {
  it('opens the saves for a player, who has none yet', async () => {
    const { user } = renderWithTable(<LobbyPage />, {
      snapshot: fixtureSnapshot('lobby', 'player'),
      api: lobbyApi(),
    });
    await user.click(screen.getByRole('button', { name: 'Table menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Saves' }));
    // Only a referee continues a game from a save, so a player's dialog is titled for the list.
    const dialog = await screen.findByRole('dialog', { name: 'Saves' });
    expect(await within(dialog).findByText('No saves yet')).toBeInTheDocument();
    // Only a referee restores a save or starts a game, so the dialog doesn't tell a player to.
    expect(dialog).toHaveAccessibleDescription('Saved snapshots for this table, newest first.');
    expect(within(dialog).queryByText(/Start a game/)).toBeNull();
  });

  it('opens the read-only table settings for a player', async () => {
    const { user } = renderWithTable(<LobbyPage />, {
      snapshot: fixtureSnapshot('lobby', 'player'),
      api: lobbyApi(),
    });
    await user.click(screen.getByRole('button', { name: 'Table menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Table settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Table settings' });
    expect(dialog).toHaveAccessibleDescription('Only a referee can change these settings.');
  });

  it('sets sound and motion for this browser, each change at once', async () => {
    const { user } = renderWithTable(<LobbyPage />, {
      snapshot: fixtureSnapshot('lobby', 'referee'),
      api: lobbyApi(),
    });
    await user.click(screen.getByRole('button', { name: 'Table menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sound and motion' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sound and motion' });
    expect(dialog).toHaveAccessibleDescription('These settings apply in this browser.');
    const sound = within(dialog).getByRole('switch', { name: 'Play sounds' });
    expect(sound).toHaveAccessibleDescription(
      'Dice rolls, whispers to you, and level gains play a short sound.',
    );
    await user.click(sound);
    expect(usePreferences.getState().sound).toBe(true);
    const motion = within(dialog).getByRole('radiogroup', { name: 'Motion' });
    expect(motion).toHaveAccessibleDescription(
      'Reduce shows changes on the map and the battle board without animation.',
    );
    expect(within(motion).getByRole('radio', { name: 'Match system' })).toBeChecked();
    await user.click(within(motion).getByRole('radio', { name: 'Reduce' }));
    expect(usePreferences.getState().motion).toBe('reduce');
    // Both stay in this browser for the next visit.
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.preferences) ?? '{}')).toMatchObject({
      sound: true,
      motion: 'reduce',
    });
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Table menu' })).toHaveFocus();
  });
});
