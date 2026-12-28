import { createContext, useContext, useLayoutEffect, useRef } from 'react';

const ScopeContext = createContext<string | null>(null);

/**
 * Says what the open questions, confirmations, and forms below it are about, such as the game that a table plays. When the
 * value changes, every dialog, drawer, popover, and menu of the kit below it closes, so a choice that someone began about
 * one thing never acts on another. The app renders it once around a table. A change from `null` closes nothing.
 */
export const ChoiceScope = ScopeContext.Provider;

/**
 * Closes a kit window when what it's about changes. It closes before the browser paints, so nobody can press a button of a
 * window whose subject is gone.
 *
 * @param open - Whether the window is open.
 * @param close - Closes the window, as Escape does.
 * @param stays - Whether the window holds no choice about the scope, so it stays open.
 */
export function useCloseWithScope(open: boolean, close: () => void, stays = false): void {
  const scope = useContext(ScopeContext);
  const last = useRef(scope);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = scope;
    if (before === null || before === scope || !open || stays) return;
    close();
  });
}
