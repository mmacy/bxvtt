import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatShortcut, SiteInfo, useIsReferee, useNoReferee, useTableDetail, useTableUi } from '@/app';
import { Dialog, type MenuEntry } from '@/ui';
import { adventurePath } from '@/features/adventures/paths';
import { useAdventure } from '@/features/party/useAdventure';
import { SoundMotionDialog } from '@/features/home';
import { copyInviteLink } from './InvitePanel';
import { useTableExit } from './TableExit';

/** Where the table menu shows: the lobby before a game, or the play screen during one. */
export type TableMenuPlace = 'lobby' | 'play';

/** What each table menu item does. The play screen alone supplies `save` and `returnToLobby`. */
export interface TableMenuActions {
  save?: () => void;
  openSaves: () => void;
  openSettings: () => void;
  openSeats: () => void;
  /** Copies the invite link, or `undefined` when this user has no invite code. The server sends it to referees only. */
  copyInvite?: () => void;
  openRules: () => void;
  openShortcuts: () => void;
  openPalette: () => void;
  openSoundMotion: () => void;
  goHome: () => void;
  returnToLobby?: () => void;
  /** "Leave table" and, for a referee, "Delete table", from `useTableExit`. */
  exitItems: MenuEntry[];
}

/**
 * The table menu's items, in the same order in the lobby and on the play screen. An item that doesn't apply in a
 * place, or to a player, is left out rather than shown disabled: the lobby has no game to save, no seats, and no
 * lobby to return to.
 *
 * @param place - Where the menu shows.
 * @param referee - Whether this user is a referee.
 * @param actions - What each item does.
 */
export function tableMenuItems(
  place: TableMenuPlace,
  referee: boolean,
  actions: TableMenuActions,
): MenuEntry[] {
  const play = place === 'play';
  const { save, copyInvite, returnToLobby } = actions;
  const items: (MenuEntry | false | undefined)[] = [
    play &&
      save !== undefined && {
        label: 'Save game',
        icon: 'save',
        shortcut: formatShortcut('mod+s'),
        onSelect: save,
      },
    { label: 'Saves', icon: 'download', onSelect: actions.openSaves },
    { type: 'separator' },
    { label: 'Table settings', icon: 'settings', onSelect: actions.openSettings },
    play && referee && { label: 'Seats', icon: 'users', onSelect: actions.openSeats },
    referee && copyInvite !== undefined && { label: 'Copy invite link', icon: 'link', onSelect: copyInvite },
    { type: 'separator' },
    { label: 'Rules reference', icon: 'book', shortcut: formatShortcut('b'), onSelect: actions.openRules },
    {
      label: 'Keyboard shortcuts',
      icon: 'command',
      shortcut: formatShortcut('?'),
      onSelect: actions.openShortcuts,
    },
    {
      label: 'Command palette',
      icon: 'search',
      shortcut: formatShortcut('mod+k'),
      onSelect: actions.openPalette,
    },
    { label: 'Sound and motion', icon: 'sound', onSelect: actions.openSoundMotion },
    { type: 'separator' },
    { label: 'Home', icon: 'home', onSelect: actions.goHome },
    play &&
      referee &&
      returnToLobby !== undefined && {
        label: 'Return to lobby',
        icon: 'undo',
        danger: true,
        onSelect: returnToLobby,
      },
    ...actions.exitItems,
  ];
  return items.filter((item): item is MenuEntry => item !== false && item !== undefined);
}

/** What each item of the game menu does, at a game with no referee. */
export interface GameMenuActions {
  save: () => void;
  openSaves: () => void;
  /** Opens the invite link. */
  invite: () => void;
  openAdventure?: () => void;
  openGameRules: () => void;
  openRules: () => void;
  openShortcuts: () => void;
  openSoundMotion: () => void;
  openAbout: () => void;
  goHome: () => void;
  /** "Leave game" or "Delete game", from `useTableExit`. */
  exitItems: MenuEntry[];
}

