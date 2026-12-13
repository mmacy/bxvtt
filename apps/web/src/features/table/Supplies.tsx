/**
 * The party's light and food left, and who has no water, as badges: in the top bar on a wide screen, and at the top
 * of the party panel on a phone. Every number comes from bxapi's `PlayerView.supplies`. The client only converts rounds to hours,
 * turns, or rounds, by the clock's own arithmetic. While the game's hunger rule (`Ruleset.deprivation_penalties`) is
 * off, nobody goes hungry or thirsty, so the food badge only counts days and the water badge doesn't show.
 */
import type { MemberView, SuppliesView } from '@bxvtt/shared/bxapi';
import { ROUNDS_PER_TURN, count, joinList } from '@bxvtt/shared/text';
import { useHungerRule, usePartyDaylit, usePlayerView } from '@/app';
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
  /** The tooltip, which is also the badge's description. */
  tooltip: string;
}

/**
 * A time of light in the unit the clock uses for it: whole hours from one hour, whole turns from one turn, and
 * rounds below that. Zero is `none`.
 *
 * @param rounds - The rounds of light.
 */
export function lightTime(rounds: number): string {
  if (rounds >= ROUNDS_PER_HOUR) return count(Math.floor(rounds / ROUNDS_PER_HOUR), 'hour');
  if (rounds >= ROUNDS_PER_TURN) return count(Math.floor(rounds / ROUNDS_PER_TURN), 'turn');
  if (rounds > 0) return count(rounds, 'round');
  return 'none';
}

/**
 * The light badge: the light burning now plus the spare torches and oil the party can light now. On a level lit by
 * daylight, it shows that time in the neutral tone, and no badge at all when there is none, so it never warns of no
 * light where daylight lights the way.
 *
 * @param supplies - The player view's `supplies`.
 * @param daylit - Whether daylight lights the party's level.
 */
export function lightBadge(supplies: SuppliesView, daylit = false): SupplyBadge | null {
  if (supplies.light_permanent) {
    return { text: 'Permanent', tone: 'neutral', tooltip: "A light that doesn't burn out is lit." };
  }
  const burning = supplies.light_burning_rounds;
  const reserve = supplies.light_reserve_rounds;
  const total = burning + (supplies.light_reserve_usable ? reserve : 0);
  if (daylit && total === 0) return null;
  const text = total > 0 ? lightTime(total) : 'No light';
  const stranded = !supplies.light_reserve_usable && reserve > 0;
  const tone: BadgeTone = daylit
    ? 'neutral'
    : total === 0
      ? 'danger'
      : stranded || total < ROUNDS_PER_HOUR
        ? 'warning'
        : 'neutral';
  const tooltip = stranded
    ? `Burning now: ${lightTime(burning)}. No one can light the spare torches and oil now.`
    : `Burning now: ${lightTime(burning)}. Spare torches and oil: ${lightTime(reserve)}.`;
  return { text, tone, tooltip };
}

/** The names of the members with these ids, as a list in the party's words. */
function namesOf(ids: readonly string[], party: readonly Pick<MemberView, 'id' | 'name'>[]): string {
  return joinList(ids.map((id) => party.find((member) => member.id === id)?.name ?? 'A party member'));
}

/**
 * The food badge: the days the party's rations last shared out, in the warning tone at one day and when a member's
 * pack is short of that, `Short` in the warning tone when the party carries too few rations for everyone to eat
 * tomorrow, and in the danger tone only when the party carries no rations. With the hunger rule off, it shows the
 * days, or `No food`, in the neutral tone.
 *
 * @param supplies - The player view's `supplies`.
 * @param party - The party, to name the members whose packs are short.
 * @param inTown - Whether the party is in town, where the next day out is the first day out of town.
 * @param hunger - Whether the game's hunger rule is on.
 */
