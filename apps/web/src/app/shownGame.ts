/**
 * The game as the screen may tell it: the state from before a round while the board plays that round, and the live one
 * otherwise. The game state holds the whole result before the first beat, so whatever stands beside the board reads its
 * people, their hit points, the clock, and the quests here and not from the live state.
 *
 * ```tsx
 * const { view, behind } = useShownGame();
 * ```
 */
import type { PlayerView } from '@bxvtt/shared/bxapi';
import type { RefereeState } from '@bxvtt/shared/protocol';
import { createContext, createElement, useContext, useMemo, useState, type ReactNode } from 'react';
import { useCombatStage, type PlaybackMemberState } from './combatStage';
import { useStoryWaits } from './storyHold';
import { useEncounterHeld } from './shownMode';
import { usePlayerView, useRefereeState } from './table/hooks';

/**
 * Whether the screen hasn't yet shown everything the game state holds: a round plays, or waits to play, or the shell
 * holds an encounter whose chase is over.
 */
export function useBoardBehind(): boolean {
  const playing = useCombatStage((s) => s.playing);
  const waits = useStoryWaits();
  const held = useEncounterHeld();
  return playing || waits || held;
}

interface KeptGame {
  view: PlayerView | null;
  referee: RefereeState | null;
  behind: boolean;
  /** Each member at the beat on screen, or `null` when no round has played. */
  states: Record<string, PlaybackMemberState> | null;
}

function useKeptGame(): KeptGame {
  const view = usePlayerView();
  const referee = useRefereeState();
  const behind = useBoardBehind();
  const [kept, setKept] = useState({ view, referee });
  // The board stops publishing a moment before the shell lets go of the encounter, and the last beat stays until then.
  const published = useCombatStage((s) => s.memberStates);
  const [lastStates, setLastStates] = useState(published);
  const states = published ?? (behind ? lastStates : null);
  if (lastStates !== states) setLastStates(states);
  if (!behind && (kept.view !== view || kept.referee !== referee)) setKept({ view, referee });
  return useMemo(
    // A referee who turns the lens off sees no referee state at once, also while a round plays.
    () =>
      behind
        ? { view: kept.view, referee: referee === null ? null : kept.referee, behind, states }
        : { view, referee, behind, states },
    [behind, kept, view, referee, states],
  );
}

const ShownGameContext = createContext<KeptGame | null>(null);

/** Keeps the state from before each round for the whole play screen, so a sheet opened during a round has it too. */
export function ShownGameProvider({ children }: { children: ReactNode }) {
  return createElement(ShownGameContext.Provider, { value: useKeptGame() }, children);
}

/**
 * The view with each member's hit points and conditions at the beat on screen.
 *
 * @param view - The view from before the round.
 * @param states - The state of each member at the beat, or `null` when the board publishes none.
 */
function viewAtBeat(
  view: PlayerView | null,
  states: Record<string, PlaybackMemberState> | null,
): PlayerView | null {
  if (view === null || states === null) return view;
  return {
    ...view,
    party: view.party.map((member) => {
      const state = states[member.id];
      return state
        ? { ...member, current_hp: state.hp, max_hp: state.maxHp, conditions: state.conditions }
        : member;
    }),
    companions: (view.companions ?? []).map((companion) => {
      const state = states[companion.id];
      return state ? { ...companion, conditions: state.conditions, dead: state.dead } : companion;
    }),
  };
}

/** The game as the board has shown it so far, and whether that is behind the live state. */
export function useShownGame(): KeptGame {
  const own = useKeptGame();
  const shared = useContext(ShownGameContext);
  const { view, referee, behind, states } = shared ?? own;
  return useMemo(
    () => ({ view: viewAtBeat(view, states), referee, behind, states }),
    [view, referee, behind, states],
  );
}
