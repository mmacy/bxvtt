/**
 * Display preferences, kept in `localStorage` for this browser: the map theme, the dock, the adventure module's pane,
 * the referee lens, sound, motion, combat playback, battle suggestions, and the camera of a battle on a grid. They change only how this browser shows
 * the table, never what the server sends.
 */
import { create } from 'zustand';
import { useReducedMotion } from '@/ui';
import { STORAGE_KEYS, readStored, writeStored } from './storage';

/** The map themes the canvas renderer offers. */
export type MapThemeName = 'blueprint' | 'torchlit' | 'parchment';

/** The dock tabs of the play screen. The story has a tab only on a phone, where there is no page column. */
export type DockTabId = 'party' | 'story' | 'journal' | 'referee';

/** `system` follows the operating system's reduced motion setting. */
export type MotionPreference = 'system' | 'reduce' | 'full';

/** How fast combat playback runs, from the slowest to the fastest. */
export const PLAYBACK_SPEEDS = ['slowest', 'slow', 'normal', 'fast', 'fastest'] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export interface Preferences {
  mapTheme: MapThemeName;
  /** The dock's width in pixels. */
  dockWidth: number;
  dockCollapsed: boolean;
  dockTab: DockTabId;
  /** Whether the page column, with the room and the story, is folded to its strip. */
  pageCollapsed: boolean;
  /**
   * The adventure module's width in pixels, as the referee last left it beside the map on the play screen. The pane
   * keeps it from the narrowest width the layout allows up to the widest that leaves the map its minimum.
   */
  bookWidth: number;
  /** Whether the adventure module covers the map on the play screen. The pane opens covering it again. */
  bookCovered: boolean;
  /** The adventure module's width beside the lobby, kept apart from `bookWidth` so a width set before a game stays out of the play screen. */
  lobbyBookWidth: number;
  /** Whether the adventure module covers the lobby. */
  lobbyBookCovered: boolean;
  /**
   * Whether a referee sees referee data. With the lens off, every referee-only hook returns nothing, so a
   * referee who also plays can avoid spoilers. Players never have referee data, whatever this says.
   */
  refereeLens: boolean;
  /** Whether the table plays sounds, such as dice and a ping. Off until the user turns it on. */
  sound: boolean;
  motion: MotionPreference;
  /** How fast resolved battle rounds play back. */
  playbackSpeed: PlaybackSpeed;
  /** Whether each resolved battle round stops on its first beat until the viewer plays it. */
  startPaused: boolean;
  /**
   * Whether the battle board suggests a one-click action for a member with no action from last round to repeat.
   * Off until the user turns it on.
   */
  suggestActions: boolean;
  /** Whether the board of a battle on a grid follows the fight. */
  followFight: boolean;
  /**
   * The referee lens of each game that started on an unread dungeon, by session ID, newest last. Such a game keeps
   * its own lens, which starts off, so turning it on or off there changes no other table's lens. See
   * {@link PreferencesState.scopeLens}.
   */
  gameLens: Record<string, boolean>;
}

/** The most games whose own referee lens this browser keeps. */
export const GAME_LENS_KEPT = 20;

export const DEFAULT_PREFERENCES: Preferences = {
  mapTheme: 'torchlit',
  dockWidth: 380,
  dockCollapsed: false,
  dockTab: 'party',
  pageCollapsed: false,
  bookWidth: 520,
  bookCovered: false,
  lobbyBookWidth: 520,
  lobbyBookCovered: false,
  refereeLens: true,
  sound: false,
  motion: 'system',
  playbackSpeed: 'normal',
  startPaused: false,
  suggestActions: false,
  followFight: true,
  gameLens: {},
};

