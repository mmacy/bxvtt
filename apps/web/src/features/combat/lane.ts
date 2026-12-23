/**
 * The battle's lane: how many rows of tokens the range track keeps room for, fixed for the whole battle, and the
 * words for each group's distance, which the collapsed board shows in place of the track.
 */
import type { GameEntry } from '@bxvtt/shared/protocol';
import { countedLabel, formatFeet } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import { playedFeed, useFeed, usePlayerView, useTableId } from '@/app';
import { useCombatMemory, type CombatSnapshot } from './memory';
import type { TrackGroup, TrackState } from './playback';

/**
 * How many people of the party stand: alive, conscious, and not turned to stone. The view gives no hit points for a
 * companion whom the referee controls, so only their conditions count.
 */
function standing({ party, companions = [] }: Pick<CombatSnapshot, 'party' | 'companions'>): number {
  const upright = (person: { conditions: readonly string[] }) =>
    !person.conditions.includes('dead') && !person.conditions.includes('petrified');
  return (
    party.filter((member) => member.current_hp > 0 && upright(member)).length +
    companions.filter((companion) => !companion.dead && upright(companion)).length
  );
}

/** Each battle's row count once known, by `table:revision` of the entry that started it, so it never changes. */
const known = new Map<string, number>();

/** Forgets the row counts. Tests call it between cases. */
export function resetLaneRows(): void {
  known.clear();
}

/**
 * The number of rows the range track keeps room for in this battle: the members standing when the battle started,
 * and no more than one rank holds, `PlayerView.rank_width`, because each rank is a column of its own (spec 217,
 * K-14). It stays the same all battle, so the lane never changes height between rounds. When this browser didn't
 * see the battle start, such as after a reload, it counts the members who aren't dead when it first looks. A view
 * without a rank width, from an engine before osrlib 2.17.0, leaves the count of members.
 */
export function useLaneRows(): number {
  const width = usePlayerView()?.rank_width ?? null;
  const members = useMemberRows();
  return width !== null && width > 0 ? Math.min(width, members) : members;
}

/** The members standing when the battle started, or not dead when this browser first looked. */
function useMemberRows(): number {
  const feed = useFeed();
  const tableId = useTableId();
  const view = usePlayerView();
  const snapshots = useCombatMemory((s) => s.snapshots);
  const startRevision = useMemo(
    () =>
      playedFeed(feed)
        .filter(
          (e): e is GameEntry =>
            e.kind === 'game' && e.events.some((ev) => ev.event_type === 'battle_started'),
        )
        .at(-1)?.revision ?? null,
    [feed],
  );
  const key = `${tableId}:${startRevision ?? 'none'}`;
  const atStart =
    startRevision === null
      ? undefined
      : snapshots.find((s) => s.tableId === tableId && s.revision === startRevision);
  // The count from the battle's start wins, and is kept once the snapshot leaves the combat memory.
  if (atStart) {
    const rows = Math.max(1, standing(atStart));
    known.set(key, rows);
    return rows;
  }
  const remembered = known.get(key);
  if (remembered !== undefined) return remembered;
  const alive = [
    ...(view?.party ?? []).filter((member) => !member.conditions.includes('dead')),
    ...(view?.companions ?? []).filter((companion) => !companion.dead),
  ];
  const rows = Math.max(1, alive.length);
  if (startRevision !== null) known.set(key, rows);
  return rows;
}

/**
 * A group's distance in the track's own words: "In melee" when bxapi puts members in its front rank, and
 * otherwise how far it stands from the party's foremost member, such as "30' away". A fleeing group reads
 * "Fleeing, 90' away".
 *
 * @param group - The group, as the track has it at the beat on screen.
 * @param track - The battlefield, for the party's foremost member.
 */
export function groupStateText(group: TrackGroup, track: TrackState): string {
  const advances = Object.values(track.members)
    .filter((m) => !m.down && m.advance !== null)
    .map((m) => m.advance ?? 0);
  const front = advances.length > 0 ? Math.max(...advances) : 0;
  const place =
    group.frontRank.length > 0
      ? 'In melee'
      : `${formatFeet(Math.max(0, group.distance - front), 'short')} away`;
  return group.fleeing ? `Fleeing, ${place.charAt(0).toLowerCase()}${place.slice(1)}` : place;
}

/**
 * The collapsed board's line: each living group that is still in the fight, with its count and its distance, in
 * the track's order. Example: "4 skeletons, 10' away · 2 goblins, in melee".
 *
 * @param track - The battlefield at the beat on screen.
 */
export function distanceLine(track: TrackState): string {
  return track.groupOrder
    .map((id) => track.groups[id])
    .filter((g): g is TrackGroup => g !== undefined && !g.fled && g.count > 0)
    .map((g) => {
      const state = groupStateText(g, track);
      return `${countedLabel(g.label, g.labelPlural, g.count)}, ${state.charAt(0).toLowerCase()}${state.slice(1)}`;
    })
    .join(' · ');
}
