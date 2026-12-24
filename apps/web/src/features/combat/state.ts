/**
 * Interface state that the combat overlays and the action bar share: which member's composer is open, whether
 * the board is collapsed, and the playback's skip control.
 */
import { create } from 'zustand';

interface CombatUiState {
  /** The member whose declaration composer is open, or `null`. */
  composing: string | null;
  setComposing: (memberId: string | null) => void;
  /** Whether the battle board shows only its header and the range track. */
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  /** Whether the referee's monster list and tools are open. */
  refereeOpen: boolean;
  setRefereeOpen: (open: boolean) => void;
  /** Whether the phone battle view is hidden so the player can look at the map. */
  mapShown: boolean;
  setMapShown: (shown: boolean) => void;
  /** The beat on screen and the round's number of beats, while a round plays back on the board, or `null`. */
  beatOf: { index: number; total: number } | null;
  setBeatOf: (beatOf: { index: number; total: number } | null) => void;
  /** How many times a key has asked the encounter panel to open its Flee menu, and its list of speakers. */
  fleeMenuRequests: number;
  requestFleeMenu: () => void;
  talkMenuRequests: number;
  requestTalkMenu: () => void;
  /** Whether this person's flight is on its way: the choice to flee, and then the running that goes on from it. */
  flight: boolean;
  setFlight: (flight: boolean) => void;
  /** Whether a round is playing back, and how to skip it. */
  playing: boolean;
  skip: (() => void) | null;
  /**
   * Whether the round playing back is one this viewer hasn't watched to the end yet, so no control for the next
   * round may show. A replay of a watched round isn't fresh.
   */
  fresh: boolean;
  setPlayback: (playing: boolean, skip: (() => void) | null, fresh?: boolean) => void;
}

export const useCombatUi = create<CombatUiState>()((set) => ({
  composing: null,
  setComposing: (composing) => set({ composing }),
  collapsed: false,
  setCollapsed: (collapsed) => set({ collapsed }),
  refereeOpen: false,
  setRefereeOpen: (refereeOpen) => set({ refereeOpen }),
  mapShown: false,
  setMapShown: (mapShown) => set({ mapShown }),
  beatOf: null,
  setBeatOf: (beatOf) =>
    set((state) =>
      state.beatOf?.index === beatOf?.index && state.beatOf?.total === beatOf?.total ? state : { beatOf },
    ),
  fleeMenuRequests: 0,
  requestFleeMenu: () => set((state) => ({ fleeMenuRequests: state.fleeMenuRequests + 1 })),
  talkMenuRequests: 0,
  requestTalkMenu: () => set((state) => ({ talkMenuRequests: state.talkMenuRequests + 1 })),
  flight: false,
  setFlight: (flight) => set({ flight }),
  playing: false,
  skip: null,
  fresh: false,
  setPlayback: (playing, skip, fresh = false) => set({ playing, skip, fresh }),
}));

/** Resets the shared state. Tests call it between cases. */
export function resetCombatUi(): void {
  useCombatUi.setState({
    composing: null,
    collapsed: false,
    refereeOpen: false,
    mapShown: false,
    beatOf: null,
    fleeMenuRequests: 0,
    talkMenuRequests: 0,
    flight: false,
    playing: false,
    skip: null,
    fresh: false,
  });
}
