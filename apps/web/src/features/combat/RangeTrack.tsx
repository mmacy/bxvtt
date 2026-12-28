import {
  capitalizeFirst,
  conditionLabel,
  encounterAudience,
  formatFeet,
  isProperLabel,
  joinList,
} from '@bxvtt/shared/text';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { tokenClass, useTextContext } from '@/app';
import { breakpoints, cx, Icon, TokenPortrait, useMediaQuery } from '@/ui';
import { linePosition } from './model';
import { groupStateText } from './lane';
import { useCombatMemory } from './memory';
import { useMemorySession } from './useSnapshots';
import { countBadge, countedGroup, groupHeading, theGroup, type GroupLabels } from './names';
import type { Pop, TrackGroup, TrackMember, TrackState } from './playback';
import { fitTray, LEAVER_ROW, splitLeavers } from './tray';
import styles from './track.module.css';

export interface RangeTrackProps {
  wilderness?: boolean;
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
   * The party's ranks once the round's declared moves are made, nearest the monsters first, from bxapi's preview
   * (`RoundProjection.ranks`). Planned portraits stand in their rank's column (spec 217, K-12). Without them, members
   * planned to one advance draw as one planned count.
   */
  plannedRanks?: ReadonlyArray<readonly string[]> | null;
  /**
   * How many tokens the party's column has room for: the standing members when the battle started, from
   * `useLaneRows` (A-18b), which the board fixes for the battle so the lane keeps one height. Without it, the lane
   * grows only as far as the column drawn now needs.
   */
  laneRows?: number;
  /** Whether the battle is over, so the deserters in the tray have deserted. */
  over?: boolean;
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
/** The gap between two later columns (`--space-2`). */
const COLUMN_GAP = 8;
/** The height of a token with its hit point bar under it. */
const TOKEN_WITH_HP = 37;
/** The room kept between two labels in the label row (`--space-2`). */
const LABEL_ROW_GAP = 8;
/** The width that the tray at either end takes from the scale: 60 px, and a small gap. */
const TRAY_PX = 64;
/** The room to the right of the scale for a monster group's name and distance. */
const LABEL_PX = 104;
/** The top of the tray under the ruler (`--space-5`), and its padding (`--space-1`). */
const TRAY_TOP = 20;
const TRAY_PAD = 4;
/** Where a token's left edge stands in the tray, so it's centred. */
const TRAY_TOKEN_LEFT = 14;
/** The dashed ring a planned mark draws outside its token (`--border-thick`). */
const PLANNED_RING = 2;
/** The room a planned mark keeps from a standing token and the band (ruling 2 of the 217 re-check). */
const PLANNED_CLEARANCE = 4;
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
  /** The member's rank as the track states it, counting from 0 for the front rank, or `null` when it states none. */
  rank: number | null;
  /** Whether the member stands in a rank that doesn't fit, which the track draws as a count. */
  overflow: boolean;
}

/** One column of a stack: one rank of the party, or the count of the ranks that don't fit. */
export interface TrackColumn {
  anchor: number;
  /** The left edge of the column's tokens, in pixels from the stack's place on the scale. */
  offsetPx: number;
  /** The members in the column, in the rank's order. */
  ids: string[];
  /** The column's rank, counting from 0 for the front rank, or `null` when the track states none. */
  rank: number | null;
  /** Whether the column has the front rank's band. */
  band: boolean;
  /** Whether the column is its stack's first, the one nearest the monsters. */
  leading: boolean;
  /** For the count of the ranks that don't fit, the first and the last of them, counting from 0. */
  overflow: { from: number; to: number } | null;
}

/** The party drawn as columns. */
export interface PartyLayout {
  places: Record<string, MemberPlace>;
  columns: TrackColumn[];
  /** The widest stack, in pixels to the left of its place on the scale. */
  widthPx: number;
  /** The most tokens in one column. */
  tallest: number;
}

/** The band's width around the front rank's tokens. */
const BAND_PX = TOKEN + 2 * BAND_PAD;

/** How wide a stack of `columns` columns with the front rank's band is, in pixels (spec 217, K-4). */
function stackWidth(columns: number): number {
  return columns <= 1 ? BAND_PX : BAND_PX + BAND_GAP + TOKEN + (columns - 2) * (COLUMN_GAP + TOKEN);
}

/**
 * The most columns one stack may draw on a lane `laneWidth` pixels wide: as many as fit in 40% of the lane, and
 * never fewer than 2 (spec 217, K-8). Without a measured width, any number.
 */
export function maxColumns(laneWidth: number): number {
  if (laneWidth <= 0) return Infinity;
  const room = laneWidth * 0.4;
  let columns = 2;
  while (stackWidth(columns + 1) <= room) columns += 1;
  return columns;
}

/**
 * Lays the party out as the engine states it. Members at one advance form a stack. In a stack, each of the view's
 * ranks is one column, in the order of `ranks`: the first stands at the stack's place, in the front rank's band
 * when it is the front rank, and each later one stands farther from the monsters. When a stack has more ranks than
 * `limit`, the last column counts the members of the ranks that don't fit. The track never cuts members into rows
 * itself.
 *
 * Without stated ranks, such as for a round recorded before the engine stated them, a stack draws the view's front
 * rank in the band and everyone else in one column behind it, with no rank of their own.
 *
 * @param stacks - Each stack's place on the scale and its members, in marching order.
 * @param ranks - Every row of the party, nearest the monsters first, or none.
 * @param frontRank - The members in the view's front rank.
 * @param showRanks - Whether the stated ranks still hold, so the track draws the band and the labels.
 * @param limit - The most columns one stack may draw.
 */
