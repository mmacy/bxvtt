/** What the play screen says about friends: who is away and for how long, and what one of them is in the middle of. */
import type {
  DeclarationsState,
  FeedEntry,
  GameEntry,
  PlayerView,
  TownPlaceActivity,
  WalkActivity,
} from '@bxvtt/shared/protocol';
import {
  areaPlace,
  extendContextWithEntryNames,
  goodsText,
  joinList,
  memberName,
  nameInSentence,
  type TextContext,
} from '@bxvtt/shared/text';
import { parseService } from '@/features/town/services';

/**
 * How long a person has been away, to follow the **Away** badge: "for 5 minutes". It's `null` for the first minute.
 *
 * @param since - When they became away.
 * @param now - The server's time now, in milliseconds since the epoch.
 */
export function awayFor(since: string, now: number): string | null {
  const minutes = Math.floor((now - Date.parse(since)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return null;
  if (minutes < 60) return `for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.floor(minutes / 60);
  return `for ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

const STAIRS: Readonly<Record<string, string>> = {
  stairs_up: 'the stairs up',
  stairs_down: 'the stairs down',
};

/** The name of the place that a friend's walk goes to, or `null` for a square with no name of its own. */
function walkPlace(walk: WalkActivity, view: PlayerView): string | null {
  const { to } = walk;
  if (to.kind === 'way_out') return 'the way back to town';
  if (to.kind === 'square') return null;
  const level = view.explored.find(
    (entry) => entry.dungeon_id === walk.dungeon_id && entry.level_number === walk.level_number,
  );
  if (to.kind === 'room') {
    const area = level?.areas.find((entry) => entry.id === to.area_id);
    return area === undefined ? null : areaPlace(area.name);
  }
  const stair = level?.transitions.find(
    (transition) => transition.position[0] === to.x && transition.position[1] === to.y,
  );
  return stair === undefined ? null : (STAIRS[stair.kind] ?? null);
}

/**
 * The line for a friend's walk, such as "Cy is walking the party to the guardroom."
 *
 * @param name - The friend's name.
 * @param walk - The walk.
 * @param view - The player view, which has the names of the places.
 */
export function walkText(name: string, walk: WalkActivity, view: PlayerView): string {
  const place = walkPlace(walk, view);
  // `status.walk.friend` has no form for a square with no name, so this is its sentence without the place.
  return place === null ? `${name} is walking the party.` : `${name} is walking the party to ${place}.`;
}

/**
 * What to call a place that no line of the town's text names, after "is in". `null` for people for hire, who are in no
 * place of their own.
 */
const UNNAMED: Readonly<Record<TownPlaceActivity['place'], string | null>> = {
  outfitter: 'the outfitter',
  temple: 'the temple',
  treasure: 'a shop',
  rest: 'the inn',
  retainers: null,
};

/**
 * The line for a friend who has a place in town open, such as "Ben is in Ostler's store.", or `null` when the place has
 * no name.
 *
 * @param name - The friend's name.
 * @param activity - The place.
 * @param view - The player view, which has the names that the town's text gives.
 */
export function townPlaceText(name: string, activity: TownPlaceActivity, view: PlayerView): string | null {
  const line = view.town_services[activity.service ?? -1];
  const named = line === undefined ? '' : parseService(line).name;
  // "Widow Marl, moneychanger" names a person, and nobody is in one.
  const place = named !== '' && !named.includes(',') ? nameInSentence(named) : UNNAMED[activity.place];
  return place === null ? null : `${name} is in ${place}.`;
}

/**
 * What a person who comes back reads about the orders that friends gave for their characters, or `null` when nobody gave
 * any: "While you were away, Ana gave orders for Garrick. Garrick gave away a rope."
 *
 * @param entries - The feed entries that arrived while the person was away.
 * @param standing - The declarations that friends made for the person's characters in a round that isn't over, which the feed
 *   doesn't have.
 * @param me - The person's user ID.
 * @param nameOf - Names a person by ID.
 * @param ctx - The text context.
 */
export function whileAwayText(
  entries: readonly FeedEntry[],
  standing: readonly StandIn[],
  me: string,
  nameOf: (userId: string) => string,
  ctx: TextContext,
): string | null {
  const givers = new Set<string>();
  const members = new Set<string>();
  const gave: string[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'game') continue;
    const named = extendContextWithEntryNames(ctx, entry.names);
    for (const { memberId, by } of standInsFor(entry, me)) {
      givers.add(nameOf(by));
      members.add(memberName(memberId, named));
    }
    if (entry.for_user_id !== me) continue;
    for (const event of entry.events)
      if (event.event_type === 'items_given' && event.character_id === entry.actor_id)
        gave.push(
          `${memberName(event.character_id, named)} gave away ${goodsText(event.item_ids, event.coins, event.coins_gp_value, named)}.`,
        );
  }
  for (const { memberId, by } of standing) {
    givers.add(nameOf(by));
    members.add(memberName(memberId, ctx));
  }
  if (givers.size === 0) return null;
  return [
    `While you were away, ${joinList([...givers])} gave orders for ${joinList([...members])}.`,
    ...gave,
  ].join(' ');
}

/** An order that someone else gave for a person's character. */
export interface StandIn {
  memberId: string;
  /** Who gave it. */
  by: string;
}

/** The key of a stand-in in the round that was open when the person last looked. */
export function standInKey({ memberId, by }: StandIn): string {
  return `${memberId} ${by}`;
}

/**
 * Leaves out the orders of one round that a person has seen or heard of. When that round ended in the meantime, its orders
 * are in its entry, and the standing ones belong to a later round. A restored save starts the round over.
 *
 * @param entries - The feed entries that arrived since the person last looked.
 * @param standing - The declarations that friends made for the person's characters in the open round.
 * @param heard - The {@link standInKey} of each one that stood when the person last looked.
 */
export function unheardOrders(
  entries: readonly FeedEntry[],
  standing: readonly StandIn[],
  heard: readonly unknown[],
): { entries: readonly FeedEntry[]; standing: readonly StandIn[] } {
  const end = entries.find(
    (entry) =>
      (entry.kind === 'system' && entry.code === 'save_restored') ||
      (entry.kind === 'game' &&
        (entry.command_type === 'resolve_battle_round' || entry.command_type === 'declare_tactical_round')),
  );
  if (end === undefined)
    return { entries, standing: standing.filter((order) => !heard.includes(standInKey(order))) };
  if (end.kind !== 'game' || end.stood_in === undefined) return { entries, standing };
  const stood_in = end.stood_in.filter(
    (stand) => !heard.includes(standInKey({ memberId: stand.member_id, by: stand.user_id })),
  );
  return { entries: entries.map((entry) => (entry === end ? { ...end, stood_in } : entry)), standing };
}

/** The declarations of a round that isn't over, as either kind of battle has them. */
type Declared = Pick<DeclarationsState, 'active' | 'declared_by' | 'declared_for'>;

/**
 * The declarations that friends made for a person's characters in the round that is being declared.
 *
 * @param states - The declarations of each kind of battle.
 * @param me - The person's user ID.
 */
export function standingFor(states: ReadonlyArray<Declared | null>, me: string): StandIn[] {
  return states.flatMap((state) =>
    state?.active === true
      ? Object.entries(state.declared_for ?? {}).flatMap(([memberId, player]) => {
          const by = state.declared_by[memberId];
          return player === me && by !== undefined && by !== me ? [{ memberId, by }] : [];
        })
      : [],
  );
}

/** The orders in an entry that someone else gave for a person's characters. */
function standInsFor(entry: GameEntry, me: string): StandIn[] {
  const own =
    entry.for_user_id === me && entry.actor_id != null && entry.user_id !== null && entry.user_id !== me
      ? [{ memberId: entry.actor_id, by: entry.user_id }]
      : [];
  const round = (entry.stood_in ?? []).flatMap((stand) =>
    stand.for_user_id === me && stand.user_id !== me
      ? [{ memberId: stand.member_id, by: stand.user_id }]
      : [],
  );
  return [...own, ...round];
}
