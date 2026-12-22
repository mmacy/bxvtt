/**
 * The order of the battle board's rows. It is fixed when the battle starts, so a row never moves during a fight, even
 * when a person changes hands.
 */
import { useTableId } from '@/app';
import type { BattlePerson } from './people';

/** The largest party whose every member has a full row. In a larger one, the people you declare for come first. */
export const FULL_ROWS = 6;

interface RowOrder {
  /** Whether the party is large, so the people somebody else declares for have short rows. */
  short: boolean;
  /** The party's IDs, in the order of the rows. */
  ids: readonly string[];
}

/** Each battle's order once known, by `table:seq` of the entry that started it. */
const known = new Map<string, RowOrder>();

/** Forgets the orders. Tests call it between cases. */
export function resetRowOrder(): void {
  known.clear();
}

/**
 * The rows of a battle that starts: marching order, and in a party of more than {@link FULL_ROWS}, the viewer's own
 * people before everyone else.
 *
 * @param ids - The party's IDs in marching order.
 * @param isOwn - Whether the viewer declares for a person.
 */
export function startingOrder(ids: readonly string[], isOwn: (memberId: string) => boolean): RowOrder {
  if (ids.length <= FULL_ROWS) return { short: false, ids };
  return { short: true, ids: [...ids.filter(isOwn), ...ids.filter((id) => !isOwn(id))] };
}

/**
 * The board's people in the order of their rows. Someone who joins during the battle comes last.
 *
 * @param people - Everyone in the fight, in marching order.
 * @param isOwn - Whether the viewer declares for a person.
 * @param battleStart - The feed's `seq` of the entry that started the battle.
 */
export function useRowOrder(
  people: readonly BattlePerson[],
  isOwn: (memberId: string) => boolean,
  battleStart: number,
): { short: boolean; rows: readonly BattlePerson[] } {
  const key = `${useTableId()}:${battleStart}`;
  let order = known.get(key);
  if (order === undefined) {
    order = startingOrder(
      people.map(({ person }) => person.id),
      isOwn,
    );
    if (people.length > 0) known.set(key, order);
  }
  const place = new Map(order.ids.map((id, index) => [id, index]));
  const rows = [...people].sort(
    (a, b) => (place.get(a.person.id) ?? place.size) - (place.get(b.person.id) ?? place.size),
  );
  return { short: order.short, rows };
}