export function layoutParty(
  stacks: ReadonlyArray<readonly [number, readonly string[]]>,
  ranks: ReadonlyArray<readonly string[]>,
  frontRank: ReadonlySet<string>,
  showRanks: boolean,
  limit = Infinity,
): PartyLayout {
  const places: Record<string, MemberPlace> = {};
  const columns: TrackColumn[] = [];
  let widthPx = 0;
  let tallest = 0;
  const stated = showRanks && ranks.length > 0;
  for (const [anchor, members] of stacks) {
    let cols: Array<{ ids: string[]; rank: number | null; front: boolean }>;
    if (stated) {
      const here = new Set(members);
      cols = ranks
        .map((row, rank) => ({ ids: row.filter((id) => here.has(id)), rank, front: rank === 0 }))
        .filter((col) => col.ids.length > 0);
      const placed = new Set(cols.flatMap((col) => col.ids));
      const rest = members.filter((id) => !placed.has(id));
      if (rest.length > 0) cols.push({ ids: rest, rank: null, front: false });
    } else {
      const front = members.filter((id) => frontRank.has(id));
      const behind = members.filter((id) => !frontRank.has(id));
      cols = [
        ...(front.length > 0 ? [{ ids: front, rank: showRanks ? 0 : null, front: true }] : []),
        ...(behind.length > 0 ? [{ ids: behind, rank: null, front: false }] : []),
      ];
    }
    const cap = Math.max(2, limit);
    const shown: Array<{
      ids: string[];
      rank: number | null;
      front: boolean;
      overflow: TrackColumn['overflow'];
    }> =
      cols.length > cap
        ? cols.slice(0, cap - 1).map((col) => ({ ...col, overflow: null }))
        : cols.map((col) => ({ ...col, overflow: null }));
    if (cols.length > cap) {
      const rest = cols.slice(cap - 1);
      shown.push({
        ids: rest.flatMap((col) => col.ids),
        rank: null,
        front: false,
        overflow: { from: rest[0]?.rank ?? 0, to: rest.at(-1)?.rank ?? 0 },
      });
    }
    let left = 0;
    shown.forEach((col, index) => {
      let offsetPx: number;
      if (index === 0) {
        offsetPx = col.front ? -(TOKEN + BAND_PAD) : -TOKEN;
        left = col.front ? -BAND_PX : -TOKEN;
      } else {
        const gap = index === 1 && shown[0]?.front ? BAND_GAP : COLUMN_GAP;
        offsetPx = left - gap - TOKEN;
        left = offsetPx;
      }
      const band = col.front && showRanks;
      columns.push({
        anchor,
        offsetPx,
        ids: col.ids,
        rank: col.rank,
        band,
        leading: index === 0,
        overflow: col.overflow,
      });
      col.ids.forEach((id, row) => {
        places[id] = {
          anchor,
          offsetPx,
          row: col.overflow ? 0 : row,
          count: col.overflow ? 1 : col.ids.length,
          rank: col.overflow ? null : col.rank,
          overflow: col.overflow !== null,
        };
      });
      tallest = Math.max(tallest, col.overflow ? 1 : col.ids.length);
    });
    widthPx = Math.max(widthPx, -left);
  }
  return { places, columns, widthPx, tallest };
}

/** Where a planned mark stands. */
export interface PlannedPlace {
  anchor: number;
  /** The mark's left edge, in pixels from its place on the scale. */
  offsetPx: number;
  /** The mark's row in its column, from the top, and how many marks the column has. */
  row: number;
  count: number;
}

/** One planned mark: a member's planned portrait, or a count of the members planned to one advance. */
export interface PlannedMark extends PlannedPlace {
  /** The members the mark stands for: one for a portrait, more for a count. */
  ids: string[];
  /** Whether the mark is a count rather than a portrait. */
  chip: boolean;
}

/** The planned marks, laid out. */
export interface PlannedLayout {
  marks: PlannedMark[];
  /** The widest planned stack, in pixels to the left of its place on the scale. */
  widthPx: number;
  /** The most marks in one column. */
  tallest: number;
}

/**
 * Lays out where members will stand once the round's declared moves are made (spec 217, K-12, and D-3). Members
 * planned to one advance form a stack. With the preview's ranks, each rank in a stack is one column, with the same
 * spacing as the party's columns and the same rule for the ranks that don't fit, and a stack joins the one in front
 * of it when its first column would overlap that stack's last column. Without ranks, such as for a projection stored
 * before the preview stated them, a stack of two or more is one count, and a stack of one is the member's portrait.
 *
 * @param planned - Each moving member's planned advance, in marching order.
 * @param ranks - The preview's ranks, nearest the monsters first, or `null` when it states none.
 * A planned mark never draws over a standing token or the front rank's band (ruling 2 of the 217 re-check). With
 * `blocked`, each stack keeps the k columns from its front whose marks all stay clear. When k is less than the
 * stack's columns, the first k - 1 columns stay portraits and one count in column k stands for everyone behind,
 * or the whole stack is one count, or one portrait for one member, when k is 1. With k of 0 the stack draws
 * nothing. `widthPx` and `tallest` still describe every stack in full, so the lane keeps its size.
 *
 * @param limit - The most columns one stack may draw.
 * @param footPx - How many pixels one foot of the scale takes, to tell when two stacks would overlap.
 * @param blocked - Whether a mark at a place would come within 4 px of a standing token or the band.
 */
