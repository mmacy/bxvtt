/**
 * Reads a turn's previews for the battle screen's guidance: whom to show next, what a command would leave undone,
 * and which exits are one doorway. Nothing here decides what a member may do. The previews do that, and bxapi has
 * the last word on every command. Ported from bxarena's `tactics.js`.
 */
import type {
  Rejection,
  TacticalAttackOption,
  TacticalExitOption,
  TacticalTurnPreview,
  TacticalView,
} from '@bxvtt/shared/bxapi';
import { PHASES, hasWork, type Phase, type Work } from '@bxvtt/shared/protocol';
import { keyOfSquare } from './board/util';

export {
  asPhase,
  hasWork,
  PHASES,
  usable,
  wantsTargets,
  work,
  type Phase,
  type Work,
} from '@bxvtt/shared/protocol';

/**
 * The verb of an attack, from the option's own fields: a shot from a stack of ammunition is shot, a missile with no
 * ammunition is thrown, and a blow in melee is an attack.
 */
export function attackVerb(
  attack: Pick<TacticalAttackOption, 'kind' | 'ammunition_id'>,
): 'Shoot' | 'Throw' | 'Attack' {
  if (attack.kind !== 'missile') return 'Attack';
  return attack.ammunition_id ? 'Shoot' : 'Throw';
}

/** The phase an attack option belongs to. */
export function attackPhase(attack: Pick<TacticalAttackOption, 'kind'>): Phase {
  return attack.kind === 'missile' ? 'missiles' : 'melee';
}

/**
 * Choose the member to show after a command.
 *
 * The selected member stays while they have something to do. Under phases, that means something in the phase the
 * party's turn has reached, so the selection walks through everyone who can still move before it shows an attacker.
 *
 * @param state.acting - The members the person may command who may act now, in the round's order.
 * @param state.selected - The member selected now.
 * @param state.phase - The phase of the party's turn, or `null` when the turn has no phases.
 * @param state.workOf - What a member can still do.
 */
export function nextMember({
  acting,
  selected,
  phase,
  workOf,
}: {
  acting: readonly string[];
  selected: string | null;
  phase: Phase | null;
  workOf: (id: string) => Work;
}): string | null {
  if (acting.length === 0) return selected;
  const start = Math.max(0, selected === null ? 0 : acting.indexOf(selected));
  const order = [...acting.slice(start), ...acting.slice(0, start)];
  if (phase) {
    for (const stage of PHASES.slice(PHASES.indexOf(phase))) {
      const found = order.find((id) => workOf(id)[stage]);
      if (found) return found;
    }
  } else {
    const found = order.find((id) => hasWork(workOf(id)));
    if (found) return found;
  }
  return order[0] ?? selected;
}

/**
 * List what an action would leave undone under phases: the members, other than the one who acts, who still have
 * something to do in a phase that the action passes.
 *
 * @returns One entry for each passed phase that leaves someone behind.
 */
export function leftBehind({
  acting,
  actor,
  phase,
  actionPhase,
  workOf,
}: {
  acting: readonly string[];
  actor: string;
  phase: Phase | null;
  actionPhase: Phase;
  workOf: (id: string) => Work;
}): { phase: Phase; ids: string[] }[] {
  if (!phase) return [];
  const from = PHASES.indexOf(phase);
  const to = PHASES.indexOf(actionPhase);
  const passed: { phase: Phase; ids: string[] }[] = [];
  for (const stage of PHASES.slice(from, Math.max(from, to))) {
    const ids = acting.filter((id) => id !== actor && workOf(id)[stage]);
    if (ids.length > 0) passed.push({ phase: stage, ids });
  }
  return passed;
}

export type Side4 = 'north' | 'east' | 'south' | 'west';

const STEPS: Record<string, readonly [number, number]> = {
  north: [0, -1],
  south: [0, 1],
  east: [1, 0],
  west: [-1, 0],
};

/** The square on the far side of a square's edge. */
export function beyond([x, y]: readonly [number, number], side: string): [number, number] {
  const [dx, dy] = STEPS[side] ?? [0, 0];
  return [x + dx, y + dy];
}

/** Split an exit's key, like `"28,19:west"`, into its square and its side. */
export function exitEdge(key: string): { square: [number, number]; side: string } {
  const [cell = '', side = ''] = key.split(':');
  const [x = 0, y = 0] = cell.split(',').map(Number);
  return { square: [x, y], side };
}

/**
 * The side of the member's square that an exit lies on, as a compass word. An edge key always names the north or west
 * edge of a square, so an exit on a member's south or east side is written as the neighbouring square's north or west
 * edge. The option's own square says which square the member crosses from.
 */
export function exitSide(option: Pick<TacticalExitOption, 'exit' | 'square'>): string {
  const { square, side } = exitEdge(option.exit);
  const own = square[0] === option.square[0] && square[1] === option.square[1];
  if (own) return side;
  return side === 'north' ? 'south' : side === 'west' ? 'east' : side;
}

/** Which end of its side a doorway is nearer, when a side has more than one: `north`, `south`, `west`, `east`, or `middle`. */
export type DoorwayEnd = 'north' | 'south' | 'west' | 'east' | 'middle';

/** A doorway: exits on the same side of squares that touch. */
export interface Doorway {
  side: string;
  /** The cheapest exit of the doorway. */
  best: TacticalExitOption;
  options: TacticalExitOption[];
  /** The end of the side the doorway is nearer, or `null` when it is the only doorway on its side. */
  end: DoorwayEnd | null;
}