const VALIDATORS: { [K in keyof Preferences]: (value: unknown) => value is Preferences[K] } = {
  mapTheme: (v): v is MapThemeName => v === 'blueprint' || v === 'torchlit' || v === 'parchment',
  dockWidth: (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 200 && v <= 1000,
  dockCollapsed: (v): v is boolean => typeof v === 'boolean',
  dockTab: (v): v is DockTabId => v === 'party' || v === 'story' || v === 'journal' || v === 'referee',
  pageCollapsed: (v): v is boolean => typeof v === 'boolean',
  bookWidth: (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 360 && v <= 10000,
  bookCovered: (v): v is boolean => typeof v === 'boolean',
  lobbyBookWidth: (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 360 && v <= 10000,
  lobbyBookCovered: (v): v is boolean => typeof v === 'boolean',
  refereeLens: (v): v is boolean => typeof v === 'boolean',
  sound: (v): v is boolean => typeof v === 'boolean',
  motion: (v): v is MotionPreference => v === 'system' || v === 'reduce' || v === 'full',
  playbackSpeed: (v): v is PlaybackSpeed => PLAYBACK_SPEEDS.some((speed) => speed === v),
  startPaused: (v): v is boolean => typeof v === 'boolean',
  suggestActions: (v): v is boolean => typeof v === 'boolean',
  followFight: (v): v is boolean => typeof v === 'boolean',
  gameLens: (v): v is Record<string, boolean> =>
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.values(v).every((lens) => typeof lens === 'boolean'),
};

function readPreferences(): Preferences {
  const stored = readStored(STORAGE_KEYS.preferences);
  const result: Preferences = { ...DEFAULT_PREFERENCES };
  if (typeof stored !== 'object' || stored === null) return result;
  const record = stored as Record<string, unknown>;
  for (const key of Object.keys(VALIDATORS) as (keyof Preferences)[]) {
    const value = record[key];
    if (VALIDATORS[key](value)) (result as Record<keyof Preferences, unknown>)[key] = value;
  }
  return result;
}

interface PreferencesState extends Preferences {
  /** Sets one preference and stores it. */
  set: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  /** Restores every default. */
  reset: () => void;
  /**
   * Shows the referee lens of one game, or the table-wide lens. In a game that started on an unread dungeon, pass
   * `startOff`: the first time this browser shows that game, its lens starts off. From then on `refereeLens` is that
   * game's own lens, and setting it changes only that game's, until the screen leaves the game and passes `null`.
   *
   * @param sessionId - The game's session ID, or `null` when the screen leaves the game.
   * @param startOff - Whether the game started on an unread dungeon.
   * @returns Whether this call turned the game's lens off.
   */
  scopeLens: (sessionId: string | null, startOff?: boolean) => boolean;
  /** The game whose own lens `refereeLens` shows, or `null` for the table-wide lens. */
  lensGame: string | null;
  /** The table-wide referee lens, which `refereeLens` shows outside a game with its own lens. */
  tableLens: boolean;
}

/** The game lenses with one more, keeping the newest {@link GAME_LENS_KEPT}. */
function withGameLens(
  lenses: Record<string, boolean>,
  sessionId: string,
  on: boolean,
): Record<string, boolean> {
  const { [sessionId]: _old, ...rest } = lenses;
  const entries = [...Object.entries(rest), [sessionId, on] as const];
  return Object.fromEntries(entries.slice(-GAME_LENS_KEPT));
}

/**
 * The preferences store. Read one value with a selector, and change it with `set`:
 *
 * ```tsx
 * const theme = usePreferences((s) => s.mapTheme);
 * const setPreference = usePreferences((s) => s.set);
 * setPreference('mapTheme', 'torchlit');
 * ```
 *
 * `refereeLens` is the lens the screen shows now: the table-wide lens, or the own lens of a game that started on an
 * unread dungeon (see `scopeLens`). The table-wide lens is the one stored as `refereeLens`.
 */
export const usePreferences = create<PreferencesState>()((set, get) => {
  const stored = readPreferences();
  const save = () => {
    const { set: _set, reset: _reset, scopeLens: _scope, lensGame: _game, tableLens, ...values } = get();
    writeStored(STORAGE_KEYS.preferences, { ...values, refereeLens: tableLens });
  };
  return {
    ...stored,
    lensGame: null,
    tableLens: stored.refereeLens,
    set: (key, value) => {
      const { lensGame, gameLens } = get();
      if (key === 'refereeLens' && typeof value === 'boolean') {
        if (lensGame !== null && lensGame in gameLens) {
          set({ refereeLens: value, gameLens: withGameLens(gameLens, lensGame, value) });
        } else {
          set({ refereeLens: value, tableLens: value });
        }
      } else {
        set({ [key]: value } as Partial<PreferencesState>);
      }
      save();
    },
    reset: () => {
      set({ ...DEFAULT_PREFERENCES, tableLens: DEFAULT_PREFERENCES.refereeLens });
      writeStored(STORAGE_KEYS.preferences, null);
    },
    scopeLens: (sessionId, startOff = false) => {
      const { gameLens, tableLens, lensGame } = get();
      if (sessionId === null) {
        if (lensGame !== null) set({ lensGame: null, refereeLens: tableLens });
        return false;
      }
      const turnOff = startOff && !(sessionId in gameLens);
      const lenses = turnOff ? withGameLens(gameLens, sessionId, false) : gameLens;
      set({ lensGame: sessionId, gameLens: lenses, refereeLens: lenses[sessionId] ?? tableLens });
      if (turnOff) save();
      return turnOff;
    },
  };
});

/** Whether to reduce motion: the user's choice here, or the system setting when they chose `system`. */
export function useReduceMotion(): boolean {
  const preference = usePreferences((s) => s.motion);
  const system = useReducedMotion();
  return preference === 'system' ? system : preference === 'reduce';
}
