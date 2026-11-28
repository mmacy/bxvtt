import { capitalizeFirst, conditionLabel, formatFeet, isProperLabel, joinList } from '@bxvtt/shared/text';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { tokenClass, useTableId } from '@/app';
import { breakpoints, cx, Icon, TokenPortrait, useMediaQuery } from '@/ui';
import { groupStateText } from './lane';
import { useCombatMemory } from './memory';
import { countBadge, countedGroup, groupHeading, theGroup, type GroupLabels } from './names';
import type { Pop, TrackGroup, TrackMember, TrackState } from './playback';
import styles from './track.module.css';

export interface RangeTrackProps {
  track: TrackState;
  /** The color of each member's seat owner, by member ID. */
  colors: Record<string, string>;
  /** Tokens the playback is about now. */
  focus?: readonly string[];
  /** Numbers and words to float over tokens now, keyed so a new beat restarts them. */
  pops?: readonly Pop[];
  popKey?: string | number;
  /** The member whose composer is open. */
  selected?: string | null;
  /** Whether to animate movement. */
  animate: boolean;
  /** Shorter, for the collapsed board and the encounter panel. */
  compact?: boolean;
  /**
   * Where each member would stand once the round's declared moves are made, by member ID, from bxapi's preview.
   * The track marks each place that differs from where the member stands now.
   */
  planned?: Readonly<Record<string, number>> | null;
  /**
   * How many tokens the party's column has room for: the standing members when the battle started, from
   * `useLaneRows` (A-18b), which the board fixes for the battle so the lane keeps one height. Without it, the lane
   * grows only as far as the column drawn now needs.
   */
  laneRows?: number;
}

const TOKEN = 32;
/** Vertical room for one stacked token with its hit point bar. */
const ROW = 42;
/** The lane's height at rest, and the compact lane's, in pixels, as `track.module.css` sets them. */
const LANE = 156;
const LANE_COMPACT = 118;
/** Room above and below the party's column for the ruler and the label row (`--space-8`). */
const LANE_PAD = 32;
/** The padding of the front rank band around its tokens (`--space-1`). */
const BAND_PAD = 4;
/** The gap between the front rank band and the column behind it (`--space-3`). */
const BAND_GAP = 12;
/** The height of a token with its hit point bar under it. */
const TOKEN_WITH_HP = 37;
/** About how wide the label row's labels run, in pixels, to keep them apart. */
const FRONT_LABEL_PX = 60;
const PARTY_LABEL_PX = 56;
/** The width of the "Fallen" label at the row's start, as `track.module.css` sets it. */
const FALLEN_LABEL_PX = 60;
/** The room kept between two labels in the label row (`--space-1`). */
const LABEL_GAP_PX = 4;
/** Vertical room for one group's token and labels, for groups that stand at the same distance. */
/** A group's token, its name, its distance, and a condition line, with a small gap below. */
const GROUP_HEIGHT = 86;
const GROUP_HEIGHT_COMPACT = 76;
/** The widest a group's label runs, the `max-width` of its name (`--space-24`). */
const LABEL_WIDTH = 96;
/** The room one ruler label needs, in pixels (`--space-8`). */
const TICK_LABEL_PX = 32;
/** The room a truncated label leaves before the next token (`--space-2`). */
const LABEL_GAP = 8;

/** Where a group's label goes so it never runs into the next group's: below its token, or above it. */
export interface LabelPlace {
  above: boolean;
  /** The widest the label may run, in pixels, when it has to truncate, or `null` for its natural width. */
  maxWidth: number | null;
}

/**
 * Places each group's label so no two overlap. Groups are given by their token's left edge in pixels. Starting from
 * the farthest group, whose label stays below, each label goes below its token when the nearest label already
 * below stands at least a label's width to its right, and otherwise above when the nearest label above does. So two
 * crowded groups alternate below and above. When neither side has room, the label goes to the side with more room
 * and truncates to it. A compact track has no room above a token, so a crowded label stays below and truncates.
 *
 * @param lefts - Each group's token's left edge in pixels, by group ID. Groups at the same distance share one.
 * @param compact - Whether the track is compact.
 */