/** The end of its side that each exit's doorway is nearer, by the exit's key. `null` for a side with one doorway. */
export type ExitEnds = ReadonlyMap<string, DoorwayEnd | null>;

const OPPOSITE: Record<string, string> = { north: 'south', south: 'north', west: 'east', east: 'west' };

/**
 * Names the end of its side that each doorway of the battlefield is nearer, from all the battlefield's exits that the
 * party knows, and not from the ones a member can reach this turn. So a label never changes from turn to turn, and a
 * doorway never takes two labels. A side with one doorway has no end.
 *
 * An edge key names the north or west edge of a square, so the side of the battlefield it lies on is the side of
 * whichever of its two squares the party has seen. A key with both squares seen, or neither, takes its side from the
 * member's own exit option.
 *
 * @param view - The tactical view, for the exits, the squares seen, and the squares that block.
 * @param preview - The member's turn, for the side of an exit whose squares don't say.
 */
export function exitEnds(
  view: Pick<TacticalView, 'exits' | 'seen' | 'combatants' | 'blocked'> &
    Partial<Pick<TacticalView, 'origin' | 'width' | 'height'>>,
  preview: Pick<TacticalTurnPreview, 'exits'> | undefined,
): ExitEnds {
  const known = new Set([
    ...(view.seen ?? []).map((square) => keyOfSquare(square)),
    ...view.combatants.map((entry) => keyOfSquare(entry.square)),
  ]);
  const blocked = new Set(view.blocked.map((square) => keyOfSquare(square)));
  const [x, y] = view.origin ?? [0, 0];
  const inside = (square: readonly [number, number]) => {
    if (view.seen == null && view.width != null && view.height != null)
      return square[0] >= x && square[0] < x + view.width && square[1] >= y && square[1] < y + view.height;
    return known.has(keyOfSquare(square)) && !blocked.has(keyOfSquare(square));
  };
  const own = new Map((preview?.exits ?? []).map((option) => [option.exit, exitSide(option)]));
  const keys = [...new Set([...view.exits, ...own.keys()])];
  const edges = keys.map((key) => {
    const { square, side } = exitEdge(key);
    const vertical = side === 'west';
    const other: [number, number] = vertical ? [square[0] - 1, square[1]] : [square[0], square[1] - 1];
    const here = inside(square);
    const there = inside(other);
    const compass =
      here && !there ? side : there && !here ? (OPPOSITE[side] ?? side) : (own.get(key) ?? side);
    return { key, compass, line: vertical ? square[0] : square[1], at: vertical ? square[1] : square[0] };
  });
  // A doorway is a run of exits on one line of one side, in squares that touch.
  const doors: { compass: string; at: number; keys: string[] }[] = [];
  const sorted = [...edges].sort(
    (a, b) => a.compass.localeCompare(b.compass) || a.line - b.line || a.at - b.at,
  );
  let last: (typeof edges)[number] | undefined;
  for (const edge of sorted) {
    const run = doors[doors.length - 1];
    if (run && last && last.compass === edge.compass && last.line === edge.line && edge.at - last.at <= 1) {
      run.keys.push(edge.key);
    } else {
      doors.push({ compass: edge.compass, at: edge.at, keys: [edge.key] });
    }
    last = edge;
  }
  const ends = new Map<string, DoorwayEnd | null>();
  for (const compass of new Set(doors.map((door) => door.compass))) {
    const onSide = doors.filter((door) => door.compass === compass).sort((a, b) => a.at - b.at);
    const vertical = compass === 'west' || compass === 'east';
    onSide.forEach((door, index) => {
      const end: DoorwayEnd | null =
        onSide.length < 2
          ? null
          : index === 0
            ? vertical
              ? 'north'
              : 'west'
            : index === onSide.length - 1
              ? vertical
                ? 'south'
                : 'east'
              : 'middle';
      for (const key of door.keys) ends.set(key, end);
    });
  }
  return ends;
}

/**
 * Group a preview's exits by doorway: exits on the same side of squares that touch are one way out. Each way takes
 * the end of its side from `ends`, which comes from every exit of the battlefield.
 *
 * @returns Each doorway with its cheapest exit, nearest first.
 */
export function doorways(exits: readonly TacticalExitOption[], ends?: ExitEnds): Doorway[] {
  const groups: { side: string; options: TacticalExitOption[] }[] = [];
  const sorted = [...exits].sort((a, b) => a.square[0] - b.square[0] || a.square[1] - b.square[1]);
  for (const option of sorted) {
    const side = exitSide(option);
    const near = groups.find(
      (group) =>
        group.side === side &&
        group.options.some(
          (other) =>
            Math.abs(other.square[0] - option.square[0]) + Math.abs(other.square[1] - option.square[1]) === 1,
        ),
    );
    if (near) near.options.push(option);
    else groups.push({ side, options: [option] });
  }
  const ways = groups.map((group) => {
    const best = group.options.reduce((a, b) => (a.cost <= b.cost ? a : b));
    return { ...group, best, end: ends?.get(best.exit) ?? null };
  });
  return ways.sort((a, b) => a.best.cost - b.best.cost);
}

/** A rejection's code, for tests and callers that only compare codes. */
export function rejectionCode(rejection: Rejection | null | undefined): string | null {
  return rejection?.code ?? null;
}
