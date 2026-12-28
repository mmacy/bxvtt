/**
 * Keeps the keyboard in the battle. When a round starts from the keyboard, or an act from the keyboard takes away the
 * control that had focus, focus goes to the board, and the cursor goes to the next member whom the person commands once
 * their turn starts. Focus that is anywhere else on the page, such as in the story or a text field, stays there.
 * A control that is off only until the server's state for a changed game arrives gets its focus back when it's on again,
 * because the browser takes the focus of a button that is off.
 */
import { useEffect, useRef } from 'react';
import type { Square } from './board';
import { keyOfSquare } from './board/util';
import { useHeldGame, useMyCombatants, useTacticalSlice, useTacticalView } from './hooks';
import { usePickState } from './pick';
import { useCombatUi } from '../state';
import { useTacticalUi } from './state';

/** The board, the action bar, and the Battle tab. */
const BATTLE_CONTROLS = '[data-tactical-stage], [data-battle-panel], [role="toolbar"]';
const LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const TYPING = 'input, textarea, select, [contenteditable="true"]';
/** How often, and how many times, focus waits for a menu or a dialog to close. */
const RETRY_MS = 30;
const RETRIES = 40;

/** Whether the page, or a control that no longer takes a key, has focus. */
function nowhere(active: Element | null): boolean {
  return (
    active === null || active === document.body || (active instanceof HTMLButtonElement && active.disabled)
  );
}

let startRound: () => void = () => undefined;

/** Says that the person started the round, so the board takes focus when the keyboard did it. */
export function focusBoardForRound(): void {
  startRound();
}

/** Watches the focus of the battle's controls while the battle is on screen. */
export function useTurnFocusOnBoard(): void {
  const view = useTacticalView();
  const { fresh, held } = useTacticalSlice();
  // Every change of the game turns the controls off until its state arrives, and so does a lost connection. While the board
  // plays a turn, they're off for as long as that takes, and the board has the key that skips it.
  const pausing = useHeldGame() === null && !fresh;
  const mine = useMyCombatants();
  const selected = useTacticalUi((s) => s.selected);
  const picking = usePickState((s) => s.pick !== null);
  // Skip leaves the action bar when the board has played everything, also when nobody's turn changed.
  const playing = useCombatUi((s) => s.playing);
  const now = useRef({ view, fresh, held, pausing, mine });
  const look = useRef<() => void>(() => undefined);

  useEffect(() => {
    /** Whether the last input came from the keyboard. */
    let byKeys = false;
    /** The battle's control that had focus last, or `null` once focus was anywhere else. */
    let last: Element | null = null;
    /** The control that had focus when it went off for a moment, or `null` when none did. */
    let back: HTMLElement | null = null;
    /** Where the cursor waits on the board for the next member's turn, or `null` when it waits for nobody. */
    let waits: Square | null = null;
    /** Whether the person's keys have started a round that the board hasn't taken focus for. */
    let forRound = false;
    let timer = 0;
    /** Whether a menu or a dialog was open at the last look. It gives focus back a moment after it leaves the page. */
    let layer = false;

    const squareOf = (id: string | null): Square | null =>
      now.current.view?.combatants.find((one) => one.id === id)?.square ?? null;

    const moveOn = () => {
      const { board, selected: member, reselect } = useTacticalUi.getState();
      if (waits === null || board === null) return;
      const at = board.cursor;
      // The person moved on by themselves: to another control, to another square, or to a target.
      if (
        document.activeElement !== board.canvas ||
        usePickState.getState().pick !== null ||
        (at !== null && keyOfSquare(at) !== keyOfSquare(waits))
      ) {
        waits = null;
        return;
      }
      const { view: shown, fresh: current, held: playing, mine: own } = now.current;
      if (!current || playing || reselect || member === null || !own.includes(member)) return;
      if (shown?.acting.includes(member) !== true) return;
      waits = null;
      const square = squareOf(member);
      if (square !== null) board.setCursor(square);
    };

    const takeFocus = (tries = 0) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { board, selected: member } = useTacticalUi.getState();
        if (!byKeys || board === null || now.current.view === null) return;
        const closing = layer;
        layer = document.querySelector(LAYER) !== null;
        if (layer || closing) {
          if (tries < RETRIES || !layer) takeFocus(tries + 1);
          return;
        }
        const round = forRound;
        forRound = false;
        const active = document.activeElement;
        const inBattle = active?.closest(BATTLE_CONTROLS) != null && !active.matches(TYPING);
        const paused = back;
        if (!now.current.pausing) back = null;
        const returns = paused?.isConnected === true && (now.current.pausing || !paused.matches(':disabled'));
        const lost = last !== null && nowhere(active) && !returns;
        if (returns && !round) {
          if (!now.current.pausing && nowhere(active)) paused.focus({ preventScroll: true });
        } else if (lost || (round && (nowhere(active) || inBattle))) {
          board.canvas.focus({ preventScroll: true });
          const start = squareOf(member) ?? squareOf(now.current.mine[0] ?? null);
          if (usePickState.getState().pick === null && start !== null) {
            board.setCursor(start);
            waits = start;
          }
        }
        moveOn();
      }, tries && RETRY_MS);
    };

    const onKey = () => {
      byKeys = true;
    };
    const onPointer = () => {
      byKeys = false;
      back = null;
      forRound = false;
      waits = null;
    };
    const onFocus = ({ target }: FocusEvent) => {
      // A menu or a dialog gives focus back to what opened it, which can be gone by then.
      if (!(target instanceof Element) || target.closest(LAYER) !== null) return;
      last = target.closest(BATTLE_CONTROLS) === null ? null : target;
    };
    look.current = () => {
      if (now.current.pausing && byKeys && last instanceof HTMLElement && last.matches(':disabled'))
        back = last;
      takeFocus();
    };
    startRound = () => {
      forRound = byKeys;
      takeFocus();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('focusin', onFocus, true);
    return () => {
      window.clearTimeout(timer);
      look.current = () => undefined;
      startRound = () => undefined;
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('focusin', onFocus, true);
    };
  }, []);

  useEffect(() => {
    now.current = { view, fresh, held, pausing, mine };
    look.current();
  }, [view, fresh, held, pausing, mine, selected, picking, playing]);
}
