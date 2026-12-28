/** What a rest will do, from the player view's `rests`, for the rest card to say before the party rests. */
import type { RestView } from '@bxvtt/shared/bxapi';
import type { PlayerView } from '@bxvtt/shared/protocol';
import { marchTime } from '@/hexmap';
import { joinList, restKindLabel } from '@bxvtt/shared/text';

/** A kind of rest. */
export type RestKind = RestView['kind'];

/** The rounds that each day after the first adds to `ends_clock_rounds`, as bxapi's description of that field says. */
const ROUNDS_EACH_FURTHER_DAY = 8640;

/** The parts of the player view that say what a rest will do. */
export type RestingParty = Pick<PlayerView, 'rests' | 'party' | 'supplies' | 'location' | 'travel'>;

/** What a rest will do. */
export interface RestPreview {
  /** Where the clock will stand when the rest ends. */
  endsClockRounds: number;
  /** Who heals, and how much when a field says, or `null` when nobody does. */
  heals: string | null;
  /** The penalties that the rest lifts, or `null` for none. */
  lifts: string | null;
  /** How many times the party eats during the rest, or 0 for no meal. */
  meals: number;
  /** In a game with a map, how many days the party has marched since its last full day of rest, or `null`. */
  marchingDays: number | null;
  /** The sentences that are true of the rest, in the order the card lists them. */
  notes: string[];
}

/** The kinds of rest that the card offers: a night and days, and one turn away from town. */
export function restKinds(view: RestingParty): RestKind[] {
  const kinds = view.rests.map((rest) => rest.kind);
  return view.location.kind === 'town' ? kinds.filter((kind) => kind !== 'turn') : kinds;
}

const KINDS: Record<RestKind, string> = { turn: 'Turn', night: 'Night', day: 'Full day' };

/** How long a kind of rest takes, as the view says it: "10 minutes", or "22 hours" for a night that lasts until dawn. */
export function restTime(rests: readonly Pick<RestView, 'kind' | 'rounds'>[], kind: RestKind): string {
  const rounds = rests.find((rest) => rest.kind === kind)?.rounds;
  return rounds === undefined ? restKindLabel(kind) : marchTime(rounds);
}

/**
 * The label of a rest on the card: its kind and its time, "Night · 8 hours". A night outdoors can last as long as a full
 * day, and only the full day pays what the party owes after a march, so the time alone doesn't tell the two apart.
 */
export function restLabel(rests: readonly Pick<RestView, 'kind' | 'rounds'>[], kind: RestKind): string {
  return `${KINDS[kind]} · ${restTime(rests, kind)}`;
}

/**
 * Says what a rest will do.
 *
 * @param view - The player view.
 * @param kind - The kind of rest.
 * @param days - How many days a rest of the kind `day` lasts.
 * @param hunger - Whether the game's hunger rule is on (`Ruleset.deprivation_penalties`).
 * @returns The preview, or `null` when the view has no rest of the kind.
 */
export function previewRest(
  view: RestingParty,
  kind: RestKind,
  days: number,
  hunger: boolean,
): RestPreview | null {
  const rest = view.rests.find((other) => other.kind === kind);
  if (rest === undefined) return null;
  const length = kind === 'day' ? days : 1;
  const names = rest.heals.flatMap((id) => view.party.find((member) => member.id === id)?.name ?? []);
  // The dice are the first day's, and no field has the healing of the days after it.
  const amount =
    length > 1 || rest.healing_dice == null
      ? ''
      : `, ${rest.healing_dice} hit points${names.length > 1 ? ' each' : ''}`;
  const lifts = [
    ...(rest.clears_fatigue ? ['fatigue'] : []),
    ...(rest.clears_exhaustion ? ['exhaustion'] : []),
  ].join(' and ');

  const notes: string[] = [];
  if (rest.counts_as_sleep && view.party.some((member) => member.needs_sleep_to_prepare))
    notes.push('Spell casters can prepare spells.');
  if (rest.can_be_interrupted) notes.push('Monsters can interrupt the rest.');
  // Going short ends a rest of several days early, and costs the party something shorter only under the hunger rule.
  // Each day after the first has one feeding, whatever the first has.
  const feedings = rest.feedings + (length - 1);
  const { supplies } = view;
  if (view.location.kind === 'town' && supplies && feedings > 0 && supplies.food_days > 0)
    notes.push('The party eats its own rations.');
  if (view.location.kind !== 'town' && supplies && feedings > 0 && (length > 1 || hunger)) {
    if (feedings > supplies.food_days)
      notes.push("The party doesn't have enough rations for the whole rest.");
    if (view.location.kind === 'dungeon' && supplies.water_short_ids.length > 0)
      notes.push('The party has no water.');
  }
  return {
    endsClockRounds: rest.ends_clock_rounds + (length - 1) * ROUNDS_EACH_FURTHER_DAY,
    heals: names.length === 0 ? null : `${joinList(names)}${amount}`,
    lifts: lifts === '' ? null : `${lifts.charAt(0).toUpperCase()}${lifts.slice(1)}`,
    meals: feedings,
    marchingDays: view.travel?.day.days_since_rest ?? null,
    notes,
  };
}
