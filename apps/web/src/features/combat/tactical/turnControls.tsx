/**
 * Keeps each press with the turn in which it began. The controls of a turn, and the menus that they open, have a React key
 * that names the turn ({@link useTurnKeys}), so the next turn has new buttons. The browser clicks no button that a mouse or
 * a key didn't press, but a finger clicks whatever is under it when it lifts. So the new controls drop the click of a
 * press that they didn't get ({@link useTurnPress}). The board keeps a record of its own for each pointer.
 */
import {
  useMemo,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useIndividualInitiative, useTacticalView } from './hooks';
import { useTacticalUi } from './state';
import styles from './tactical.module.css';

/** The React keys of the controls that belong to a turn. */
export interface TurnKeys {
  /** The side's turn: the round, and who acts under individual initiative, or the phase under side initiative. */
  side: string;
  /** The selected member's part of it. Under side initiative, the selection moves on while the side's turn lasts. */
  member: string;
}

/** The turn that the screen shows, as the keys of its controls. */
export function useTurnKeys(): TurnKeys {
  const view = useTacticalView();
  const individual = useIndividualInitiative();
  const selected = useTacticalUi((s) => s.selected);
  const side = [view?.round, view?.round_open, individual ? view?.acting.join('+') : view?.phase].join(':');
  return { side, member: `${side}:${selected ?? ''}` };
}

/** Whether a pointer made the click. A click from a script, a key, or assistive technology has no detail or no pointer. */
function byPointer({ detail, nativeEvent }: MouseEvent): boolean {
  const type = 'pointerType' in nativeEvent ? nativeEvent.pointerType : '';
  return detail !== 0 && typeof type === 'string' && type !== '';
}

/**
 * The handlers for an element whose key names its turn. They drop the click of a press that began before the element was
 * there, and the clicks of a held Enter. A menu makes a click of its own when a press from elsewhere ends on an entry, as
 * when a person drags from the menu's button, so they drop that release too. React sends them the events of the menus
 * inside, wherever those are on the page.
 *
 * @param opened - Whether a press outside the element opened the menu in it, so that press may end on an entry.
 */
export function useTurnPress(opened = false) {
  const pressed = useRef(false);
  return useMemo(
    () => ({
      onPointerDownCapture: () => {
        pressed.current = true;
      },
      onPointerUpCapture: (event: PointerEvent) => {
        if (!pressed.current && !opened) event.stopPropagation();
      },
      onClickCapture: (event: MouseEvent) => {
        if (pressed.current || !byPointer(event)) return;
        event.preventDefault();
        event.stopPropagation();
      },
      onKeyDownCapture: (event: KeyboardEvent) => {
        if (!event.repeat || event.key !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation();
      },
    }),
    [opened],
  );
}

/**
 * Controls that belong to a turn. Give it a key from {@link useTurnKeys}. It takes no part in the layout.
 *
 * @param props.opened - As {@link useTurnPress} takes it.
 */
export function TurnControls({ opened, children }: { opened?: boolean; children: ReactNode }) {
  return (
    <div className={styles.turnControls} {...useTurnPress(opened)}>
      {children}
    </div>
  );
}