export function placeLabels(
  lefts: Readonly<Record<string, number>>,
  compact: boolean,
): Record<string, LabelPlace> {
  const order = Object.entries(lefts).sort((a, b) => b[1] - a[1]);
  const places: Record<string, LabelPlace> = {};
  // The left edge of the nearest label placed so far on each side.
  let below: number | null = null;
  let above: number | null = null;
  let last: { left: number; place: LabelPlace } | null = null;
  for (const [id, left] of order) {
    // Groups at the same distance stack one above another, so their labels never meet.
    if (last !== null && left === last.left) {
      places[id] = last.place;
      continue;
    }
    const roomBelow = below === null ? Infinity : below - left;
    const roomAbove = compact ? -Infinity : above === null ? Infinity : above - left;
    let place: LabelPlace;
    if (roomBelow >= LABEL_WIDTH) place = { above: false, maxWidth: null };
    else if (roomAbove >= LABEL_WIDTH) place = { above: true, maxWidth: null };
    else if (roomAbove > roomBelow) place = { above: true, maxWidth: Math.max(0, roomAbove - LABEL_GAP) };
    else place = { above: false, maxWidth: Math.max(0, roomBelow - LABEL_GAP) };
    if (place.above) above = left;
    else below = left;
    places[id] = place;
    last = { left, place };
  }
  return places;
}

/** Where one party member's token stands: its stack's place on the scale, and its column and row in the stack. */
export interface MemberPlace {
  /** The advance, in feet, of the stack the member stands in. */
  anchor: number;
  /** The token's left edge, in pixels from the stack's place on the scale. */
  offsetPx: number;
  /** The token's row in its column, from the top, and how many tokens the column has. */
  row: number;
  count: number;
  /** The rank the track states for the member, or `null` when it states none. */
  rank: 'front' | 'behind' | null;
}

/** One stack's front rank band, its labels, and how many tokens its columns hold. */
export interface StackRanks {
  anchor: number;
  /** The tokens in the front rank column, or 0 for a stack with no one in the front rank. */
  front: number;
  /** The tokens in the column behind it, or 0. */
  behind: number;
}

/** The party drawn as columns. */
export interface PartyLayout {
  places: Record<string, MemberPlace>;
  /** The stacks whose ranks the track draws, with a band and labels. Empty while the ranks are hidden. */
  ranks: StackRanks[];
  /** The widest stack, in pixels to the left of its place on the scale. */
  widthPx: number;
  /** The most tokens in one column. */
  tallest: number;
}

/**
 * Lays the party out as the engine states it. At each stack of members at the same advance, the members in the
 * view's front rank stand in one column at the stack's place, in marching order, and the others in one column behind
 * it. The view states only the first rank, so the track never cuts the rest into rows. Without anyone in the front
 * rank, a stack is one column with no rank.
 *
 * @param stacks - Each stack's place on the scale and its members, in marching order.
 * @param frontRank - The members in the view's front rank.
 * @param showRanks - Whether the view's ranks still hold, so the track draws the band and the labels.
 */
export function layoutParty(
  stacks: ReadonlyArray<readonly [number, readonly string[]]>,
  frontRank: ReadonlySet<string>,
  showRanks: boolean,
): PartyLayout {
  const places: Record<string, MemberPlace> = {};
  const ranks: StackRanks[] = [];
  let widthPx = 0;
  let tallest = 0;
  for (const [anchor, members] of stacks) {
    const front = members.filter((id) => frontRank.has(id));
    const behind = members.filter((id) => !frontRank.has(id));
    if (front.length === 0) {
      behind.forEach((id, row) => {
        places[id] = { anchor, offsetPx: -TOKEN, row, count: behind.length, rank: null };
      });
      widthPx = Math.max(widthPx, TOKEN + 4);
      tallest = Math.max(tallest, behind.length);
      continue;
    }
    const bandPx = TOKEN + 2 * BAND_PAD;
    front.forEach((id, row) => {
      places[id] = {
        anchor,
        offsetPx: -(TOKEN + BAND_PAD),
        row,
        count: front.length,
        rank: showRanks ? 'front' : null,
      };
    });
    behind.forEach((id, row) => {
      places[id] = {
        anchor,
        offsetPx: -(bandPx + BAND_GAP + TOKEN),
        row,
        count: behind.length,
        rank: showRanks ? 'behind' : null,
      };
    });
    if (showRanks) ranks.push({ anchor, front: front.length, behind: behind.length });
    widthPx = Math.max(widthPx, bandPx + (behind.length > 0 ? BAND_GAP + TOKEN : 0));
    tallest = Math.max(tallest, front.length, behind.length);
  }
  return { places, ranks, widthPx, tallest };
}

