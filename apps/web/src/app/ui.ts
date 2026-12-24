/**
 * Which shell overlays are open on the play screen: the character sheet, the rules reference, the saves dialog,
 * the table settings, the seats dialog, and the keyboard help. Any feature opens one with an action here, and
 * the shell renders it, so features never render each other's dialogs.
 *
 * ```tsx
 * const openSheet = useTableUi((s) => s.openCharacterSheet);
 * <Button onClick={() => openSheet(member.id)}>Open sheet</Button>
 * ```
 */
import { create } from 'zustand';

/** A rules entry to open the compendium at, such as `{ kind: 'spells', id: 'sleep' }`. */
export interface CompendiumEntry {
  kind:
    | 'classes'
    | 'equipment'
    | 'spells'
    | 'monsters'
    | 'magic-items'
    | 'languages'
    | 'tables'
    | 'commands'
    | 'rules';
  id?: string;
}

/** A tab of the character sheet. */
export type SheetTab = 'sheet' | 'inventory' | 'spells';

/** A tab of the referee's table settings dialog: running the table, creating characters, or rules of play. */
export type SettingsTab = 'table' | 'characters' | 'play';

export interface TableUiState {
  /** The party member whose sheet is open, or `null`. */
  sheetMemberId: string | null;
  /** The tab the sheet opens at, or `null` for its first tab. */
  sheetTab: SheetTab | null;
  /**
   * Opens a party member's sheet, at a tab when you name one, such as `openCharacterSheet(id, 'spells')` from a
   * "prepare spells" button. A member who has no spells sees the first tab instead of `spells`.
   */
  openCharacterSheet: (memberId: string, tab?: SheetTab) => void;
  closeCharacterSheet: () => void;

  compendiumOpen: boolean;
  /** Where the compendium opens, or `null` for its first page. */
  compendiumEntry: CompendiumEntry | null;
  /**
   * Opens the compendium at an entry. Without an entry, it opens at its first page, or stays on the page it
   * shows when it is already open.
   */
  openCompendium: (entry?: CompendiumEntry) => void;
  /** Closes the compendium when it is open, and opens it at its first page when it is closed. */
  toggleCompendium: () => void;
  setCompendiumOpen: (open: boolean) => void;

  savesOpen: boolean;
  setSavesOpen: (open: boolean) => void;

  settingsOpen: boolean;
  /** The tab the table settings dialog shows. */
  settingsTab: SettingsTab;
  /**
   * Opens or closes the table settings dialog. Opening it without a tab shows "Running the table".
   *
   * @param open - Whether the dialog is open.
   * @param tab - The tab to show when it opens.
   */
  setSettingsOpen: (open: boolean, tab?: SettingsTab) => void;
  /** Shows another tab of the open table settings dialog. */
  setSettingsTab: (tab: SettingsTab) => void;

  seatsOpen: boolean;
  setSeatsOpen: (open: boolean) => void;

  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;

  /** Whether the dice tray shows under the story of a person who plays alone, where there is no message box. */
  diceOpen: boolean;
  setDiceOpen: (open: boolean) => void;
  /** Whether the tray still has to take focus from the menu that opened it. */
  diceWantsFocus: boolean;
  diceTookFocus: () => void;

  /** How many times the person asked to read the journal. The shell shows it each time the count goes up. */
  journalAsked: number;
  /** Brings the journal into view. */
  readJournal: () => void;

  /** Whether the dialog that adds a character is open, in the town of a game with no referee. */
  newCharacterOpen: boolean;
  setNewCharacterOpen: (open: boolean) => void;

  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;

  /** Whether the dialog with the invite link is open, in a game with no referee. */
  inviteOpen: boolean;
  setInviteOpen: (open: boolean) => void;

  /** Closes everything, when the user leaves a table. */
  reset: () => void;
}

const CLOSED = {
  sheetMemberId: null,
  sheetTab: null,
  diceOpen: false,
  diceWantsFocus: false,
  journalAsked: 0,
  compendiumOpen: false,
  compendiumEntry: null,
  savesOpen: false,
  settingsOpen: false,
  settingsTab: 'table',
  seatsOpen: false,
  shortcutsOpen: false,
  newCharacterOpen: false,
  paletteOpen: false,
  inviteOpen: false,
} as const;

export const useTableUi = create<TableUiState>()((set) => ({
  ...CLOSED,
  openCharacterSheet: (memberId, tab) => set({ sheetMemberId: memberId, sheetTab: tab ?? null }),
  closeCharacterSheet: () => set({ sheetMemberId: null, sheetTab: null }),
  openCompendium: (entry) =>
    set((state) =>
      entry !== undefined
        ? { compendiumOpen: true, compendiumEntry: entry }
        : { compendiumOpen: true, compendiumEntry: state.compendiumOpen ? state.compendiumEntry : null },
    ),
  toggleCompendium: () =>
    set((state) =>
      state.compendiumOpen
        ? { compendiumOpen: false, compendiumEntry: null }
        : { compendiumOpen: true, compendiumEntry: null },
    ),
  setDiceOpen: (open) => set({ diceOpen: open, diceWantsFocus: open }),
  diceTookFocus: () => set({ diceWantsFocus: false }),
  readJournal: () => set((state) => ({ journalAsked: state.journalAsked + 1 })),
  setCompendiumOpen: (open) =>
    set(open ? { compendiumOpen: true } : { compendiumOpen: false, compendiumEntry: null }),
  setSavesOpen: (open) => set({ savesOpen: open }),
  setSettingsOpen: (open, tab) =>
    set(open ? { settingsOpen: true, settingsTab: tab ?? 'table' } : { settingsOpen: false }),
  setSettingsTab: (tab) => set({ settingsTab: tab }),
  setSeatsOpen: (open) => set({ seatsOpen: open }),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  setNewCharacterOpen: (open) => set({ newCharacterOpen: open }),
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  setInviteOpen: (open) => set({ inviteOpen: open }),
  reset: () => set({ ...CLOSED }),
}));
