import { createContext, createElement, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { endHeldPresses } from '../lib/heldPress';

/** The value of the scope around a component. Without a scope around it, it is `undefined`. */
const ScopeContext = createContext<string | null | undefined>(undefined);

/** Closes the open windows that have no scope around them, such as the command palette, which the app renders beside the page. */
const outside = new Set<() => void>();

/**
 * Says what the open questions, confirmations, and forms below it are about, such as the game that a table plays. When the
 * value changes, everything of the kit that opens over the page closes, so a choice that someone began about one thing never
 * acts on another: every dialog, drawer, popover, menu, and list of options below it, and those with no scope around them,
 * such as the command palette. A press that is held then ends too, on any control of the page. The app renders it once
 * around a table. A change from `null` closes and ends nothing.
 */
export function ChoiceScope({ value, children }: { value: string | null; children: ReactNode }) {
  const last = useRef(value);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = value;
    if (before === null || before === value) return;
    endHeldPresses();
    for (const close of [...outside]) close();
  }, [value]);
  return createElement(ScopeContext.Provider, { value }, children);
}

/**
 * Closes a kit window when what it's about changes. It closes before the browser paints, so nobody can press a button of a
 * window whose subject is gone. Everything of the kit that opens in a portal and can hold a control calls this.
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
    if (before === undefined || before === null || before === scope || !open || stays) return;
    close();
  });
  useLayoutEffect(() => {
    if (scope !== undefined || !open || stays) return;
    outside.add(close);
    return () => void outside.delete(close);
  });
}