/**
 * The lane's height and the middle of the party's column, in pixels: the larger of the resting height, room for
 * `rows` tokens, and room for monster groups that stand at one distance.
 *
 * @param rows - How many tokens the party's column has room for.
 * @param extra - The height monster groups at one distance add.
 * @param compact - Whether the track is compact.
 */
export function laneSize(rows: number, extra: number, compact: boolean): { height: number; center: number } {
  const base = compact ? LANE_COMPACT : LANE;
  // Three tokens fit the resting lane (two the compact one), as they always have, so the lane grows past them.
  const fits = compact ? 2 : 3;
  const height = Math.max(base, rows > fits ? rows * ROW + LANE_PAD : 0, base + extra);
  if (height === base) return { height, center: compact ? 58 : 86 };
  return { height, center: height / 2 + 8 };
}

/** A tick spacing that gives four to eight ticks across the span. */
function tickStep(span: number): number {
  for (const step of [5, 10, 20, 30, 50, 100, 200]) if (span / step <= 8) return step;
  return 500;
}

function trackLabels(group: TrackGroup): GroupLabels {
  return { label: group.label, plural: group.labelPlural, count: group.count };
}

/** The group's label as the track prints it under the token, in lower case unless it is a name. */
function lowerHeading(group: GroupLabels): string {
  return group.count === 1 ? group.label : (group.plural ?? group.label);
}

function memberLabel(
  member: TrackMember,
  meleeWith: readonly string[] = [],
  planned: number | null = null,
  rank: MemberPlace['rank'] = null,
): string {
  const name =
    rank === 'front'
      ? `${member.name}, front rank`
      : rank === 'behind'
        ? `${member.name}, behind`
        : member.name;
  const parts = [name, `${member.hp} of ${member.maxHp} hit points`];
  if (meleeWith.length > 0) parts.push(`in melee with ${joinList(meleeWith)}`);
  if (member.down) parts.push(member.conditions.includes('dead') ? 'dead' : 'unconscious');
  else if (member.advance !== null && member.advance !== 0)
    parts.push(
      member.advance > 0 ? `${formatFeet(member.advance)} forward` : `${formatFeet(-member.advance)} back`,
    );
  for (const condition of member.conditions)
    if (condition !== 'dead') parts.push(conditionLabel(condition).toLowerCase());
  if (planned !== null)
    parts.push(
      planned === 0
        ? 'will move to the party line'
        : planned > 0
          ? `will move to ${formatFeet(planned)} past the party line`
          : `will fall back to ${formatFeet(-planned)} behind the party line`,
    );
  return parts.join(', ');
}

function groupLabel(group: TrackGroup, nearest: number | null): string {
  const parts = [countedGroup(trackLabels(group))];
  if (group.fled) parts.push('escaped');
  else if (nearest !== null) parts.push(`${formatFeet(nearest)} from the nearest party member`);
  if (group.fleeing && !group.fled) parts.push('fleeing');
  for (const [condition, count] of Object.entries(group.conditions))
    parts.push(`${count} ${conditionLabel(condition).toLowerCase()}`);
  return parts.join(', ');
}

/**
 * The battlefield as a range track: the party on the left at each member's advance, the monster groups to the
 * right at their distance, members in a group's front rank joined to it, and the fallen and the fled set aside.
 */
