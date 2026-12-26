/**
 * Keeps each press with the turn in which it began. A press of the mouse, a finger, or a key acts when it lifts, and by
 * then the turn can have passed: the control under it is the next member's, or the board takes the next member's orders.
 * Such a press does nothing.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useTacticalSlice, useTacticalView } from './hooks';
import { usePickState } from './pick';
import { useTacticalUi } from './state';

/** The board, the action bar, and the Battle tab. Nothing outside them acts for a combatant. */
export const BATTLE_CONTROLS = '[data-tactical-stage], [data-battle-panel], [role="toolbar"]';
/** The controls, and the menus and questions that they open. */
const PRESSED = `${BATTLE_CONTROLS}, [role="menu"], [role="alertdialog"]`;
/** How long after a press lifts its click can come, in milliseconds. */
const CLICK_MS = 500;

/** Counts the turns that the screen has shown, so a turn that comes back is another turn. */
let turn = 0;
/** The turn in which the press that is down, or has just lifted, began. */
let pressed: number | null = null;

/** Whether the press that is down, or has just lifted, began in a turn before the one on screen. */
export function pressIsOver(): boolean {
  return pressed !== null && pressed !== turn;
}

const onControl = ({ target }: Event) => target instanceof Element && target.closest(PRESSED) !== null;

/** Watches the turns and the presses of the whole page while the battle is on screen. */
export function useDropEarlyInput(): void {
  const view = useTacticalView();
  const { held } = useTacticalSlice();
  const selected = useTacticalUi((s) => s.selected);
  // The member whose controls show, and whether they can act: everything that a press acts for.
  const acts = selected !== null && view?.acting.includes(selected) === true;
  const key = [view?.round, view?.round_open, view?.phase, selected, acts, held].join();
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    turn += 1;
    // A menu offers the choices of the turn in which it opened.
    usePickState.getState().openMenu(null);
  }, [key]);

  useEffect(() => {
    let timer = 0;
    const drop = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const begin = () => {
      window.clearTimeout(timer);
      pressed = turn;
    };
    const end = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        pressed = null;
      }, CLICK_MS);
    };
    const onClick = (event: MouseEvent) => {
      if (pressIsOver() && onControl(event)) drop(event);
    };
    // A held key presses its button again and again, and the button can be the next member's by then.
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.repeat) begin();
      else if (event.key === 'Enter' && onControl(event) && event.target instanceof HTMLButtonElement)
        drop(event);
    };
    const listeners = [
      ['pointerdown', begin],
      ['pointerup', end],
      ['pointercancel', end],
      ['keydown', onKeyDown],
      ['keyup', end],
      ['click', onClick],
      ['blur', end],
    ] as const;
    for (const [type, listener] of listeners) window.addEventListener(type, listener as EventListener, true);
    return () => {
      window.clearTimeout(timer);
      pressed = null;
      for (const [type, listener] of listeners)
        window.removeEventListener(type, listener as EventListener, true);
    };
  }, []);
}
