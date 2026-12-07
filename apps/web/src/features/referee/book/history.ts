/**
 * The pages opened in the adventure module during this visit, for Back and Forward. Opening a page from the
 * contents, a link at a page's foot, a result, or the command palette is a step. Moving between matches, jumping to a
 * room on the same page, and scrolling are not.
 */
import { useCallback, useMemo, useReducer } from 'react';
import type { AdventureBookPlace } from '@/app';

interface History {
  stack: AdventureBookPlace[];
  index: number;
}

type Action =
  | { type: 'go'; place: AdventureBookPlace }
  | { type: 'back' }
  | { type: 'forward' }
  | { type: 'reset'; place: AdventureBookPlace };

function samePlace(a: AdventureBookPlace, b: AdventureBookPlace): boolean {
  return a.page === b.page && a.entry === b.entry;
}

/** The next history after an action. */
export function reduceHistory(state: History, action: Action): History {
  switch (action.type) {
    case 'go': {
      const current = state.stack[state.index];
      if (current && samePlace(current, action.place)) return state;
      const stack = [...state.stack.slice(0, state.index + 1), action.place];
      return { stack, index: stack.length - 1 };
    }
    case 'back':
      return state.index > 0 ? { ...state, index: state.index - 1 } : state;
    case 'forward':
      return state.index < state.stack.length - 1 ? { ...state, index: state.index + 1 } : state;
    case 'reset':
      return { stack: [action.place], index: 0 };
  }
}

export interface BookHistory {
  place: AdventureBookPlace;
  /** The place's position in the history, which keys its scroll position. */
  index: number;
  canGoBack: boolean;
  canGoForward: boolean;
  go: (place: AdventureBookPlace) => void;
  back: () => void;
  forward: () => void;
  /** Starts a new history at a place, as when the module opens at another adventure. */
  reset: (place: AdventureBookPlace) => void;
}

/** Back and forward through the places opened in this visit. */
export function useBookHistory(initial: AdventureBookPlace): BookHistory {
  const [state, dispatch] = useReducer(reduceHistory, { stack: [initial], index: 0 });
  const go = useCallback((place: AdventureBookPlace) => dispatch({ type: 'go', place }), []);
  const back = useCallback(() => dispatch({ type: 'back' }), []);
  const forward = useCallback(() => dispatch({ type: 'forward' }), []);
  const reset = useCallback((place: AdventureBookPlace) => dispatch({ type: 'reset', place }), []);
  return useMemo(
    () => ({
      place: state.stack[state.index] ?? initial,
      index: state.index,
      canGoBack: state.index > 0,
      canGoForward: state.index < state.stack.length - 1,
      go,
      back,
      forward,
      reset,
    }),
    [state, initial, go, back, forward, reset],
  );
}
