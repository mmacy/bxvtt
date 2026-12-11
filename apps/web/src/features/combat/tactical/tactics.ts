/**
 * Reads a turn's previews for the battle screen's guidance: whom to show next, what a command would leave undone,
 * and which exits are one doorway. Nothing here decides what a member may do. The previews do that, and bxapi has
 * the last word on every command. Ported from bxarena's `tactics.js`.
 */
import type {
  Rejection,
  TacticalAttackOption,
  TacticalExitOption,
  TacticalMagicOption,
  TacticalTurnPreview,
} from '@bxvtt/shared/bxapi';

/** The phases of a side's turn under side initiative in phases, in the order osrlib's `TacticalRound.phase` gives. */
export const PHASES = ['movement', 'missiles', 'spells', 'melee'] as const;

export type Phase = (typeof PHASES)[number];

/** What a member can still do, by phase. */
export type Work = Record<Phase, boolean>;

const NO_WORK: Work = { movement: false, missiles: false, spells: false, melee: false };

/** Reads a phase name off bxapi's `phase` field, or `null` for a turn with no phases. */
export function asPhase(phase: string | null | undefined): Phase | null {
  return (PHASES as readonly string[]).includes(phase ?? '') ? (phase as Phase) : null;
}

/**
 * How many targets a spell that takes several asks for, or `null` for any other option. Such an option lists no
 * targets of its own, and its rejection says how many the spell wants.
 */
export function wantsTargets(option: Pick<TacticalMagicOption, 'rejection'>): number | null {
  const rejection = option.rejection;
  if (rejection?.code !== 'magic.cast.target_count') return null;
  const expected = rejection.params?.['expected'];
  return typeof expected === 'number' ? expected : null;
}

/** Whether the session would take a magic option now, with a target, an aim, or nothing. */
export function usable(option: TacticalMagicOption): boolean {
  if (wantsTargets(option) !== null) return true;
  if (option.rejection) return false;
  return Boolean(option.aim) || option.accepted_untargeted || option.targets.length > 0;
}

/** The phase an attack option belongs to. */
export function attackPhase(attack: Pick<TacticalAttackOption, 'kind'>): Phase {
  return attack.kind === 'missile' ? 'missiles' : 'melee';
}

/**
 * Say which phases a member still has something worth a reminder in.
 *
 * @param preview - The member's turn preview.
 * @param facts.moved - Whether the member has moved this round.
 * @param facts.undead - Whether the party sees an undead group, which is when turning is worth a reminder.
 */
export function work(
  preview: TacticalTurnPreview | undefined,
  { moved = false, undead = false }: { moved?: boolean; undead?: boolean } = {},
): Work {
  if (!preview || preview.rejection) return NO_WORK;
  const magic = preview.magic.filter(usable);
  return {
    movement: !moved && preview.moves.length > 0,
    missiles: preview.attacks.some((attack) => attack.kind === 'missile'),
    spells:
      magic.some((option) => option.action === 'cast' || (option.action === 'use_item' && option.spell_id)) ||
      (undead && magic.some((option) => option.action === 'turn_undead')),
    melee: preview.attacks.some((attack) => attack.kind === 'melee'),
  };
}

/** Whether a member has anything left that's worth a reminder before their turn ends. */
export function hasWork(found: Work): boolean {
  return found.movement || found.missiles || found.spells || found.melee;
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

/** A doorway: exits on the same side of squares that touch. */
export interface Doorway {
  side: string;
  /** The cheapest exit of the doorway. */
  best: TacticalExitOption;
  options: TacticalExitOption[];
}

/**
 * Group a preview's exits by doorway: exits on the same side of squares that touch are one way out.
 *
 * @returns Each doorway with its cheapest exit, nearest first.
 */
export function doorways(exits: readonly TacticalExitOption[]): Doorway[] {
  const groups: { side: string; options: TacticalExitOption[] }[] = [];
  const sorted = [...exits].sort((a, b) => a.square[0] - b.square[0] || a.square[1] - b.square[1]);
  for (const option of sorted) {
    const { side } = exitEdge(option.exit);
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
  return groups
    .map((group) => ({
      ...group,
      best: group.options.reduce((a, b) => (a.cost <= b.cost ? a : b)),
    }))
    .sort((a, b) => a.best.cost - b.best.cost);
}

/** A rejection's code, for tests and callers that only compare codes. */
export function rejectionCode(rejection: Rejection | null | undefined): string | null {
  return rejection?.code ?? null;
}
