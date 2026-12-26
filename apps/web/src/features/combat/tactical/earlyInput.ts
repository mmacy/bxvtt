/**
 * Drops a press that began while the board still played the turn before, and that ends once the next turn has started.
 * The controls that wait for the board take no click, but such a press would land on the control that has just come on.
 */
import { useEffect } from 'react';
import { useFrame } from './frame';

/** The board, the action bar, and the Battle tab. Nothing outside them acts for a combatant. */
export const BATTLE_CONTROLS = '[data-tactical-stage], [data-battle-panel], [role="toolbar"]';

/** Whether the press that is down, or just lifted, began while the board played. */
let beganHeld = false;

/** Whether the pointer's press began before the turn on screen did. */
export function pressedEarly(): boolean {
  return beganHeld && useFrame.getState().before === null;
}

const onControl = ({ target }: Event) =>
  target instanceof Element && target.closest(BATTLE_CONTROLS) !== null;

/** Watches the presses of the whole page while the battle is on screen. */
export function useDropEarlyInput(): void {
  useEffect(() => {
    const drop = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onDown = () => {
      beganHeld = useFrame.getState().before !== null;
    };
    // A click that a key makes has no count.
    const onClick = (event: MouseEvent) => {
      if (event.detail > 0 && pressedEarly() && onControl(event)) drop(event);
    };
    // A held key presses its button again and again, and the button can be the next member's by then.
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.repeat &&
        event.key === 'Enter' &&
        onControl(event) &&
        event.target instanceof HTMLButtonElement
      )
        drop(event);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      beganHeld = false;
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
}
