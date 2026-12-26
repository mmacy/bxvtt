/**
 * Reads the phases of the party's turn on a grid, and what each acting member can still do in them, from bxapi's turn
 * previews. The browser asks before an action ends a phase that someone still needs, and the server tells who the turn
 * waits for. Nothing here decides what a member may do.
 */
import type { EncounterGroupView, TacticalMagicOption, TacticalTurnPreview, TacticalView } from '../bxapi';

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

/** Whether the party sees undead, which is when turning them is worth a reminder. */
export function partySeesUndead(
  view: TacticalView,
  groups: readonly EncounterGroupView[] | undefined,
): boolean {
  const seen = new Set(view.combatants.map((combatant) => combatant.group_id));
  return (groups ?? []).some((group) => seen.has(group.id) && (group.categories ?? []).includes('undead'));
}

/**
 * The acting members whom the party's turn waits for now: those with something to do in the earliest phase in which any
 * acting member has something to do. A member with something to do only in a later phase waits for them. Members with
 * nothing left to do come last. A turn with no phases waits for everyone who acts.
 *
 * @param turn.acting - The members who may act now.
 * @param turn.phase - The phase of the party's turn, or `null` when the turn has no phases.
 * @param turn.workOf - What a member can still do, from {@link work}.
 */
export function membersDue({
  acting,
  phase,
  workOf,
}: {
  acting: readonly string[];
  phase: Phase | null;
  workOf: (id: string) => Work;
}): string[] {
  if (phase === null) return [...acting];
  const place = (id: string) => {
    const found = workOf(id);
    const at = PHASES.findIndex((stage) => found[stage]);
    return at < 0 ? PHASES.length : at;
  };
  const first = Math.min(...acting.map(place));
  return acting.filter((id) => place(id) === first);
}
