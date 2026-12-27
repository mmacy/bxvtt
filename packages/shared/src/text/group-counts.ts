/**
 * How many of each monster group are alive at each event of a command, so a line that names a group reads
 * singular or plural for the group as it stood then. A feed entry's `names` records only the counts after the
 * command, so a group of two goblins whose first goblin dies late in the round would read "The goblin is now 10
 * feet away." for the move before the death.
 */

import { cloneContext, type EntryNamesLike, type TextContext } from './context';

/** The living count of each group at one point in a command's events, and which group each monster is in. */
export interface GroupCounts {
  /** How many of each group are alive, by group ID. */
  alive: Readonly<Record<string, number>>;
  /** The group each monster is in at this point, by monster ID. It starts as the group before the command. */
  monsterGroups: Readonly<Record<string, string>>;
  /** The monsters that are down at this point, so a second event for one doesn't count twice. */
  fallen?: readonly string[];
  /** The new group of each monster that a split in the command moves, by monster ID, until the split. */
  moves?: Readonly<Record<string, string>>;
}

/**
 * The group counts a feed entry recorded from before its command, or `undefined` for an entry with none, such
 * as one stored before the server recorded them. Pass the result to `describeEvents` as `groupCounts`.
 *
 * @param names - The entry's `names`.
 */
export function entryGroupCounts(names: EntryNamesLike | undefined): GroupCounts | undefined {
  const alive: Record<string, number> = {};
  for (const [id, group] of Object.entries(names?.groups ?? {})) {
    if (group.count_before !== undefined) alive[id] = group.count_before;
  }
  if (Object.keys(alive).length === 0) return undefined;
  const monsterGroups: Record<string, string> = {};
  const fallen: string[] = [];
  const moves: Record<string, string> = {};
  for (const [id, monster] of Object.entries(names?.monsters ?? {})) {
    if (monster.group_id === undefined) continue;
    monsterGroups[id] = monster.group_id;
    if (monster.defeated_before === true) fallen.push(id);
    else if (monster.group_after !== undefined) moves[id] = monster.group_after;
  }
  return {
    alive,
    monsterGroups,
    ...(fallen.length > 0 ? { fallen } : {}),
    ...(Object.keys(moves).length > 0 ? { moves } : {}),
  };
}

/** The events that first name the new group of a split: a turned or frightened part running, or helpless ones left. */
const SPLIT_EVENTS = new Set(['monster_fled', 'monsters_left_behind']);

/**
 * The group counts after some events. A death takes a monster off its group, a monster getting back up puts it
 * back, and the event that names the new group of a split moves its monsters there from their old group.
 *
 * @param counts - The counts before the events.
 * @param events - The events, in order.
 */
export function advanceGroupCounts(
  counts: GroupCounts,
  events: ReadonlyArray<{ event_type: string }>,
): GroupCounts {
  const alive: Record<string, number> = { ...counts.alive };
  const groups: Record<string, string> = { ...counts.monsterGroups };
  const fallen = new Set(counts.fallen ?? []);
  const moves: Record<string, string> = { ...counts.moves };
  let changed = false;
  const shift = (group: string, by: number) => {
    const current = alive[group];
    if (current === undefined) return;
    alive[group] = Math.max(0, current + by);
    changed = true;
  };
  for (const event of events) {
    const record = event as { event_type: string; target_id?: unknown; group_id?: unknown };
    const target = typeof record.target_id === 'string' ? record.target_id : undefined;
    const group = target === undefined ? undefined : groups[target];
    if (record.event_type === 'death' && target !== undefined && group !== undefined && !fallen.has(target)) {
      shift(group, -1);
      fallen.add(target);
      changed = true;
    } else if (record.event_type === 'monster_revived' && target !== undefined && group !== undefined) {
      if (fallen.delete(target)) {
        shift(group, 1);
        changed = true;
      }
    } else if (SPLIT_EVENTS.has(record.event_type) && typeof record.group_id === 'string') {
      const split = record.group_id;
      for (const [monster, to] of Object.entries(moves)) {
        if (to !== split) continue;
        delete moves[monster];
        const from = groups[monster];
        groups[monster] = split;
        changed = true;
        if (fallen.has(monster)) continue;
        if (from !== undefined) shift(from, -1);
        alive[split] = (alive[split] ?? 0) + 1;
      }
    }
  }
  if (!changed) return counts;
  return {
    alive,
    monsterGroups: groups,
    ...(fallen.size > 0 ? { fallen: [...fallen] } : {}),
    ...(Object.keys(moves).length > 0 ? { moves } : {}),
  };
}

/**
 * A context whose groups have the living counts of `counts`, and whose monsters are in the groups it says, up or down. A
 * group with none alive has a count of 0, so it no longer counts among the groups the party faces, and it reads by the most it has
 * had alive.
 *
 * @param ctx - The context, which isn't changed.
 * @param counts - The counts.
 */
export function withGroupCounts(ctx: TextContext, counts: GroupCounts): TextContext {
  const next = cloneContext(ctx);
  for (const [id, alive] of Object.entries(counts.alive)) {
    const group = next.groups[id];
    if (group === undefined) continue;
    const size = Math.max(group.size ?? 0, alive);
    next.groups[id] = { ...group, count: alive, ...(size > 0 ? { size } : {}) };
  }
  for (const [id, groupId] of Object.entries(counts.monsterGroups)) {
    const monster = next.monsters[id];
    if (monster !== undefined)
      next.monsters[id] = { ...monster, groupId, down: counts.fallen?.includes(id) === true };
  }
  return next;
}