export function RangeTrack({
  track,
  colors,
  focus = [],
  pops = [],
  popKey,
  selected = null,
  animate,
  compact = false,
  planned = null,
  laneRows,
}: RangeTrackProps) {
  // How many each group had at its largest, so a group that was all slain is named in the right number.
  const tableId = useTableId();
  const snapshots = useCombatMemory((s) => s.snapshots);
  const peaks = useMemo(() => {
    const map: Record<string, number> = {};
    for (const snapshot of snapshots) {
      if (snapshot.tableId !== tableId) continue;
      for (const g of snapshot.encounter?.groups ?? []) map[g.id] = Math.max(map[g.id] ?? 0, g.count);
    }
    return map;
  }, [snapshots, tableId]);
  // Below the phone breakpoint the ruler labels every other tick, so its labels never run together.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  // The lane's width in pixels, to tell when two groups' labels would meet.
  const laneRef = useRef<HTMLDivElement>(null);
  const [laneWidth, setLaneWidth] = useState(0);
  useLayoutEffect(() => {
    const lane = laneRef.current;
    if (!lane) return;
    const measure = () => setLaneWidth(lane.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(lane);
    return () => observer.disconnect();
  }, []);
  const members = track.memberOrder
    .map((id) => track.members[id])
    .filter((m): m is TrackMember => m !== undefined);
  const standing = members.filter((m) => !m.down && m.advance !== null);
  const fallen = members.filter((m) => m.down || m.advance === null);
  const groups = track.groupOrder
    .map((id) => track.groups[id])
    .filter((g): g is TrackGroup => g !== undefined);
  const present = groups.filter((g) => !g.fled && g.count > 0);
  const gone = groups.filter((g) => g.fled || g.count === 0);

  // A planned place that differs from where the member stands now, or `null`.
  const plannedFor = (member: TrackMember): number | null => {
    const place = planned?.[member.id];
    return place === undefined || place === (member.advance ?? 0) ? null : place;
  };
  const advances = standing.map((m) => m.advance ?? 0);
  const plannedPlaces = standing.flatMap((m) => {
    const place = plannedFor(m);
    return place === null ? [] : [place];
  });
  const front = advances.length > 0 ? Math.max(...advances) : 0;
  const low = Math.min(0, ...advances, ...plannedPlaces);
  const high = Math.max(front + 10, ...plannedPlaces, ...present.map((g) => g.distance), 30);
  const span = Math.max(high - low, 20);
  const step = tickStep(span);
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step + (high % step === 0 ? step / 2 : 0);
  // Stack members who stand at the same advance. Their ranks come from the view's front rank.
  const byAdvance = new Map<number, TrackMember[]>();
  for (const member of standing) {
    const key = member.advance ?? 0;
    byAdvance.set(key, [...(byAdvance.get(key) ?? []), member]);
  }
  const frontRank = new Set(track.partyFrontRank ?? []);
  // The view states the ranks for where everyone stood. Once a beat moves a member, they no longer hold.
  const showRanks =
    frontRank.size > 0 &&
    standing.every((m) => track.rankAdvance === undefined || (track.rankAdvance[m.id] ?? null) === m.advance);
  const sketch = layoutParty(
    [...byAdvance.entries()].map(([advance, stack]) => [advance, stack.map((m) => m.id)] as const),
    frontRank,
    showRanks,
  );
  const fallenPx = fallen.length > 0 ? 64 : 0;
  const rightPx = 104 + (gone.length > 0 ? 64 : 0);
  // On a narrow track, members a few feet apart would draw their tokens over each other. Stacks closer than a token's
  // width join the stack in front of them. Each token's label still gives the member's own place.
  const footPx =
    laneWidth > 0 ? (laneWidth - (8 + sketch.widthPx + fallenPx) - rightPx) / (max - min) : Infinity;
  const stacks = new Map<number, TrackMember[]>();
  let anchor: number | null = null;
  let previous: number | null = null;
  for (const advance of [...byAdvance.keys()].sort((a, b) => b - a)) {
    const members = byAdvance.get(advance) ?? [];
    if (anchor === null || previous === null || (previous - advance) * footPx >= TOKEN + 4) anchor = advance;
    stacks.set(anchor, [...(stacks.get(anchor) ?? []), ...members]);
    previous = advance;
  }
  const party = layoutParty(
    [...stacks.entries()].map(([at, stack]) => [at, stack.map((m) => m.id)] as const),
    frontRank,
    showRanks,
  );
  // Margins in pixels that leave room for the party's columns, the group labels, and the set-aside trays.
  const leftPx = 8 + party.widthPx + fallenPx;
  const stacked = Math.max(
    1,
    ...present.map((g) => present.filter((other) => other.distance === g.distance).length),
  );
  // Groups at the same distance stack one above another at that distance, so the scale stays true. The lane is
  // tall enough for that stack and for the party's tallest column.
  const groupHeight = compact ? GROUP_HEIGHT_COMPACT : GROUP_HEIGHT;
  const extra = (stacked - 1) * groupHeight;
  const lane = laneSize(Math.max(laneRows ?? 0, party.tallest), extra, compact);
  const laneStyle: CSSProperties | undefined =
    lane.height !== (compact ? LANE_COMPACT : LANE)
      ? ({ height: `${lane.height}px`, '--center': `${lane.center}px` } as CSSProperties)
      : undefined;
  const fraction = (feet: number) => (feet - min) / (max - min);
  const at = (feet: number, offsetPx = 0) =>
    `calc(${leftPx + offsetPx}px + (100% - ${leftPx + rightPx}px) * ${fraction(feet)})`;
  const between = (a: number, b: number) =>
    `calc((100% - ${leftPx + rightPx}px) * ${fraction(b) - fraction(a)})`;
  const nearestId = present.reduce<TrackGroup | null>(
    (best, g) => (best === null || g.distance < best.distance ? g : best),
    null,
  )?.id;
  const engaged = new Set(present.flatMap((g) => g.frontRank));
  const meleeOf = (id: string) =>
    present.filter((g) => g.frontRank.includes(id)).map((g) => theGroup(trackLabels(g)));
  const labelPlaces = placeLabels(
    Object.fromEntries(
      present.map((g) => [g.id, leftPx + (laneWidth - leftPx - rightPx) * fraction(g.distance)]),
    ),
    compact,
  );
  // Below the phone breakpoint the ruler labels every other tick, and more sparsely still when even those would
  // touch, such as on the aftermath's narrow track. A label needs about `--space-8` of room.
  const tickPx = laneWidth > 0 ? ((laneWidth - leftPx - rightPx) * step) / (max - min) : Infinity;
  const labelStride = phone ? Math.max(2, Math.ceil(TICK_LABEL_PX / tickPx)) : 1;
  const ticks: number[] = [];
  for (let feet = min; feet <= max; feet += step) ticks.push(feet);
  // Groups at the same distance stand side by side, so their tokens and labels don't overlap.
  const groupOffset = (group: TrackGroup): CSSProperties => {
    const same = present.filter((g) => g.distance === group.distance);
    if (same.length < 2) return {};
    const index = same.indexOf(group);
    return { transform: `translateY(${(index - (same.length - 1) / 2) * groupHeight}px)` };
  };
  const popsFor = (id: string) => pops.filter((p) => p.tokenId === id);
  const focusSet = new Set(focus);

  /** The top of a token in row `row` of a column of `count`, centred on the lane's middle. */
  const rowTop = (row: number, count: number) =>
    `calc(var(--center) + ${(row - (count - 1) / 2) * ROW - TOKEN / 2}px)`;
  const memberStyle = (member: TrackMember): { left: string; top: string } => {
    const place = party.places[member.id];
    return {
      left: at(place?.anchor ?? member.advance ?? 0, place?.offsetPx ?? -TOKEN),
      top: rowTop(place?.row ?? 0, place?.count ?? 1),
    };
  };
  // Planned portraits stand at their planned advance, alone or in one column with the others planned there, in
  // marching order, with no band and no label.
  const plannedAt = new Map<number, string[]>();
  for (const member of standing) {
    const place = plannedFor(member);
    if (place !== null) plannedAt.set(place, [...(plannedAt.get(place) ?? []), member.id]);
  }
  // The pixel place of a point on the scale, to keep the label row's labels apart.
  const px = (feet: number) => leftPx + (laneWidth - leftPx - rightPx) * fraction(feet);
  const bandWidth = TOKEN + 2 * BAND_PAD;
  // The party line's label moves right of a "Front rank" label that would cover it, and goes when it can't.
  const coveringFront = party.ranks
    .map((r) => px(r.anchor) - bandWidth + FRONT_LABEL_PX)
    .filter((right, index) => {
      const anchorPx = px(party.ranks[index]?.anchor ?? 0);
      return anchorPx >= px(0) && anchorPx - bandWidth < px(0) + PARTY_LABEL_PX;
    });
  const partyLabelShift = coveringFront.length > 0 ? Math.max(...coveringFront) - px(0) : 0;
  // A band at the line puts its label first and the party line's beside it. A band that has advanced would push
  // the party line's label far from the line, so the label sits just before the band's label instead, when the
  // row has room there: clear of the lane's start, the "Fallen" label, and every "Behind" label.
  const partyLabelPlace = ((): CSSProperties | null => {
    if (laneWidth === 0 || partyLabelShift <= FRONT_LABEL_PX) {
      return { left: at(0, Math.max(0, partyLabelShift)) };
    }
    const covering = party.ranks.filter((r) => px(r.anchor) >= px(0));
    const right = Math.min(...covering.map((r) => px(r.anchor) - bandWidth)) - LABEL_GAP_PX;
    const left = right - PARTY_LABEL_PX;
    const clearOf = (start: number, end: number) => end <= left || start >= right;
    const fallenClear = fallen.length === 0 || clearOf(0, FALLEN_LABEL_PX);
    const behindClear = party.ranks.every((r) => {
      if (r.behind === 0) return true;
      const end = px(r.anchor) - bandWidth - BAND_GAP;
      return clearOf(end - FRONT_LABEL_PX, end);
    });
    return left >= 0 && fallenClear && behindClear ? { left: `${left}px` } : null;
  })();

  return (
    <figure
      className={cx(styles.track, compact && styles.compact, !animate && styles.still)}
      aria-label="Battlefield: party on the left, monsters on the right"
    >
      <div ref={laneRef} className={styles.lane} style={laneStyle}>
        <div className={styles.line} style={{ left: at(0) }} aria-hidden="true"></div>
        {ticks.map((feet, index) => (
          <span
            key={feet}
            className={cx(styles.tick, index % labelStride !== 0 && styles.tickQuiet)}
            style={{ left: at(feet) }}
            aria-hidden="true"
          >
            {feet === 0 ? '0' : formatFeet(feet, 'short')}
          </span>
        ))}

        {present.map((group) => {
          const nearest = standing.length > 0 ? Math.max(0, group.distance - front) : null;
          const lit = focusSet.has(group.id);
          // bxapi's front rank says who is in melee with the group, so the track never measures it.
          const inMelee = group.frontRank.length > 0;
          const place = labelPlaces[group.id] ?? { above: false, maxWidth: null };
          const labelStyle: CSSProperties | undefined =
            place.maxWidth === null ? undefined : { maxWidth: `${place.maxWidth}px` };
          return (
            <div key={group.id}>
              {nearest !== null && !inMelee && group.id === nearestId && (
                <div
                  className={styles.gap}
                  style={{ left: at(front), width: between(front, group.distance) }}
                  aria-hidden="true"
                />
              )}
              <div
                className={cx(
                  styles.group,
                  lit && styles.focus,
                  group.fleeing && styles.fleeing,
                  place.above && styles.groupAbove,
                )}
                style={{ left: at(group.distance), ...groupOffset(group) }}
              >
                <span className="visually-hidden">{groupLabel(group, nearest)}</span>
                <span className={styles.groupToken} aria-hidden="true">
                  <TokenPortrait
                    name={groupHeading(trackLabels(group))}
                    kind="monster"
                    size={TOKEN}
                    decorative
                  />
                  {countBadge(trackLabels(group)) && (
                    <span className={styles.count}>{countBadge(trackLabels(group))}</span>
                  )}
                </span>
                <span className={styles.groupLabel} aria-hidden="true">
                  <span className={styles.groupName} style={labelStyle}>
                    {isProperLabel(group.label) ? group.label : lowerHeading(trackLabels(group))}
                    {group.fleeing && <Icon name="arrow-right" size={12} />}
                  </span>
                  {nearest !== null && (
                    <span className={styles.groupDistance} style={labelStyle}>
                      {groupStateText(group, track)}
                    </span>
                  )}
                  {Object.keys(group.conditions).length > 0 && (
                    <span className={styles.groupConditions} style={labelStyle}>
                      {Object.entries(group.conditions)
                        .map(([condition, count]) => `${count} ${conditionLabel(condition).toLowerCase()}`)
                        .join(', ')}
                    </span>
                  )}
                </span>
                <Pops pops={popsFor(group.id)} popKey={popKey} />
              </div>
            </div>
          );
        })}

        {party.ranks.map((rank) => {
          const count = rank.front;
          return (
            <span
              key={`band-${rank.anchor}`}
              className={styles.band}
              style={{
                left: at(rank.anchor, -bandWidth),
                width: `${bandWidth}px`,
                top: `calc(${rowTop(0, count)} - ${BAND_PAD}px)`,
                height: `${(count - 1) * ROW + TOKEN_WITH_HP + 2 * BAND_PAD}px`,
              }}
              aria-hidden="true"
            />
          );
        })}

        {[...plannedAt.entries()].flatMap(([place, ids]) =>
          ids.flatMap((id, index) => {
            const member = track.members[id];
            if (!member) return [];
            const color = colors[member.id];
            return [
              <span
                key={`${member.id}-planned`}
                className={styles.planned}
                style={{ left: at(place, -TOKEN), top: rowTop(index, ids.length), borderColor: color }}
                aria-hidden="true"
              >
                <TokenPortrait
                  name={member.name}
                  characterClass={tokenClass(member.classId)}
                  color={color}
                  size={TOKEN}
                  decorative
                />
              </span>,
            ];
          }),
        )}

        {[...stacks.entries()].flatMap(([, stack]) =>
          stack.map((member) => (
            <div
              key={member.id}
              className={cx(
                styles.member,
                focusSet.has(member.id) && styles.focus,
                selected === member.id && styles.selected,
                engaged.has(member.id) && styles.engaged,
              )}
              style={memberStyle(member)}
              title={memberLabel(
                member,
                meleeOf(member.id),
                plannedFor(member),
                party.places[member.id]?.rank,
              )}
            >
              <span className="visually-hidden">
                {memberLabel(member, meleeOf(member.id), plannedFor(member), party.places[member.id]?.rank)}
              </span>
              <TokenPortrait
                name={member.name}
                characterClass={tokenClass(member.classId)}
                color={colors[member.id]}
                size={TOKEN}
                selected={selected === member.id}
                decorative
              />
              <span className={styles.memberHp} aria-hidden="true">
                <span
                  style={{
                    width: `${Math.max(0, Math.min(100, (member.hp / Math.max(1, member.maxHp)) * 100))}%`,
                  }}
                />
              </span>
              <Pops pops={popsFor(member.id)} popKey={popKey} />
            </div>
          )),
        )}

        {fallen.length > 0 && (
          <div className={styles.fallen}>
            {fallen.map((member) => (
              <div key={member.id} className={styles.fallenToken} title={memberLabel(member)}>
                <span className="visually-hidden">{memberLabel(member)}</span>
                <TokenPortrait
                  name={member.name}
                  characterClass={tokenClass(member.classId)}
                  color={colors[member.id]}
                  size={24}
                  state="dead"
                  decorative
                />
                <Pops pops={popsFor(member.id)} popKey={popKey} />
              </div>
            ))}
          </div>
        )}
        {gone.length > 0 && (
          <div className={styles.gone}>
            {gone.map((group) => (
              <div key={group.id} className={styles.goneToken} title={groupLabel(group, null)}>
                <span className="visually-hidden">
                  {group.count === 0
                    ? `${capitalizeFirst(theGroup({ ...trackLabels(group), count: peaks[group.id] ?? 2 }))}, slain`
                    : `${capitalizeFirst(theGroup(trackLabels(group)))}, escaped`}
                </span>
                <TokenPortrait
                  name={groupHeading(trackLabels(group))}
                  kind="monster"
                  size={24}
                  state={group.count === 0 ? 'dead' : 'normal'}
                  decorative
                />
                <Pops pops={popsFor(group.id)} popKey={popKey} />
              </div>
            ))}
          </div>
        )}
      </div>
      {/* Labels have a row of their own under the lane, so no token or number covers them. */}
      <div className={styles.labels} aria-hidden="true">
        {fallen.length > 0 && <span className={styles.labelStart}>Fallen</span>}
        {party.ranks.map((rank) => (
          <span key={`front-${rank.anchor}`}>
            <span className={styles.rankLabel} style={{ left: at(rank.anchor, -bandWidth) }}>
              Front rank
            </span>
            {rank.behind > 0 && (
              <span
                className={cx(styles.rankLabel, styles.rankLabelEnd)}
                style={{ right: `calc(100% - ${at(rank.anchor, -(bandWidth + BAND_GAP))})` }}
              >
                Behind
              </span>
            )}
          </span>
        ))}
        {partyLabelPlace !== null && (
          <span className={styles.lineLabel} style={partyLabelPlace}>
            Party line
          </span>
        )}
        {gone.length > 0 && (
          <span className={styles.labelEnd}>
            {gone.every((g) => g.count === 0) ? 'Slain' : gone.every((g) => g.fled) ? 'Escaped' : 'Gone'}
          </span>
        )}
      </div>
    </figure>
  );
}

function Pops({ pops, popKey }: { pops: readonly Pop[]; popKey?: string | number }) {
  if (pops.length === 0) return null;
  return (
    <span className={styles.pops} aria-hidden="true">
      {pops.slice(0, 3).map((pop, i) => (
        <span
          key={`${popKey ?? ''}-${i}`}
          className={cx(styles.pop, styles[`pop-${pop.kind}`])}
          style={{ animationDelay: `calc(var(--duration-instant) * ${i})` }}
        >
          {pop.text}
        </span>
      ))}
    </span>
  );
}
