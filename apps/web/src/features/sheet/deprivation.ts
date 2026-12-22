import type { PlayerView } from '@bxvtt/shared/bxapi';
import { count } from '@bxvtt/shared/text';

type Deprivation = PlayerView['deprivation'][string];

/**
 * How long someone has gone without food and water, such as `2 days without food, 1 day without water`. It's empty for
 * someone who has had both.
 */
export function deprivationText({ food_days, water_days }: Deprivation): string {
  const food = food_days ?? 0;
  const water = water_days ?? 0;
  if (food > 0 && food === water) return `${count(food, 'day')} without food or water`;
  return [
    ...(food > 0 ? [`${count(food, 'day')} without food`] : []),
    ...(water > 0 ? [`${count(water, 'day')} without water`] : []),
  ].join(', ');
}

/** People who have gone without the same things for the same time. */
export interface DeprivedGroup {
  names: string[];
  /** What {@link deprivationText} says about each of them. */
  state: string;
}

/**
 * The people who go hungry or thirsty, grouped by how long, in the order given.
 *
 * @param deprivation - The player view's `deprivation`, by member ID.
 * @param people - The party, in marching order.
 */
export function deprivedGroups(
  deprivation: PlayerView['deprivation'],
  people: ReadonlyArray<{ id: string; name: string }>,
): DeprivedGroup[] {
  const groups = new Map<string, DeprivedGroup>();
  for (const { id, name } of people) {
    const state = deprivationText(deprivation[id] ?? {});
    if (state === '') continue;
    const group = groups.get(state) ?? { names: [], state };
    group.names.push(name);
    groups.set(state, group);
  }
  return [...groups.values()];
}
