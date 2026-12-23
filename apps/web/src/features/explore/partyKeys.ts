/**
 * The arrow keys while exploring, as in a first-person dungeon: the up arrow steps the party forward, the left and
 * right arrows turn it a quarter turn, and the down arrow turns it around. A press either turns the party or moves
 * it, never both. The map stays north up, and the party marker shows the facing.
 *
 * bxapi has no step that keeps the party's facing, so the keys offer no step backward. `move_party` names a compass
 * direction and `turn_party` names the facing to take, so each press works out its direction from the party's
 * facing at the moment it sends, after the press before it has its answer. A turn followed at once by a forward press
 * therefore steps the new way.
 */
import type { Direction } from '@/map';

/** What an arrow key asks of the party. */
export type PartyKey = 'forward' | 'left' | 'right' | 'around';

const KEYS: Readonly<Record<string, PartyKey>> = {
  ArrowUp: 'forward',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowDown: 'around',
};

/** What an arrow key asks of the party, or `null` for another key. Letters stay with the app's shortcuts. */
export function partyKey(event: Pick<KeyboardEvent, 'key'>): PartyKey | null {
  return KEYS[event.key] ?? null;
}

const CLOCKWISE: readonly Direction[] = ['north', 'east', 'south', 'west'];
const QUARTERS: Readonly<Record<Exclude<PartyKey, 'forward'>, number>> = { right: 1, around: 2, left: 3 };

/** The facing a turn key leaves the party with, from the facing it has now. */
export function turnedFacing(facing: Direction, key: Exclude<PartyKey, 'forward'>): Direction {
  const index = CLOCKWISE.indexOf(facing);
  return CLOCKWISE[(index + QUARTERS[key]) % CLOCKWISE.length] ?? facing;
}

/** The most fresh presses that wait behind the one on its way. More are dropped. */
export const MAX_WAITING_KEYS = 3;

/** What a step toward a side of the party's square did. */
export type MoveOutcome = 'step' | 'door';

export interface PartyKeyActions {
  /** The party's facing now, from the latest game state, or `null` when the party isn't on a dungeon cell. */
  facing: () => Direction | null;
  /** Whether the viewer may step the party now. */
  canMove: () => boolean;
  /** Whether the viewer may turn the party now. */
  canTurn: () => boolean;
  /**
   * Steps the party one square. Resolves once the step has its answer and the game state holds it, to `door` when the
   * step opened a door and the party stayed.
   */
  move: (direction: Direction, options: { repeatable: boolean }) => Promise<MoveOutcome>;
  /** Turns the party in place. Resolves once the turn has its answer and the game state holds it. */
  turn: (facing: Direction, options: { repeatable: boolean }) => Promise<unknown>;
}

export interface PartyKeys {
  /**
   * Handles one key press. Fresh presses wait their turn in order, up to {@link MAX_WAITING_KEYS}. A held up arrow
   * steps again only while nothing else is on its way, so holding it never stacks up steps. A held turn key turns
   * once. After a step opens a door and the party stays, the held key does nothing more, so going in takes a press of
   * its own.
   *
   * @param repeat - Whether the press is the keyboard's repeat of a held key.
   */
  press: (key: PartyKey, repeat: boolean) => void;
}

/**
 * Creates the handler for the party's arrow keys. It sends one command at a time and works out each command's
 * direction from the party's facing when that command's turn comes.
 */
export function createPartyKeys(actions: PartyKeyActions): PartyKeys {
  const waiting: PartyKey[] = [];
  let running = false;
  let atDoor = false;

  /** Sends one press. Returns `false` when the party can no longer take it, which ends the presses waiting too. */
  const send = async (key: PartyKey, repeatable: boolean): Promise<boolean> => {
    const facing = actions.facing();
    if (facing === null) return false;
    if (key === 'forward') {
      if (!actions.canMove()) return false;
      atDoor = (await actions.move(facing, { repeatable })) === 'door';
      return true;
    }
    if (!actions.canTurn()) return false;
    await actions.turn(turnedFacing(facing, key), { repeatable });
    return true;
  };

  const drain = async () => {
    running = true;
    try {
      for (let key = waiting.shift(); key !== undefined; key = waiting.shift()) {
        if (!(await send(key, false))) waiting.length = 0;
      }
    } finally {
      running = false;
    }
  };

  return {
    press(key, repeat) {
      if (repeat) {
        if (key !== 'forward' || running || waiting.length > 0 || atDoor) return;
        running = true;
        void send(key, true).finally(() => {
          running = false;
          if (waiting.length > 0) void drain();
        });
        return;
      }
      atDoor = false;
      if (waiting.length >= MAX_WAITING_KEYS) return;
      waiting.push(key);
      if (!running) void drain();
    },
  };
}
