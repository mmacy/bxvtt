/** A function that returns a number from 0 up to, and not including, 1, as `Math.random` does. */
export type Random = () => number;

/** One item of a list, chosen uniformly. The list must not be empty. */
export function pickOne<T>(items: readonly T[], random: Random): T {
  const index = Math.min(items.length - 1, Math.floor(random() * items.length));
  return items[index] as T;
}

/** Up to `count` distinct items of a list, chosen uniformly. */
export function pickSome<T>(items: readonly T[], count: number, random: Random): T[] {
  const pool = [...items];
  const chosen: T[] = [];
  while (chosen.length < count && pool.length > 0) {
    const index = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    chosen.push(...pool.splice(index, 1));
  }
  return chosen;
}
