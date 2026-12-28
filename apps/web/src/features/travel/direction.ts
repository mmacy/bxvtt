/**
 * The direction chosen for the next march. The map, the six keys, and the controls under the map share it. Choosing sends
 * nothing.
 */
import type { MoveView } from '@bxvtt/shared/bxapi';
import { useCallback } from 'react';
import { create } from 'zustand';
import { useShownGame, useTableStore, useTextContext } from '@/app';
import type { HexDirection } from '@/hexmap';
import { choiceText, closedText } from './moves';

interface DirectionState {
  /** The state of the game that the choice was made in. A choice lasts as long as that. */
  key: string | null;
  direction: HexDirection | null;
  /** What the screen reads out about the last press, and a number that changes with each. */
  said: { text: string; n: number };
}

export const useDirectionChoice = create<DirectionState>()(() => ({
  key: null,
  direction: null,
  said: { text: '', n: 0 },
}));

function say(text: string): DirectionState['said'] {
  return { text, n: useDirectionChoice.getState().said.n + 1 };
}

/** The state of the game that a choice belongs to. A march, a friend's order, or a correction makes a new one. */
function useChoiceKey(): string {
  return useTableStore((s) => `${s.game?.session_id ?? ''}:${s.game?.revision ?? ''}`);
}

const NO_MOVES: MoveView[] = [];

export interface DirectionControls {
  /** The six moves, or none outside the `traveling` mode. */
  moves: readonly MoveView[];
  /** The chosen move, or `null`. */
  chosen: MoveView | null;
  /** Chooses a direction. A closed one says why, and clears the choice. */
  choose: (direction: HexDirection) => void;
}

/** The moves, the chosen one, and how to choose. */
export function useDirection(): DirectionControls {
  const { view } = useShownGame();
  const ctx = useTextContext();
  const key = useChoiceKey();
  const kept = useDirectionChoice((s) => (s.key === key ? s.direction : null));
  const travel = view?.travel ?? null;
  const moves = travel !== null && view?.mode === 'traveling' ? travel.moves : NO_MOVES;
  const choose = useCallback(
    (direction: HexDirection) => {
      const move = moves.find((candidate) => candidate.direction === direction);
      if (move === undefined || travel === null) return;
      const text = move.open ? choiceText(travel, move) : (closedText(move, ctx) ?? '');
      useDirectionChoice.setState({ key, direction: move.open ? direction : null, said: say(text) });
    },
    [moves, travel, ctx, key],
  );
  return { moves, chosen: moves.find((move) => move.open && move.direction === kept) ?? null, choose };
}