export function layoutPlanned(
  planned: ReadonlyArray<readonly [string, number]>,
  ranks: ReadonlyArray<readonly string[]> | null,
  limit = Infinity,
  footPx = Infinity,
  blocked: (mark: PlannedPlace) => boolean = () => false,
): PlannedLayout {
  const byAdvance = new Map<number, string[]>();
  for (const [id, advance] of planned) byAdvance.set(advance, [...(byAdvance.get(advance) ?? []), id]);
  if (ranks === null || ranks.length === 0) {
    const marks = [...byAdvance.entries()].map(([anchor, ids]): PlannedMark => ({
      anchor,
      offsetPx: -TOKEN,
      row: 0,
      count: 1,
      ids,
      chip: ids.length > 1,
    }));
    return {
      marks: marks.filter((mark) => !blocked(mark)),
      widthPx: marks.length > 0 ? TOKEN : 0,
      tallest: marks.length > 0 ? 1 : 0,
    };
  }
  const layout = (list: ReadonlyArray<readonly [number, readonly string[]]>) =>
    layoutParty(list, ranks, new Set(), true, limit);
  const stacks = new Map<number, string[]>();
  let anchor: number | null = null;
  for (const advance of [...byAdvance.keys()].sort((a, b) => b - a)) {
    const ids = byAdvance.get(advance) ?? [];
    const frontWidth = anchor === null ? 0 : layout([[anchor, stacks.get(anchor) ?? []]]).widthPx;
    if (anchor === null || (anchor - advance) * footPx >= frontWidth + 4) anchor = advance;
    stacks.set(anchor, [...(stacks.get(anchor) ?? []), ...ids]);
  }
  const party = layout([...stacks.entries()]);
  const columnMarks = (column: TrackColumn): PlannedMark[] =>
    column.overflow
      ? [{ anchor: column.anchor, offsetPx: column.offsetPx, row: 0, count: 1, ids: column.ids, chip: true }]
      : column.ids.map((id, row) => ({
          anchor: column.anchor,
          offsetPx: column.offsetPx,
          row,
          count: column.ids.length,
          ids: [id],
          chip: false,
        }));
  const clear = (marks: readonly PlannedMark[]) => marks.every((mark) => !blocked(mark));
  const marks = [...stacks.entries()].flatMap(([at, ids]): PlannedMark[] => {
    const columns = party.columns.filter((column) => column.anchor === at);
    const kept = columns.findIndex((column) => !clear(columnMarks(column)));
    if (kept === -1) return columns.flatMap(columnMarks);
    // Fewer columns, the last a count for everyone behind, until the last column stays clear too.
    for (let k = kept; k >= 1; k -= 1) {
      const fewer =
        k >= 2
          ? layoutParty([[at, ids]], ranks, new Set(), true, k).columns.flatMap(columnMarks)
          : [
              {
                anchor: at,
                offsetPx: columns[0]?.offsetPx ?? -TOKEN,
                row: 0,
                count: 1,
                ids,
                chip: ids.length > 1,
              },
            ];
      if (clear(fewer)) return fewer;
    }
    return [];
  });
  return { marks, widthPx: party.widthPx, tallest: party.tallest };
}

/**
 * Where the "Party line" label starts in the label row, in pixels, or `null` when it goes (D-1). It starts at the
 * line. A label that starts at or before it and ends less than `gap` before it, or covers it, moves it right to
 * start `gap` after that label. It goes when it would come within `gap` of a label to its right. The "0" tick and
 * the dashed line still mark the line without it.
 *
 * @param line - The line's place in the row, in pixels.
 * @param width - The label's width.
 * @param others - Every other label in the row, as its start and end.
 * @param gap - The room kept between two labels (`--space-2`).
 */
export function placePartyLabel(
  line: number,
  width: number,
  others: ReadonlyArray<{ start: number; end: number }>,
  gap: number,
): number | null {
  let left = line;
  for (const label of [...others].sort((a, b) => a.start - b.start)) {
    if (label.end + gap <= left || label.start >= left + width + gap) continue;
    if (label.start > left) return null;
    left = label.end + gap;
  }
  return left;
}

/** The ranks a count stands for, from 1: "3 to 8", or "7 and 8" for two ranks. */
function rankRange(from: number, to: number): string {
  if (from === to) return `${from + 1}`;
  return to === from + 1 ? `${from + 1} and ${to + 1}` : `${from + 1} to ${to + 1}`;
}

/**
 * The text under a column in the label row (ruling 1 of the 217 re-check): "Front rank" under the band, and under
 * each later rank its number alone, such as "3". A stack without the band, such as the ranks left at the line, says
 * "Rank 2" in full under its column nearest the monsters. A count reads its range alone, "3 to 8" or "7 and 8"
 * (D-2). A number takes so little room that neighbouring labels never run together. Each token's name and the
 * count's name and tooltip keep the full form from {@link columnLabel}.
 */
export function columnRowLabel(column: TrackColumn): string | null {
  if (column.band) return 'Front rank';
  if (column.overflow) return rankRange(column.overflow.from, column.overflow.to);
  if (column.rank === null || column.rank === 0) return null;
  return column.leading ? `Rank ${column.rank + 1}` : `${column.rank + 1}`;
}