/** The items of the game menu, at a game with no referee. Nothing in it belongs to one role, because there is none. */
export function gameMenuItems(actions: GameMenuActions): MenuEntry[] {
  return [
    { label: 'Save game', icon: 'save', shortcut: formatShortcut('mod+s'), onSelect: actions.save },
    { label: 'Saves', icon: 'download', onSelect: actions.openSaves },
    { type: 'separator' },
    { label: 'Invite friends', icon: 'link', onSelect: actions.invite },
    ...(actions.openAdventure
      ? [{ label: 'Adventure page', icon: 'adventure' as const, onSelect: actions.openAdventure }]
      : []),
    { label: 'Game rules', icon: 'settings', onSelect: actions.openGameRules },
    { type: 'separator' },
    { label: 'Rules reference', icon: 'book', shortcut: formatShortcut('b'), onSelect: actions.openRules },
    {
      label: 'Keyboard shortcuts',
      icon: 'command',
      shortcut: formatShortcut('?'),
      onSelect: actions.openShortcuts,
    },
    { label: 'Sound and motion', icon: 'sound', onSelect: actions.openSoundMotion },
    { label: 'About', icon: 'info', onSelect: actions.openAbout },
    { type: 'separator' },
    { label: 'Home', icon: 'home', onSelect: actions.goHome },
    ...actions.exitItems,
  ];
}

/**
 * The table menu for the lobby or the play screen: its items, and the dialogs its items open that the page doesn't
 * already render. The lobby and the play screen render the saves, table settings, and seats dialogs themselves.
 *
 * @param place - Where the menu shows.
 * @param play - On the play screen, what "Save game" and "Return to lobby" do.
 * @returns `items` for the `DropdownMenu`, and `dialogs` to render beside it.
 */
export function useTableMenu(
  place: TableMenuPlace,
  play: { save?: () => void; returnToLobby?: () => void } = {},
): { items: MenuEntry[]; dialogs: ReactNode } {
  const table = useTableDetail();
  const referee = useIsReferee();
  const ui = useTableUi();
  const navigate = useNavigate();
  const exit = useTableExit();
  const noReferee = useNoReferee();
  const adventure = useAdventure(noReferee && table?.game ? (table.adventure_id ?? null) : null);
  const [soundOpen, setSoundOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const inviteCode = table?.invite_code;
  const { save } = play;
  const items =
    noReferee && save !== undefined
      ? gameMenuItems({
          save,
          openSaves: () => ui.setSavesOpen(true),
          invite: () => ui.setInviteOpen(true),
          openAdventure: adventure ? () => navigate(adventurePath(adventure.id)) : undefined,
          openGameRules: () => ui.setSettingsOpen(true),
          openRules: () => ui.openCompendium(),
          openShortcuts: () => ui.setShortcutsOpen(true),
          openSoundMotion: () => setSoundOpen(true),
          openAbout: () => setAboutOpen(true),
          goHome: () => navigate('/'),
          exitItems: exit.items,
        })
      : tableMenuItems(place, referee, {
          save: play.save,
          openSaves: () => ui.setSavesOpen(true),
          openSettings: () => ui.setSettingsOpen(true),
          openSeats: () => ui.setSeatsOpen(true),
          copyInvite: inviteCode === undefined ? undefined : () => void copyInviteLink(inviteCode),
          openRules: () => ui.openCompendium(),
          openShortcuts: () => ui.setShortcutsOpen(true),
          openPalette: () => ui.setPaletteOpen(true),
          openSoundMotion: () => setSoundOpen(true),
          goHome: () => navigate('/'),
          returnToLobby: play.returnToLobby,
          exitItems: exit.items,
        });
  return {
    items,
    dialogs: (
      <>
        {exit.dialogs}
        <SoundMotionDialog open={soundOpen} onOpenChange={setSoundOpen} />
        {noReferee && (
          <Dialog stays open={aboutOpen} onOpenChange={setAboutOpen} title="About" size="sm">
            <SiteInfo layout="page" />
          </Dialog>
        )}
      </>
    ),
  };
}
