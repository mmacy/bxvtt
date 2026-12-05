/**
 * The party's light and food left, and who has no water, as badges: in the top bar on a wide screen, and at the top
 * of the party panel on a phone. Every number comes from bxapi's `PlayerView.supplies`. The client only converts rounds to hours,
 * turns, or rounds, by the clock's own arithmetic.
 */
import type { MemberView, SuppliesView } from '@bxvtt/shared/bxapi';
import { ROUNDS_PER_TURN, count, joinList } from '@bxvtt/shared/text';
import { usePartyDaylit, usePlayerView } from '@/app';
import { Badge, SectionLabel, Tooltip, type BadgeTone } from '@/ui';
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
    return { text: 'Permanent', tone: 'neutral', tooltip: "A light that doesn't burn out is lit" };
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
    ? `Burning now: ${lightTime(burning)}. No one can light the spare torches and oil now`
    : `Burning now: ${lightTime(burning)}. Spare torches and oil: ${lightTime(reserve)}`;
  return { text, tone, tooltip };
}

/**
 * The food badge: the days the party eats before its first member goes short, as the packs are now.
 *
 * @param supplies - The player view's `supplies`.
 * @param party - The party, to name the members who run out first.
 */
export function foodBadge(
  supplies: SuppliesView,
  party: readonly Pick<MemberView, 'id' | 'name' | 'conditions'>[],
): SupplyBadge {
  if (supplies.rations === 0) {
    return { text: 'No food', tone: 'danger', tooltip: 'No one in the party carries rations' };
  }
  const days = supplies.food_days;
  const short = supplies.food_short_first_ids;
  const names = joinList(
    short.map((id) => party.find((member) => member.id === id)?.name ?? 'A party member'),
  );
  const one = short.length === 1;
  const living = party.filter((member) => !member.conditions.includes('dead')).length;
  const shared =
    supplies.food_days_shared > days
      ? `. Shared out, the rations last ${count(supplies.food_days_shared, 'day')}`
      : '';
  if (days === 0) {
    return {
      text: '0 days',
      tone: 'danger',
      tooltip: `${names} ${one ? 'carries' : 'carry'} no rations${shared}`,
    };
  }
  // With one living member there is nobody to compare, so the tooltip says only how long the food lasts.
  const everyone = short.length === living;
  const first =
    everyone && living === 1
      ? ''
      : everyone
        ? '. Everyone runs out together'
        : `. ${names} ${one ? 'runs' : 'run'} out first`;
  return {
    text: count(days, 'day'),
    tone: days === 1 ? 'warning' : 'neutral',
    tooltip: `Food for ${count(days, 'day')}${first}${shared}`,
  };
}

/**
 * The water badge: the living members who carry no waterskin, or `null` when every living member carries one. A
 * waterskin is never used up, so water has no countdown and the badge states only who is short.
 *
 * @param supplies - The player view's `supplies`.
 * @param party - The party, to name the members who carry no waterskin.
 */
export function waterBadge(
  supplies: SuppliesView,
  party: readonly Pick<MemberView, 'id' | 'name'>[],
): SupplyBadge | null {
  const short = supplies.water_short_ids ?? [];
  if (short.length === 0) return null;
  // No waterskin among the living members means the list names all of them.
  if (supplies.waterskins === 0) {
    return { text: 'No water', tone: 'danger', tooltip: 'No one in the party carries a waterskin' };
  }
  const names = joinList(
    short.map((id) => party.find((member) => member.id === id)?.name ?? 'A party member'),
  );
  return {
    text: 'No water',
    tone: 'danger',
    tooltip: `${names} ${short.length === 1 ? 'carries' : 'carry'} no waterskin`,
  };
}

/** One badge with its tooltip, focusable so a keyboard user reaches the tooltip, as the clock is. */
function SupplyItem({
  label,
  icon,
  badge,
}: {
  label: string;
  icon: 'torch' | 'food' | 'water';
  badge: SupplyBadge;
}) {
  return (
    <Tooltip content={badge.tooltip}>
      <span className={styles.supply} tabIndex={0}>
        <Badge tone={badge.tone} icon={icon}>
          <span className={styles.srOnly}>{label}: </span>
          {badge.text}
        </Badge>
      </span>
    </Tooltip>
  );
}

/** The modes with a player view in which the badges show: every one but the end of the game. */
const HIDDEN_MODES: readonly string[] = ['game_over', 'victory'];

/** The supply badges from the player view, or nothing when the view states no supplies. */
function SupplyBadges() {
  const view = usePlayerView();
  // During a battle's playback, the clock shows the moment on the board, and the light warning follows it.
  const daylit = usePartyDaylit(useShownClock()?.daytime);
  const supplies = view?.supplies;
  if (view === null || supplies === null || supplies === undefined || HIDDEN_MODES.includes(view.mode))
    return null;
  const water = waterBadge(supplies, view.party);
  const light = lightBadge(supplies, daylit);
  return (
    <>
      {light !== null && <SupplyItem label="Light left" icon="torch" badge={light} />}
      <SupplyItem label="Food left" icon="food" badge={foodBadge(supplies, view.party)} />
      {water !== null && <SupplyItem label="Water" icon="water" badge={water} />}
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

/** The supply badges as the first row of the party panel, on a phone only, where the top bar has no room. */
export function PartySupplies() {
  if (!useShowsSupplies()) return null;
  return (
    <div className={styles.partySupplies}>
      <SectionLabel level="none">Supplies</SectionLabel>
      <SupplyBadges />
    </div>
  );
}