/** The name of a column: "Front rank" for the band, "Rank 3" for a later rank, and the ranks a count stands for. */
export function columnLabel(column: TrackColumn): string | null {
  if (column.overflow) {
    const { from, to } = column.overflow;
    return from === to ? `Rank ${from + 1}` : `Ranks ${rankRange(from, to)}`;
  }
  if (column.band) return 'Front rank';
  return column.rank !== null && column.rank > 0 ? `Rank ${column.rank + 1}` : null;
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
    rank === 0
      ? `${member.name}, front rank`
      : rank !== null
        ? `${member.name}, rank ${rank + 1}`
        : member.name;
  const parts = [name];
  if (!member.companion && member.hp !== null) parts.push(`${member.hp} of ${member.maxHp} hit points`);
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

function conditionsText(group: TrackGroup) {
  return Object.entries(group.conditions)
    .map(([condition, count]) => `${count} ${conditionLabel(condition).toLowerCase()}`)
    .join(', ');
}

function groupLabel(group: TrackGroup, nearest: number | null, fromLine = false): string {
  const parts = [countedGroup(trackLabels(group))];
  if (group.fled) parts.push('escaped');
  else if (fromLine) parts.push(`${formatFeet(group.distance)} from the party line`);
  else if (nearest !== null) parts.push(`${formatFeet(nearest)} from the nearest party member`);
  if (group.fleeing && !group.fled) parts.push('fleeing');
  const conditions = conditionsText(group);
  if (conditions) parts.push(conditions);
  return parts.join(', ');
}

/**
 * The battlefield as a range track: the party on the left at each member's advance, the monster groups to the
 * right at their distance, members in a group's front rank joined to it, and the fallen, the fled, and the deserters who
 * have run far from the fight set aside.
 */
export function RangeTrack(props: RangeTrackProps) {
  return props.wilderness ? <WildernessTrack {...props} /> : <DungeonTrack {...props} />;
}

function useGroupPeaks() {
  // How many each group had at its largest, so a group that was all slain is named in the right number.
  const sessionId = useMemorySession();
  const snapshots = useCombatMemory((s) => s.snapshots);
  return useMemo(() => {
    const map: Record<string, number> = {};
    for (const snapshot of snapshots) {
      if (snapshot.sessionId !== sessionId) continue;
      for (const g of snapshot.encounter?.groups ?? []) map[g.id] = Math.max(map[g.id] ?? 0, g.count);
    }
    return map;
  }, [snapshots, sessionId]);
}

function goneLabel(group: TrackGroup, peaks: Record<string, number>) {
  return group.count === 0
    ? `${capitalizeFirst(theGroup({ ...trackLabels(group), count: peaks[group.id] ?? 2 }))}, slain`
    : `${capitalizeFirst(theGroup(trackLabels(group)))}, escaped`;
}

function goneHeading(gone: TrackGroup[]) {
  return gone.every((g) => g.count === 0) ? 'Slain' : gone.every((g) => g.fled) ? 'Escaped' : 'Gone';
}

function DungeonTrack({
  track,
  colors,
  focus = [],
  pops = [],
  popKey,
  selected = null,
  animate,
  compact = false,
  planned = null,
  plannedRanks = null,
  laneRows,
  over = false,
}: RangeTrackProps) {
  const peaks = useGroupPeaks();
  const ctx = useTextContext();
  // Below the phone breakpoint the ruler labels every other tick, so its labels never run together.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  // The lane's width in pixels, to tell when two groups' labels would meet.
  const laneRef = useRef<HTMLDivElement>(null);
  const [laneWidth, setLaneWidth] = useState(0);
  // The label row places "Party line" from where its other labels are drawn, measured after each render (D-1).
  const lineRef = useRef<HTMLDivElement>(null);
  const labelRowRef = useRef<HTMLDivElement>(null);
  const partyLabelRef = useRef<HTMLSpanElement>(null);
  const partyLabelWidth = useRef(0);
  useLayoutEffect(() => {
    const row = labelRowRef.current;
    const label = partyLabelRef.current;
    const line = lineRef.current;
    if (!row || !label || !line) return;
    const origin = row.getBoundingClientRect().left;
    const others = [...row.children].flatMap((child) => {
      if (child === label) return [];
      const box = child.getBoundingClientRect();
      return box.width > 0 ? [{ start: box.left - origin, end: box.right - origin }] : [];
    });
    if (!label.hidden) partyLabelWidth.current = label.getBoundingClientRect().width;
    const left = placePartyLabel(
      line.getBoundingClientRect().left - origin,
      partyLabelWidth.current,
      others,
      LABEL_ROW_GAP,
    );
    label.hidden = left === null;
    if (left !== null) label.style.left = `${left}px`;
  });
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
  // A deserter far behind the fight leaves the scale for the tray, so the scale stays true and fits the fight.
  const {
    onScale,
    leavers,
    limit: leaverLimit,
  } = splitLeavers(standing, {
    tight: phone || fallen.length > 0,
  });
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
  // A deserter's planned place draws only while it would keep them on the scale. Their label states it either way.
  const plannedMoves = onScale.flatMap((member) => {
    const place = plannedFor(member);
    if (place === null || (member.deserting === true && place < leaverLimit)) return [];
    return [[member.id, place] as const];
  });
  const advances = onScale.map((m) => m.advance ?? 0);
  const plannedPlaces = plannedMoves.map(([, place]) => place);
  const front = advances.length > 0 ? Math.max(...advances) : 0;
  // The member nearest the monsters, in the tray when nobody stands on the scale.
  const foremost = standing.length > 0 ? Math.max(...standing.map((m) => m.advance ?? 0)) : null;
  const low = Math.min(0, ...advances, ...plannedPlaces);
  const high = Math.max(front + 10, ...plannedPlaces, ...present.map((g) => g.distance), 30);
  const span = Math.max(high - low, 20);
  const step = tickStep(span);
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step + (high % step === 0 ? step / 2 : 0);
  // Stack members who stand at the same advance. Their ranks come from the view's or the event's `ranks`.
  const byAdvance = new Map<number, TrackMember[]>();
  for (const member of onScale) {
    const key = member.advance ?? 0;
    byAdvance.set(key, [...(byAdvance.get(key) ?? []), member]);
  }
  const frontRank = new Set(track.partyFrontRank ?? []);
  const ranks = track.ranks ?? [];
  // The ranks hold for where everyone stood when they were stated. A round recorded before the events stated ranks
  // can move a member away from them, and the track then draws no ranks until the next view.
  const showRanks =
    (frontRank.size > 0 || ranks.length > 0) &&
    onScale.every((m) => track.rankAdvance === undefined || (track.rankAdvance[m.id] ?? null) === m.advance);
  const limit = maxColumns(laneWidth);
  const layout = (list: ReadonlyArray<readonly [number, readonly string[]]>) =>
    layoutParty(list, ranks, frontRank, showRanks, limit);
  const sketch = layout(
    [...byAdvance.entries()].map(([advance, stack]) => [advance, stack.map((m) => m.id)] as const),
  );
  const trayPx = fallen.length > 0 || leavers.length > 0 ? TRAY_PX : 0;
  // The monsters' labels need room to the right of the last token, and nothing does once no monster is on the track.
  const rightPx = (present.length > 0 ? LABEL_PX : 8) + (gone.length > 0 ? TRAY_PX : 0);
  // On a narrow track, members a few feet apart would draw their tokens over each other. A stack joins the one in
  // front of it when its first column would overlap that stack's last column. A joined stack draws its ranks in the
  // order of `ranks`, and each token's label still gives the member's own place.
  const footPx =
    laneWidth > 0 ? (laneWidth - (8 + sketch.widthPx + trayPx) - rightPx) / (max - min) : Infinity;
  const stacks = new Map<number, TrackMember[]>();
  let anchor: number | null = null;
  let previous: number | null = null;
  for (const advance of [...byAdvance.keys()].sort((a, b) => b - a)) {
    const members = byAdvance.get(advance) ?? [];
    const front = anchor === null ? [] : (stacks.get(anchor) ?? []);
    const frontWidth = anchor === null ? 0 : layout([[anchor, front.map((m) => m.id)]]).widthPx;
    if (anchor === null || previous === null || (anchor - advance) * footPx >= frontWidth + 4)
      anchor = advance;
    stacks.set(anchor, [...(stacks.get(anchor) ?? []), ...members]);
    previous = advance;
  }
  const party = layout([...stacks.entries()].map(([at, stack]) => [at, stack.map((m) => m.id)] as const));
  // Planned portraits stand at their planned advance, in the column of their rank in the preview's ranks, with no
  // band and no label. Without ranks, members planned to one advance are one count.
  const plannedFull = layoutPlanned(plannedMoves, plannedRanks, limit, footPx);
  // Margins in pixels that leave room for the party's columns, the group labels, and the set-aside trays. The
  // planned stacks keep their full width here, so the scale doesn't move when fewer of their marks draw.
  const leftPx = 8 + Math.max(party.widthPx, plannedFull.widthPx) + trayPx;
  // Each standing token, count, and band as a box in pixels, left to right from the lane's edge and down from the
  // lane's middle, so a planned mark that would come too near one draws less (ruling 2).
  const scalePx = laneWidth > 0 ? (laneWidth - leftPx - rightPx) / (max - min) : null;
  const xOf = (feet: number, offsetPx: number) => leftPx + offsetPx + (scalePx ?? 0) * (feet - min);
  const yOf = (row: number, count: number) => (row - (count - 1) / 2) * ROW - TOKEN / 2;
  const standingBoxes = party.columns.flatMap((column) => {
    const x = xOf(column.anchor, column.offsetPx);
    const tokens = column.overflow
      ? [{ x, y: yOf(0, 1), w: TOKEN, h: TOKEN }]
      : column.ids.map((_, row) => ({ x, y: yOf(row, column.ids.length), w: TOKEN, h: TOKEN_WITH_HP }));
    const band = column.band
      ? [
          {
            x: xOf(column.anchor, -BAND_PX),
            y: yOf(0, column.ids.length) - BAND_PAD,
            w: BAND_PX,
            h: (column.ids.length - 1) * ROW + TOKEN_WITH_HP + 2 * BAND_PAD,
          },
        ]
      : [];
    return [...tokens, ...band];
  });
  const plannedBlocked = (mark: PlannedPlace) => {
    if (scalePx === null) return false;
    const room = PLANNED_RING + PLANNED_CLEARANCE;
    const x = xOf(mark.anchor, mark.offsetPx) - room;
    const y = yOf(mark.row, mark.count) - room;
    const size = TOKEN + 2 * room;
    return standingBoxes.some(
      (box) => x < box.x + box.w && box.x < x + size && y < box.y + box.h && box.y < y + size,
    );
  };
  const plannedLayout =
    scalePx === null ? plannedFull : layoutPlanned(plannedMoves, plannedRanks, limit, footPx, plannedBlocked);
  const stacked = Math.max(
    1,
    ...present.map((g) => present.filter((other) => other.distance === g.distance).length),
  );
  // Groups at the same distance stack one above another at that distance, so the scale stays true. The lane is
  // tall enough for that stack and for the party's tallest column.
  const groupHeight = compact ? GROUP_HEIGHT_COMPACT : GROUP_HEIGHT;
  const extra = (stacked - 1) * groupHeight;
  const lane = laneSize(Math.max(laneRows ?? 0, party.tallest, plannedFull.tallest), extra, compact);
  const laneStyle: CSSProperties | undefined =
    lane.height !== (compact ? LANE_COMPACT : LANE)
      ? ({ height: `${lane.height}px`, '--center': `${lane.center}px` } as CSSProperties)
      : undefined;
  const tray = fitTray(lane.height - TRAY_TOP - 2 * TRAY_PAD, leavers.length, fallen.length);
  const shownLeavers = leavers.slice(0, tray.leavers);
  const moreLeavers = leavers.slice(tray.leavers);
  const moreFallen = fallen.slice(tray.fallen);
  const leaverTop = (row: number) => `${TRAY_TOP + TRAY_PAD + row * LEAVER_ROW}px`;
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
  const labelStride = Math.max(phone ? 2 : 1, Math.ceil(TICK_LABEL_PX / tickPx));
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
  const columnStyle = (column: TrackColumn, row = 0, count = 1): { left: string; top: string } => ({
    left: at(column.anchor, column.offsetPx),
    top: rowTop(row, count),
  });
  const memberStyle = (member: TrackMember): { left: string; top: string } => {
    const row = shownLeavers.indexOf(member);
    if (row !== -1) return { left: `${TRAY_TOKEN_LEFT}px`, top: leaverTop(row) };
    const place = party.places[member.id];
    return {
      left: at(place?.anchor ?? member.advance ?? 0, place?.offsetPx ?? -TOKEN),
      top: rowTop(place?.row ?? 0, place?.count ?? 1),
    };
  };
  const rankOf = (member: TrackMember): MemberPlace['rank'] => {
    const place = party.places[member.id];
    if (place !== undefined) return place.rank;
    const rank = showRanks ? ranks.findIndex((row) => row.includes(member.id)) : -1;
    return rank === -1 ? null : rank;
  };
  const labelOf = (member: TrackMember) =>
    memberLabel(member, meleeOf(member.id), plannedFor(member), rankOf(member));
  const bandWidth = BAND_PX;
  const bands = party.columns.filter((column) => column.band);
  // The labels under the later columns, centred under each.
  const rankLabels = party.columns.flatMap((column) => {
    const text = column.band ? null : columnRowLabel(column);
    return text === null ? [] : [{ column, text, centre: column.offsetPx + TOKEN / 2 }];
  });

  return (
    <figure
      className={cx(styles.track, compact && styles.compact, !animate && styles.still)}
      aria-label={`Battlefield: the party on the left, ${encounterAudience(ctx).text} on the right`}
    >
      <div ref={laneRef} className={styles.lane} style={laneStyle}>
        <div ref={lineRef} className={styles.line} style={{ left: at(0) }} aria-hidden="true"></div>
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
          const nearest = foremost === null ? null : Math.max(0, group.distance - foremost);
          const lit = focusSet.has(group.id);
          // bxapi's front rank says who is in melee with the group, so the track never measures it.
          const inMelee = group.frontRank.length > 0;
          const place = labelPlaces[group.id] ?? { above: false, maxWidth: null };
          const labelStyle: CSSProperties | undefined =
            place.maxWidth === null ? undefined : { maxWidth: `${place.maxWidth}px` };
          return (
            <div key={group.id}>
              {onScale.length > 0 && !inMelee && group.id === nearestId && (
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
                      {conditionsText(group)}
                    </span>
                  )}
                </span>
                <Pops pops={popsFor(group.id)} popKey={popKey} />
              </div>
            </div>
          );
        })}

        {bands.map((rank) => {
          const count = rank.ids.length;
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

        {plannedLayout.marks.flatMap((mark) => {
          const style = { left: at(mark.anchor, mark.offsetPx), top: rowTop(mark.row, mark.count) };
          if (mark.chip) {
            // Each member's own label already says where they will move, so the count's name lists who it holds.
            const names = mark.ids.flatMap((id) => {
              const member = track.members[id];
              return member ? [member.name] : [];
            });
            const label = `Planned: ${joinList(names)}`;
            return [
              <div
                key={`planned-${mark.anchor}-${mark.offsetPx}`}
                className={cx(styles.planned, styles.plannedCount)}
                style={style}
                title={label}
              >
                <span className="visually-hidden">{label}</span>
                <span aria-hidden="true">+{mark.ids.length}</span>
              </div>,
            ];
          }
          const member = mark.ids[0] === undefined ? undefined : track.members[mark.ids[0]];
          if (!member) return [];
          const color = colors[member.id];
          return [
            <span
              key={`${member.id}-planned`}
              className={styles.planned}
              style={{ ...style, borderColor: color }}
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
        })}

        {party.columns.flatMap((column) => {
          if (!column.overflow) return [];
          // The ranks that don't fit, as one count. Their names are in its label and its tooltip.
          const names = column.ids.flatMap((id) => {
            const member = track.members[id];
            return member ? [member.name] : [];
          });
          const label = `${columnLabel(column) ?? ''}: ${joinList(names)}`;
          const lit = column.ids.some((id) => focusSet.has(id));
          return [
            <div
              key={`overflow-${column.anchor}`}
              className={cx(styles.member, lit && styles.focus)}
              style={columnStyle(column)}
              title={label}
            >
              <span className="visually-hidden">{label}</span>
              <span className={styles.overflow} aria-hidden="true">
                +{column.ids.length}
              </span>
              <Pops pops={column.ids.flatMap((id) => popsFor(id))} popKey={popKey} />
            </div>,
          ];
        })}

        {trayPx > 0 && (
          <div className={cx(styles.fallen, leavers.length > 0 && styles.fallenBelow)}>
            {fallen.length > 0 && (
              <div className={styles.fallenTokens}>
                {fallen.slice(0, tray.fallen).map((member) => (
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
                {moreFallen.length > 0 && (
                  <TrayCount labels={moreFallen.map((member) => memberLabel(member))}>
                    <Pops pops={moreFallen.flatMap((member) => popsFor(member.id))} popKey={popKey} />
                  </TrayCount>
                )}
              </div>
            )}
          </div>
        )}
        {leavers.length > 0 && <div className={styles.scaleBreak} aria-hidden="true" />}

        {/* The deserters in the tray come from the same list as everyone on the scale, so a token that crosses into the
            tray moves there. */}
        {[...stacks.values(), shownLeavers].flatMap((stack) =>
          stack
            .filter((member) => !party.places[member.id]?.overflow)
            .map((member) => (
              <div
                key={member.id}
                className={cx(
                  styles.member,
                  focusSet.has(member.id) && styles.focus,
                  selected === member.id && styles.selected,
                  engaged.has(member.id) && styles.engaged,
                )}
                style={memberStyle(member)}
                title={labelOf(member)}
              >
                <span className="visually-hidden">{labelOf(member)}</span>
                <TokenPortrait
                  name={member.name}
                  characterClass={tokenClass(member.classId)}
                  color={colors[member.id]}
                  size={TOKEN}
                  selected={selected === member.id}
                  // Only a retainer deserts, and their coin tells their token from their employer's.
                  hired={member.deserting === true || undefined}
                  decorative
                  className={styles.memberToken}
                />
                {/* The lane shows no hit points of a companion whom the referee controls, for a referee either. */}
                {!member.companion && member.hp !== null && member.maxHp !== null && (
                  <span className={styles.memberHp} aria-hidden="true">
                    <span
                      style={{
                        width: `${Math.max(0, Math.min(100, (member.hp / Math.max(1, member.maxHp)) * 100))}%`,
                      }}
                    />
                  </span>
                )}
                {shownLeavers.includes(member) && (
                  <span className={styles.leaverDistance} aria-hidden="true">
                    <Icon name="chevron-left" size={12} />
                    {formatFeet(0 - (member.advance ?? 0), 'short')}
                  </span>
                )}
                <Pops pops={popsFor(member.id)} popKey={popKey} />
              </div>
            )),
        )}
        {moreLeavers.length > 0 && (
          <div className={styles.moreLeavers} style={{ top: leaverTop(shownLeavers.length) }}>
            <TrayCount labels={moreLeavers.map(labelOf)}>
              <Pops pops={moreLeavers.flatMap((member) => popsFor(member.id))} popKey={popKey} />
            </TrayCount>
          </div>
        )}
        {gone.length > 0 && (
          <div className={styles.gone}>
            {gone.map((group) => (
              <div key={group.id} className={styles.goneToken} title={groupLabel(group, null)}>
                <span className="visually-hidden">{goneLabel(group, peaks)}</span>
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
      <div ref={labelRowRef} className={styles.labels} aria-hidden="true">
        {trayPx > 0 && (
          <span className={styles.labelStart}>
            {fallen.length > 0 ? 'Fallen' : over ? 'Deserted' : 'Deserting'}
          </span>
        )}
        {bands.map((rank) => (
          <span
            key={`front-${rank.anchor}`}
            className={styles.rankLabel}
            style={{ left: at(rank.anchor, -bandWidth) }}
          >
            Front rank
          </span>
        ))}
        {rankLabels.map((label) => (
          <span
            key={`rank-${label.column.anchor}-${label.column.offsetPx}`}
            className={cx(styles.rankLabel, styles.rankLabelCentre)}
            style={{ left: at(label.column.anchor, label.centre) }}
          >
            {label.text}
          </span>
        ))}
        {/* Placed after each render from the labels drawn beside it, and hidden when it has no room. */}
        <span ref={partyLabelRef} className={styles.lineLabel} style={{ left: at(0) }}>
          Party line
        </span>
        {gone.length > 0 && <span className={styles.labelEnd}>{goneHeading(gone)}</span>}
      </div>
    </figure>
  );
}

/** The people in the tray who don't fit, as one count. Its name and its tooltip say who they are. */
function TrayCount({ labels, children }: { labels: readonly string[]; children: ReactNode }) {
  const label = labels.join('; ');
  return (
    <div className={styles.trayCount} title={label}>
      <span className="visually-hidden">{label}</span>
      <span aria-hidden="true">+{labels.length}</span>
      {children}
    </div>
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

/** Put overlapping marks in separate rows without shifting any mark along the scale. */
function stackMarks(positions: number[], clearance: number): number[] {
  const rows: number[][] = [];
  return positions.map((x) => {
    let i = 0;
    while (rows[i]?.some((other) => Math.abs(other - x) < clearance)) i++;
    (rows[i] ??= []).push(x);
    return i;
  });
}

function WildernessTrack({
  track,
  colors,
  focus = [],
  pops = [],
  popKey,
  selected,
  animate,
  planned,
}: RangeTrackProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(240);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observe = new ResizeObserver(() => setWidth(node.clientWidth));
    observe.observe(node);
    return () => observe.disconnect();
  }, []);
  const members = track.memberOrder.flatMap((id) => track.members[id] ?? []);
  const marks = members.flatMap((member) => {
    const at = member.advance;
    if (at == null || member.down) return [];
    const end = planned?.[member.id];
    return [
      { member, at, ghost: false },
      ...(end == null || end === at ? [] : [{ member, at: end, ghost: true }]),
    ];
  });
  const peaks = useGroupPeaks();
  const fallen = members.filter((m) => m.down);
  const allGroups = track.groupOrder.flatMap((id) => track.groups[id] ?? []);
  const groups = allGroups.filter((g) => !g.fled && g.count > 0);
  const gone = allGroups.filter((g) => g.fled || g.count === 0);
  const positions = marks.map((mark) => mark.at);
  const lo = Math.min(0, ...positions);
  const hi = Math.max(0, ...positions, ...groups.map((g) => g.distance));
  const fraction = (feet: number) => (feet - lo) / Math.max(1, hi - lo);
  const left = (feet: number) => `${fraction(feet) * 100}%`;
  const ticks = [lo];
  const step = tickStep(hi - lo);
  for (let t = Math.ceil(lo / step) * step; t < hi; t += step)
    if ((fraction(t) - fraction(ticks.at(-1) ?? lo)) * width >= 36 && (1 - fraction(t)) * width >= 54)
      ticks.push(t);
  if (hi !== lo) ticks.push(hi);
  const size = width < 360 ? 24 : TOKEN;
  const rowHeight = size + 8;
  const centres = positions.map((p) => fraction(p) * width);
  const rows = stackMarks(centres, size + 4);
  const groupCentres = groups.map((g) => fraction(g.distance) * width);
  const groupRows = stackMarks(groupCentres, 104);
  // Shorten the track when the two sides have room to stand beside each other.
  const partyHeight = (Math.max(0, ...rows) + 1) * rowHeight;
  const clearance = centres.reduce(
    (highest, x, i) =>
      groupCentres.some((other) => Math.abs(other - x) < 52 + size / 2)
        ? Math.max(highest, ((rows[i] ?? 0) + 1) * rowHeight)
        : highest,
    0,
  );
  const groupRowHeight = groups.some((g) => conditionsText(g)) ? 68 : 52;
  const groupHeight = (Math.max(0, ...groupRows) + 1) * groupRowHeight;
  const height = Math.max(partyHeight, clearance + groupHeight) + 16;
  const onLine = marks.every((mark) => mark.ghost || mark.at === 0);
  const floats = (id: string) => <Pops pops={pops.filter((pop) => pop.tokenId === id)} popKey={popKey} />;
  return (
    <figure
      className={cx(styles.track, !animate && styles.still)}
      aria-label={`Range track, ${lo} to ${hi} feet`}
    >
      <div className={styles.outdoors} style={{ height }} ref={ref}>
        <span className={styles.line} style={{ left: left(0) }} aria-hidden="true" />
        {ticks.map((t) => (
          <span key={t} className={styles.scale} style={{ left: left(t) }} aria-hidden="true">
            {t === hi ? formatFeet(t) : t}
          </span>
        ))}
        {groups.map((g, i) => {
          const label = trackLabels(g);
          const distance = formatFeet(g.distance);
          const name = groupLabel(g, null, true);
          const detail = groupLabel(g, onLine ? g.distance : null);
          return (
            <span
              key={g.id}
              className={cx(
                styles.outdoorGroup,
                g.fleeing && styles.fleeing,
                focus.includes(g.id) && styles.activeMark,
              )}
              style={{ left: left(g.distance), bottom: 8 + clearance + (groupRows[i] ?? 0) * groupRowHeight }}
              role="img"
              aria-label={name}
              title={detail}
            >
              <strong>
                <span>
                  {groupHeading(label)} {countBadge(label)}
                </span>
                {g.fleeing && <Icon name="arrow-right" size={12} />}
              </strong>
              {distance}
              {conditionsText(g) && <span className={styles.groupConditions}>{conditionsText(g)}</span>}
              {floats(g.id)}
            </span>
          );
        })}
        {marks.map(({ member: m, at, ghost }, i) => {
          const label = `${m.name}${ghost ? ' after the move' : ''}, ${linePosition(at)}`;
          const rank = track.ranks?.findIndex((row) => row.includes(m.id));
          return (
            <span
              key={m.id + String(ghost)}
              className={cx(
                styles.outdoorMember,
                ghost && styles.plannedMark,
                !ghost && rank === 0 && styles.frontMark,
                focus.includes(m.id) && styles.activeMark,
              )}
              style={{ left: left(at), bottom: 8 + (rows[i] ?? 0) * rowHeight }}
              role="img"
              aria-label={label}
              title={ghost ? label : memberLabel(m, [], null, rank == null || rank < 0 ? null : rank)}
            >
              <TokenPortrait
                name={m.name}
                color={colors[m.id]}
                characterClass={tokenClass(m.classId)}
                size={size}
                decorative
                selected={selected === m.id}
              />
              {!ghost && floats(m.id)}
            </span>
          );
        })}
      </div>
      {fallen.length > 0 && (
        <div className={styles.outdoorTray}>
          Fallen
          {fallen.map((m) => (
            <span key={m.id} role="img" aria-label={memberLabel(m)} title={memberLabel(m)}>
              <TokenPortrait
                name={m.name}
                characterClass={tokenClass(m.classId)}
                size={24}
                state="dead"
                color={colors[m.id]}
                decorative
              />
              {floats(m.id)}
            </span>
          ))}
        </div>
      )}
      {gone.length > 0 && (
        <div className={styles.outdoorTray}>
          {goneHeading(gone)}
          {gone.map((g) => (
            <span key={g.id} role="img" aria-label={goneLabel(g, peaks)} title={goneLabel(g, peaks)}>
              <TokenPortrait
                name={groupHeading(trackLabels(g))}
                kind="monster"
                size={24}
                state={g.count === 0 ? 'dead' : 'normal'}
                decorative
              />
              {floats(g.id)}
            </span>
          ))}
        </div>
      )}
    </figure>
  );
}
