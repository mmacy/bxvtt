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
  /** The group each monster was in before the command, by monster ID. */
  monsterGroups: Readonly<Record<string, string>>;
  /** The monsters whose death the counts already took off, so a second event for one doesn't count twice. */
  fallen?: readonly string[];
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
  for (const [id, monster] of Object.entries(names?.monsters ?? {})) {
    if (monster.group_id !== undefined) monsterGroups[id] = monster.group_id;
  }
  return { alive, monsterGroups };
}

/** The monster ID a `death` event names, or `undefined` for any other event. */
function deathOf(event: { event_type: string }): string | undefined {
  if (event.event_type !== 'death') return undefined;
  const target = (event as { target_id?: unknown }).target_id;
  return typeof target === 'string' ? target : undefined;
}

/**
 * The group counts after some events: each death of a monster in a counted group takes one off its group.
 *
 * @param counts - The counts before the events.
 * @param events - The events, in order.
 */
export function advanceGroupCounts(
  counts: GroupCounts,
  events: ReadonlyArray<{ event_type: string }>,
): GroupCounts {
  let alive: Record<string, number> | undefined;
  const fallen = new Set(counts.fallen ?? []);
  for (const event of events) {
    const monster = deathOf(event);
    if (monster === undefined || fallen.has(monster)) continue;
    const group = counts.monsterGroups[monster];
    const current = group === undefined ? undefined : (alive ?? counts.alive)[group];
    if (group === undefined || current === undefined) continue;
    alive ??= { ...counts.alive };
    alive[group] = Math.max(0, current - 1);
    fallen.add(monster);
  }
  return alive === undefined ? counts : { ...counts, alive, fallen: [...fallen] };
}

/**
 * A context whose groups have the living counts of `counts`. A group with none alive keeps no count, so it
 * reads by the most it has had alive, as a group whose last member fell does.
 *
 * @param ctx - The context, which isn't changed.
 * @param counts - The counts.
 */
export function withGroupCounts(ctx: TextContext, counts: GroupCounts): TextContext {
  const next = cloneContext(ctx);
  for (const [id, alive] of Object.entries(counts.alive)) {
    const group = next.groups[id];
    if (group === undefined) continue;
    const { count: _count, ...rest } = group;
    const size = Math.max(group.size ?? 0, alive);
    next.groups[id] = { ...rest, ...(alive > 0 ? { count: alive } : {}), ...(size > 0 ? { size } : {}) };
  }
  return next;
}
