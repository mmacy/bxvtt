/**
 * The party's light and food left, and whether it has no water, as badges: in the top bar on a wide screen, and at the top
 * of the party panel on a phone. Every number comes from bxapi's `PlayerView.supplies`. The client only converts rounds to hours,
 * turns, or rounds, by the clock's own arithmetic. While the game's hunger rule (`Ruleset.deprivation_penalties`) is
 * off, nobody goes hungry or thirsty, so the food badge only counts days and the water badge doesn't show.
 */
import type { MemberView, SuppliesView } from '@bxvtt/shared/bxapi';
import { ROUNDS_PER_TURN, count, joinList } from '@bxvtt/shared/text';
import { isEndedMode, isUnlit, partyLightFrom, useHungerRule, usePartyDaylit, useShownGame } from '@/app';
import { useMapFeedback } from '@/features/explore';
import { Badge, Popover, SectionLabel, Tooltip, type BadgeTone } from '@/ui';
import { useShownClock } from './clock';
import styles from './table.module.css';

/** Rounds in an hour: six turns of 10 minutes. */
const ROUNDS_PER_HOUR = 6 * ROUNDS_PER_TURN;

/** What one supply badge shows. */
export interface SupplyBadge {
  /** The badge text, such as `6 hours` or `No food`. */
  text: string;
  tone: BadgeTone;
  /** The tooltip, which is also the badge's description. Left out where the badge says it all. */
  tooltip?: string;
}

/**
 * A time of light in the unit the clock uses for it: whole hours from one hour, turns from one turn, and rounds below
 * that. Turns go to the nearest one, as on the map's light chip, so the two agree. Zero is `none`.
 *
 * @param rounds - The rounds of light.
 */
export function lightTime(rounds: number): string {
  if (rounds >= ROUNDS_PER_HOUR) return count(Math.floor(rounds / ROUNDS_PER_HOUR), 'hour');
  if (rounds >= ROUNDS_PER_TURN) return count(Math.round(rounds / ROUNDS_PER_TURN), 'turn');
  if (rounds > 0) return count(rounds, 'round');
  return 'none';
}

/**
 * The light badge: the light burning now plus the spare torches and oil the party can light now. On a level or a
 * hex lit by daylight, it shows that time in the neutral tone, and no badge at all when there is none, so it never warns of no
 * light where daylight lights the way. In the dark, the time is what the party carries to light, "26 hours spare", whether
 * or not anyone can light it now, which the tone and the tooltip say.
 *
 * @param supplies - The player view's `supplies`.
 * @param ambient - Whether daylight or a campfire lights the party.
 * @param unlit - Whether the party stands in a dungeon or on a hex with no light, from `isUnlit`.
 */
export function lightBadge(supplies: SuppliesView, ambient = false, unlit = false): SupplyBadge | null {
  if (supplies.light_permanent) return { text: 'Permanent', tone: 'neutral' };
  const burning = supplies.light_burning_rounds;
  const reserve = supplies.light_reserve_rounds;
  const total = burning + (supplies.light_reserve_usable ? reserve : 0);
  if (ambient && total === 0) return null;
  const spare = unlit && reserve > 0;
  const text = spare ? `${lightTime(reserve)} spare` : total === 0 ? 'No light' : lightTime(total);
  const stranded = !supplies.light_reserve_usable && reserve > 0;
  const tone: BadgeTone = ambient
    ? 'neutral'
    : total === 0 && !spare
      ? 'danger'
      : stranded || total < ROUNDS_PER_HOUR
        ? 'warning'
        : 'neutral';
  const details = [
    ...(burning > 0 ? [`Burning · ${lightTime(burning)}.`] : []),
    ...(stranded
      ? ['No one can light the spare torches or oil.']
      : reserve > 0
        ? [`Spare · ${lightTime(reserve)}.`]
        : []),
  ];
  return { text, tone, ...(details.length > 0 && { tooltip: details.join(' ') }) };
}

/** The names of the members with these ids, as a list in the party's words. */
function namesOf(ids: readonly string[], party: readonly Pick<MemberView, 'id' | 'name'>[]): string {
  return joinList(ids.map((id) => party.find((member) => member.id === id)?.name ?? 'A party member'));
}

/**
 * The food badge: the days the party's rations last, `Short` in the warning tone when the party carries too few
 * rations for everyone to eat tomorrow, the warning tone at one day, and the danger tone only when the party carries
 * no rations. The party eats from its rations together, so `food_days` is the only count. With the hunger rule off,
 * it shows the days, or `No food`, in the neutral tone.
 *
 * @param supplies - The player view's `supplies`.
 * @param party - The party, to name the members who go hungry first.
 * @param inTown - Whether the party is in town, where the next day out is the first day out of town.
 * @param hunger - Whether the game's hunger rule is on.
 * @param onTheWay - Whether the party is in the wilderness, an encounter, or a fight, where the tooltip counts the days and
 *   names nobody.
 */
