/**
 * Whether the adventure module is open, which adventure it shows, and where it opens. The lobby's adventure cards,
 * the referee panel's status strip, the play screen's shortcut and command palette, and any link into the module
 * open it here, and the module renders itself from this state, so no feature renders another's drawer.
 *
 * ```tsx
 * const openBook = useAdventureBook((s) => s.openInPlay);
 * <IconButton icon="book" label="Open the Pan Halls in the adventure module"
 *   onClick={() => openBook({ page: adventureBookPage.level('saltworks', 2) })} />
 * ```
 */
import { create } from 'zustand';

/** A place in the adventure module: a page, and an entry on it, such as a room or an NPC. */
export interface AdventureBookPlace {
  /** The page's ID, from {@link adventureBookPage}. */
  page: string;
  /** An entry on the page, from {@link adventureBookEntry}. */
  entry?: string;
}

/** The IDs of the module's pages. */
export const adventureBookPage = {
  overview: 'overview',
  /** A referee section, by its position in `referee_sections`. */
  section: (index: number) => `section:${index}`,
  roster: 'roster',
  /** The characters who can join the party. */
  companions: 'companions',
  town: 'town',
  dungeon: (dungeonId: string) => `dungeon:${dungeonId}`,
  level: (dungeonId: string, levelNumber: number) => `level:${dungeonId}:${levelNumber}`,
} as const;

/** The IDs of the entries inside a page. */
export const adventureBookEntry = {
  /** An NPC or a faction on the roster page. */
  roster: (rosterId: string) => `roster:${rosterId}`,
  /** A character on the companions' page. */
  companion: (characterId: string) => `companion:${characterId}`,
  /** Someone for hire, on the town's page. */
  candidate: (candidateId: string) => `candidate:${candidateId}`,
  /** A room on its level's page. */
  room: (areaId: string) => `room:${areaId}`,
} as const;

/** Where focus goes when the module opens: its find field, or the heading of the page or entry it opens at. */
export type AdventureBookFocus = 'find' | 'heading';

export interface AdventureBookState {
  open: boolean;
  /** Which screen the module belongs to. The lobby's module and the play screen's never show at once. */
  screen: 'lobby' | 'play';
  /** In the lobby, the listing ID of the adventure the module shows. In play it is `null`: the game's adventure. */
  adventureId: string | null;
  /**
   * Where the module opens: a place, or `null` for where the referee left it in play and for the overview in the
   * lobby.
   */
  place: AdventureBookPlace | null;
  focus: AdventureBookFocus;
  /** Counts the requests to open, so a second request for the same place still turns the page there. */
  request: number;
  /**
   * Opens the module on the play screen, where the referee left it, or at a place. Opening at a place moves focus to
   * its heading.
   */
  openInPlay: (place?: AdventureBookPlace) => void;
  /** Closes the play screen's module when it is open, and opens it where the referee left it when it is closed. */
  toggleInPlay: () => void;
  /** Opens the module in the lobby at an adventure's overview. */
  openInLobby: (adventureId: string) => void;
  close: () => void;
  /**
   * Whether the module is closing to hand focus to another place, such as a room in the adventure key, so the
   * drawer doesn't return focus to the element that opened it.
   */
  handingOff: boolean;
  /** Closes the module so another place can take focus. */
  closeForHandoff: () => void;
  /** Clears `handingOff` once the drawer has closed. */
  endHandoff: () => void;
}

export const useAdventureBook = create<AdventureBookState>()((set) => ({
  open: false,
  screen: 'play',
  adventureId: null,
  place: null,
  focus: 'find',
  request: 0,
  openInPlay: (place) =>
    set((state) => ({
      open: true,
      screen: 'play',
      adventureId: null,
      place: place ?? null,
      focus: place === undefined ? 'find' : 'heading',
      request: state.request + 1,
      handingOff: false,
    })),
  toggleInPlay: () =>
    set((state) =>
      state.open && state.screen === 'play'
        ? { open: false }
        : {
            open: true,
            screen: 'play',
            adventureId: null,
            place: null,
            focus: 'find',
            request: state.request + 1,
            handingOff: false,
          },
    ),
  openInLobby: (adventureId) =>
    set((state) => ({
      open: true,
      screen: 'lobby',
      adventureId,
      place: { page: adventureBookPage.overview },
      focus: 'find',
      request: state.request + 1,
      handingOff: false,
    })),
  // A module that closes or opens any other way isn't handing focus off, such as when it unmounted mid-handoff.
  close: () => set({ open: false, handingOff: false }),
  handingOff: false,
  closeForHandoff: () => set({ open: false, handingOff: true }),
  endHandoff: () => set({ handingOff: false }),
}));

/** A room to show in the referee panel's adventure key. */
export interface AdventureKeyTarget {
  dungeonId: string;
  levelNumber: number;
  areaId: string;
}

export interface AdventureKeyRequestState {
  /** The room the adventure key should open, scroll to, and focus, with the request's count. */
  request: (AdventureKeyTarget & { count: number }) | null;
  /** Asks the referee panel to show a room in its adventure key. */
  show: (target: AdventureKeyTarget) => void;
  /** Marks the request done, once the adventure key has focused the room. */
  done: () => void;
}

/**
 * A request to show a room in the adventure key, such as from the adventure module's "Show in adventure key". The
 * referee panel turns to its Key tab, and the Key opens the room, scrolls to it, and moves focus to its heading.
 */
export const useAdventureKeyRequest = create<AdventureKeyRequestState>()((set) => ({
  request: null,
  show: (target) => set((state) => ({ request: { ...target, count: (state.request?.count ?? 0) + 1 } })),
  done: () => set({ request: null }),
}));

const releases = new Map<AdventureBookState['screen'], ReturnType<typeof setTimeout>>();

/**
 * Keeps a screen's module open while the screen shows it, and closes the module when the screen goes away, such as
 * when the referee turns off the lens or leaves the lobby. Closing waits a moment, so React remounting a component
 * in development doesn't close the module it just opened.
 *
 * ```tsx
 * useEffect(() => holdAdventureBook('play'), []);
 * ```
 *
 * @returns The cleanup that lets the module close.
 */
export function holdAdventureBook(screen: AdventureBookState['screen']): () => void {
  clearTimeout(releases.get(screen));
  releases.delete(screen);
  return () => {
    releases.set(
      screen,
      setTimeout(() => {
        releases.delete(screen);
        const state = useAdventureBook.getState();
        if (state.screen === screen) state.close();
      }, 0),
    );
  };
}
