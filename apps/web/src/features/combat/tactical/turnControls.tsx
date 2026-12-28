/**
 * Keeps each press with the turn in which it began. The controls of a turn, and the menus that they open, have a React key
 * that names the turn ({@link useTurnKeys}), so the next turn has new buttons. The browser clicks no button that a mouse or
 * a key didn't press, but a finger clicks whatever is under it when it lifts. So the new controls drop the click of a
 * press that they didn't get ({@link useTurnPress}), and of one that the fight has moved on from. The board keeps a record of
 * its own for each pointer.
 */
import { useTableStoreApi } from '@/app';
import { useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useReturnState } from './friendOrders';
import { useIndividualInitiative, useMyCombatants, useTacticalView } from './hooks';
import { useTacticalUi } from './state';
import styles from './tactical.module.css';

/** The React keys of the controls that belong to a turn. */
export interface TurnKeys {
  /** The side's turn: the round, and who acts under individual initiative, or the phase under side initiative. */
  turn: string;
  /** The same turn, and a new one when the orders of a member of the user's go to someone else or come back. */
  side: string;
  /**
   * The selected member's part of it, and a new one when the user gets or loses their orders. Under side initiative, the
   * selection moves on while the side's turn lasts.
   */
  member: string;
}

/** The turn that the screen shows, as the keys of its controls. */
export function useTurnKeys(): TurnKeys {
  const view = useTacticalView();
  const individual = useIndividualInitiative();
  const selected = useTacticalUi((s) => s.selected);
  const mine = useMyCombatants();
  const returns = useReturnState((s) => s.times);
  const acting = individual ? view?.acting.join('+') : view?.phase;
  const turn = [view?.round, view?.round_open, acting].join(':');
  const side = `${turn}:${returns}`;
  const yours = selected !== null && mine.includes(selected);
  return { turn, side, member: `${side}:${selected ?? ''}:${yours}` };
}

/** Whether a pointer made the click. A click from a script, a key, or assistive technology has no detail or no pointer. */
function byPointer({ detail, nativeEvent }: MouseEvent): boolean {
  const type = 'pointerType' in nativeEvent ? nativeEvent.pointerType : '';
  return detail !== 0 && typeof type === 'string' && type !== '';
}

/**
 * The handlers for an element whose key names its turn. They drop the click of a press that began before the element was
 * there, or at another revision of the game, with a pointer or with Space, and the clicks of a held Enter. A click with no
 * press behind it, as assistive technology makes, goes through. React sends them the events of the menus inside, wherever
 * those are on the page. A menu itself drops the release of a press that began outside it.
 */
export function useTurnPress() {
  const store = useTableStoreApi();
  /** The game that the last press was made on, or `null` before one. */
  const pressed = useRef<string | null>(null);
  /** The game that Space went down on, or `null` while it's up. */
  const spaced = useRef<string | null>(null);
  return useMemo(() => {
    const onScreen = () => {
      const { game } = store.getState();
      return `${game?.session_id}:${game?.revision}`;
    };
    return {
      onPointerDownCapture: () => {
        pressed.current = onScreen();
      },
      onClickCapture: (event: MouseEvent) => {
        if (pressed.current === onScreen() || !byPointer(event)) return;
        event.preventDefault();
        event.stopPropagation();
      },
      onKeyDownCapture: (event: KeyboardEvent) => {
        if (event.key === ' ' && !event.repeat) spaced.current = onScreen();
        if (!event.repeat || event.key !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation();
      },
      onKeyUpCapture: (event: KeyboardEvent) => {
        if (event.key !== ' ') return;
        // The browser clicks the button as Space lifts, unless the event is stopped.
        if (spaced.current !== onScreen()) event.preventDefault();
        spaced.current = null;
      },
    };
  }, [store]);
}

/** Controls that belong to a turn. Give it a key from {@link useTurnKeys}. It takes no part in the layout. */
export function TurnControls({ children }: { children: ReactNode }) {
  return (
    <div className={styles.turnControls} {...useTurnPress()}>
      {children}
    </div>
  );
}