export function foodBadge(
  supplies: SuppliesView,
  party: readonly Pick<MemberView, 'id' | 'name'>[],
  inTown = false,
  hunger = true,
  onTheWay = false,
): SupplyBadge {
  if (supplies.rations === 0) {
    return { text: 'No food', tone: hunger ? 'danger' : 'neutral' };
  }
  const when = inTown ? 'on the first day out of town' : 'tomorrow';
  const days = supplies.food_days;
  const text = count(days, 'day');
  const short = supplies.food_short_first_ids;
  if (days === 0) {
    if (!hunger) return { text, tone: 'neutral' };
    const tooltip = onTheWay
      ? `${text} of food`
      : short.length > 0
        ? `${namesOf(short, party)} ${short.length === 1 ? 'goes' : 'go'} hungry ${when}.`
        : undefined;
    return { text: 'Short', tone: 'warning', ...(tooltip !== undefined && { tooltip }) };
  }
  // One day is the last day of food, so it warns while hunger has a cost.
  return { text, tone: hunger && days === 1 ? 'warning' : 'neutral' };
}

/**
 * The water badge: `No water` when no living member carries a waterskin, or `null` when one does or the hunger rule
 * is off. One waterskin waters the whole party and is never used up, so water has no countdown.
 *
 * @param supplies - The player view's `supplies`.
 * @param hunger - Whether the game's hunger rule is on.
 */
export function waterBadge(supplies: SuppliesView, hunger = true): SupplyBadge | null {
  // `water_short_ids` names every living member when none carries a waterskin, and nobody otherwise.
  if (!hunger || (supplies.water_short_ids ?? []).length === 0) return null;
  return { text: 'No water', tone: 'danger' };
}

/**
 * One badge with its tooltip, focusable so a keyboard user reaches the tooltip, as the clock is. With `popover`, the
 * badge is a button that opens the same sentence in a popover instead, because a tap on a phone opens no tooltip. A badge
 * with no tooltip is plain text.
 */
function SupplyItem({
  label,
  icon,
  badge,
  popover = false,
}: {
  label: string;
  icon: 'torch' | 'food' | 'water';
  badge: SupplyBadge;
  popover?: boolean;
}) {
  const content = (
    <Badge tone={badge.tone} icon={icon}>
      <span className={styles.srOnly}>{label}: </span>
      {badge.text}
    </Badge>
  );
  if (badge.tooltip === undefined) return <span className={styles.supply}>{content}</span>;
  if (popover) {
    return (
      <Popover
        label={label}
        side="bottom"
        align="start"
        trigger={
          <button type="button" className={styles.supplyButton} aria-label={`${label}: ${badge.text}`}>
            {content}
          </button>
        }
      >
        <p className={styles.supplyText}>{badge.tooltip}</p>
      </Popover>
    );
  }
  return (
    <Tooltip content={badge.tooltip}>
      <span className={styles.supply} tabIndex={0}>
        {content}
      </span>
    </Tooltip>
  );
}

/** The supply badges from the player view, or nothing when the view states no supplies. */
function SupplyBadges({ popover = false }: { popover?: boolean }) {
  const { view } = useShownGame();
  const hunger = useHungerRule();
  const noLightOnMap = useMapFeedback((s) => s.noLightOnMap);
  // During a battle's playback, the clock shows the moment on the board, and the light warning follows it.
  const daylit = usePartyDaylit(useShownClock()?.daytime);
  const supplies = view?.supplies;
  if (view === null || supplies === null || supplies === undefined || isEndedMode(view.mode)) return null;
  const inTown = view.mode === 'town';
  const water = waterBadge(supplies, hunger);
  const inDungeon = view.location.kind === 'dungeon';
  const ambient = daylit || view.party_light === 'campfire';
  const unlit = view.location.kind !== 'town' && isUnlit(partyLightFrom(view.effects, view.party), ambient);
  const badge = lightBadge(supplies, ambient, unlit);
  // The map's chip already says "No light" beside the map, and a phone's party panel covers the map.
  const light =
    inDungeon && unlit && noLightOnMap && !popover && supplies.light_reserve_rounds === 0 ? null : badge;
  return (
    <>
      {light !== null && <SupplyItem label="Light left" icon="torch" badge={light} popover={popover} />}
      <SupplyItem
        label="Food left"
        icon="food"
        badge={foodBadge(supplies, view.party, inTown, hunger, view.mode !== 'exploring' && !inTown)}
        popover={popover}
      />
      {water !== null && <SupplyItem label="Water" icon="water" badge={water} popover={popover} />}
    </>
  );
}

/** Whether the party owes a full day of rest after its marches, in every mode and at every width. */
export function RestOwed() {
  const { view } = useShownGame();
  if (view?.travel?.day.rest_owed !== true || isEndedMode(view.mode)) return null;
  return <Badge tone="warning">Rest owed</Badge>;
}

/** Whether the player view states supplies that the badges show now. */
function useShowsSupplies(): boolean {
  const { view } = useShownGame();
  return view !== null && view.supplies !== null && view.supplies !== undefined && !isEndedMode(view.mode);
}

/** The supply badges in the top bar, after the clock. A phone shows them in the party panel instead. */
export function TopBarSupplies() {
  if (!useShowsSupplies()) return null;
  return (
    <span className={styles.topBarSupplies}>
      <SupplyBadges />
    </span>
  );
}

/**
 * The supply badges as the first row of the party panel, on a phone only, where the top bar has no room. A badge
 * with a sentence opens it in a popover on a tap.
 */
export function PartySupplies() {
  if (!useShowsSupplies()) return null;
  return (
    <div className={styles.partySupplies}>
      <SectionLabel level="none">Supplies</SectionLabel>
      <SupplyBadges popover />
    </div>
  );
}
