import { z } from 'zod';
import { LevelRef, UserId } from './common';

/**
 * What the people in a game with no referee are in the middle of. The server sends each notice to the others and never
 * stores it. A notice has only IDs and positions that every player's view of the game already shows, and no text.
 */

/** A cell of a level, in whole cells. */
const Cell = { x: z.number().int(), y: z.number().int() };

/**
 * Where on a level a walk goes: a room that the party has entered (`area_id`), a known stair or other transition, the way
 * back to town, or any other square on the party's map.
 */
export const WalkTarget = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('room'), area_id: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal('transition'), ...Cell }),
  z.strictObject({ kind: z.literal('way_out') }),
  z.strictObject({ kind: z.literal('square'), ...Cell }),
]);
/** Where on a level a walk goes. */
export type WalkTarget = z.infer<typeof WalkTarget>;

/** A walk that a person is taking the party on. */
export const WalkActivity = z.strictObject({
  kind: z.literal('walk'),
  ...LevelRef.shape,
  to: WalkTarget,
});
/** A walk that a person is taking the party on. */
export type WalkActivity = z.infer<typeof WalkActivity>;

/** The places in town that have a page of their own. */
export const TownPlace = z.enum(['outfitter', 'temple', 'treasure', 'rest', 'retainers']);
/** A place in town that has a page of its own. */
export type TownPlace = z.infer<typeof TownPlace>;

/**
 * A place in town that a person has open. `service` is the position in the player view's `town_offered_services`, counting
 * from 0, of the place, or `null` when the adventure's author didn't name it.
 */
export const TownPlaceActivity = z.strictObject({
  kind: z.literal('town_place'),
  place: TownPlace,
  service: z.number().int().min(0).max(1000).nullable(),
});
/** A place in town that a person has open. */
export type TownPlaceActivity = z.infer<typeof TownPlaceActivity>;

/** What a person is in the middle of. */
export const Activity = z.discriminatedUnion('kind', [WalkActivity, TownPlaceActivity]);
/** What a person is in the middle of. */
export type Activity = z.infer<typeof Activity>;

/** What one person in the game is in the middle of. */
export const PersonActivity = z.object({ user_id: UserId, activity: Activity });
/** What one person in the game is in the middle of. */
export type PersonActivity = z.infer<typeof PersonActivity>;

/**
 * The walk that a step belongs to. The browser makes a new `id` for each walk and sends the same walk with each of its
 * steps. The server never sends the ID to the others.
 */
export const WalkStep = z.strictObject({ id: z.uuid(), ...LevelRef.shape, to: WalkTarget });
/** The walk that a step belongs to. */
export type WalkStep = z.infer<typeof WalkStep>;

/** The commands that can be a step of a walk. */
export const WALK_COMMANDS: readonly string[] = ['move_party', 'open_door'];

/**
 * Say which place in town the person has open, and say it again every few seconds while it stays open, because the server
 * drops a notice that nobody renews. `null` ends the person's notice, whether it is a place or a walk. A walk begins with
 * its first step and not with this message. The server ignores a place while the party isn't in town, and any place at a
 * refereed table.
 */
export const ClientActivityMessage = z.strictObject({
  type: z.literal('activity'),
  activity: TownPlaceActivity.nullable(),
});

/** Stop the walk that a person is taking the party on. Any member of a game with no referee may. */
export const StopWalkMessage = z.strictObject({ type: z.literal('stop_walk'), user_id: UserId });

/** What the others in the game are in the middle of. It replaces the client's list, and never has the recipient. */
export const ActivitiesMessage = z.object({
  type: z.literal('activities'),
  activities: z.array(PersonActivity),
});

/**
 * Someone stopped the recipient's walk. `walk_id` is the ID from its steps, and `user_id` is who stopped it. The server
 * refuses every later step of that walk with `walk_stopped`.
 */
export const WalkStoppedMessage = z.object({
  type: z.literal('walk_stopped'),
  walk_id: z.string(),
  user_id: UserId,
});

/** The command of someone else that came before a refused one: who sent it, and the `seq` of its feed entry. */
export const ActedFirst = z.object({ user_id: UserId, seq: z.number().int() });
/** The command of someone else that came before a refused one. */
export type ActedFirst = z.infer<typeof ActedFirst>;