export function foodBadge(
  supplies: SuppliesView,
  party: readonly Pick<MemberView, 'id' | 'name'>[],
  inTown = false,
  hunger = true,
): SupplyBadge {
  if (supplies.rations === 0) {
    return {
      text: 'No food',
      tone: hunger ? 'danger' : 'neutral',
      tooltip: 'No one in the party carries rations.',
    };
  }
  const when = inTown ? 'on the first day out of town' : 'tomorrow';
  if (!hunger) {
    const days = count(supplies.food_days_shared, 'day');
    const tooltip =
      supplies.food_days_shared === 0
        ? `The party carries too few rations for everyone to eat ${when}.`
        : `The party's rations last ${days}.`;
    return { text: days, tone: 'neutral', tooltip };
  }
  const shared = supplies.food_days_shared;
  const own = supplies.food_days;
  const short = supplies.food_short_first_ids;
  const names = namesOf(short, party);
  const one = short.length === 1;
  const carries = one ? 'carries' : 'carry';
  const goes = one ? 'goes' : 'go';
  const text = count(shared, 'day');
  if (shared === 0) {
    return {
      text: 'Short',
      tone: 'warning',
      tooltip: `The party carries too few rations for everyone to eat ${when}. ${names} ${carries} none.`,
    };
  }
  if (own === shared) {
    // One day is the last day of food, so it keeps the warning tone even when no pack is short.
    return {
      text,
      tone: shared === 1 ? 'warning' : 'neutral',
      tooltip: `The party's rations last ${text}.`,
    };
  }
  const lasts = `Shared out, the party's rations last ${text}.`;
  if (own === 0) {
    return {
      text,
      tone: 'warning',
      tooltip: `${lasts} ${names} ${carries} none and ${goes} hungry ${when} unless someone shares.`,
    };
  }
  return {
    text,
    tone: 'warning',
    tooltip: `${lasts} ${names} ${carries} enough for ${count(own, 'day')} and ${goes} hungry after that unless someone shares.`,
  };
}

/**
 * The water badge: the living members who carry no waterskin, or `null` when every living member carries one or the
 * hunger rule is off. A waterskin is never used up, so water has no countdown and the badge states only who is short.
 *
 * @param supplies - The player view's `supplies`.
 * @param party - The party, to name the members who carry no waterskin.
 * @param inTown - Whether the party is in town, where the next day out is the first day out of town.
 * @param hunger - Whether the game's hunger rule is on.
 */
export function waterBadge(
  supplies: SuppliesView,
  party: readonly Pick<MemberView, 'id' | 'name'>[],
  inTown = false,
  hunger = true,
): SupplyBadge | null {
  const short = supplies.water_short_ids ?? [];
  if (!hunger || short.length === 0) return null;
  // No waterskin among the living members means the list names all of them.
  if (supplies.waterskins === 0) {
    return { text: 'No water', tone: 'danger', tooltip: 'No one in the party carries a waterskin.' };
  }
  const one = short.length === 1;
  return {
    text: 'Short',
    tone: 'warning',
    tooltip: `${namesOf(short, party)} ${one ? 'carries' : 'carry'} no waterskin and ${one ? 'goes' : 'go'} thirsty ${inTown ? 'on the first day out of town' : 'tomorrow'}.`,
  };
}

/**
 * One badge with its tooltip, focusable so a keyboard user reaches the tooltip, as the clock is. With `popover`, the
 * badge is a button that opens the same sentence in a popover instead, because a tap on a phone opens no tooltip.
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

/** The modes with a player view in which the badges show: every one but the end of the game. */
const HIDDEN_MODES: readonly string[] = ['game_over', 'victory'];

/** The supply badges from the player view, or nothing when the view states no supplies. */
function SupplyBadges({ popover = false }: { popover?: boolean }) {
  const view = usePlayerView();
  const hunger = useHungerRule();
  // During a battle's playback, the clock shows the moment on the board, and the light warning follows it.
  const daylit = usePartyDaylit(useShownClock()?.daytime);
  const supplies = view?.supplies;
  if (view === null || supplies === null || supplies === undefined || HIDDEN_MODES.includes(view.mode))
    return null;
  const inTown = view.mode === 'town';
  const water = waterBadge(supplies, view.party, inTown, hunger);
  const light = lightBadge(supplies, daylit);
  return (
    <>
      {light !== null && <SupplyItem label="Light left" icon="torch" badge={light} popover={popover} />}
      <SupplyItem
        label="Food left"
        icon="food"
        badge={foodBadge(supplies, view.party, inTown, hunger)}
        popover={popover}
      />
      {water !== null && <SupplyItem label="Water" icon="water" badge={water} popover={popover} />}
    </>
  );
}

/** Whether the player view states supplies that the badges show now. */
function useShowsSupplies(): boolean {
  const view = usePlayerView();
  return (
    view !== null &&
    view.supplies !== null &&
    view.supplies !== undefined &&
    !HIDDEN_MODES.includes(view.mode)
  );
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
 * The supply badges as the first row of the party panel, on a phone only, where the top bar has no room. Each badge
 * opens its sentence in a popover, which a tap opens.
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
