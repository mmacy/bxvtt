import { z } from 'zod';
import { GameNumber, LevelRef, MemberId, UserId } from './common';

/**
 * What the people in a game with no referee are in the middle of. The server sends each notice to the others, and one
 * about a friend's orders to everyone. It never stores them. A notice has only IDs and positions that every player's view of the game already shows, and no text.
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
  /** The walk's ID, which a request to stop it names. */
  walk_id: z.uuid(),
  ...LevelRef.shape,
  to: WalkTarget,
});
/** A walk that a person is taking the party on. */
export type WalkActivity = z.infer<typeof WalkActivity>;

/** The places in town that have a page of their own. */
export const TownPlace = z.enum(['outfitter', 'temple', 'treasure', 'retainers']);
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

/**
 * The orders that a person gives in a battle on a grid for members whom nobody here plays: those of a friend who is away,
 * a member without a player, and a member whom the round has waited long for. No two people have the same member.
 */
export const OrdersActivity = z.strictObject({
  kind: z.literal('orders'),
  character_ids: z.array(MemberId).min(1).max(100),
});
/** The orders that a person gives in a battle on a grid for members whom nobody here plays. */
export type OrdersActivity = z.infer<typeof OrdersActivity>;

/** What a person is in the middle of. */
export const Activity = z.discriminatedUnion('kind', [WalkActivity, TownPlaceActivity, OrdersActivity]);
/** What a person is in the middle of. */
export type Activity = z.infer<typeof Activity>;

/** What one person in the game is in the middle of. */
export const PersonActivity = z.object({ user_id: UserId, activity: Activity });
/** What one person in the game is in the middle of. */
export type PersonActivity = z.infer<typeof PersonActivity>;

/**
 * The walk that a step belongs to. The browser makes a new `id` for each walk and sends the same walk with each of its
 * steps. The others get the ID with the notice of the walk, and can stop that walk with it.
 */
export const WalkStep = z.strictObject({ id: z.uuid(), ...LevelRef.shape, to: WalkTarget });
/** The walk that a step belongs to. */
export type WalkStep = z.infer<typeof WalkStep>;

/** The commands that can be a step of a walk. */
export const WALK_COMMANDS: readonly string[] = ['move_party', 'open_door'];

/**
 * The orders that a browser asks for or renews, with the `game_number` and `revision` of the game that it shows. The server
 * ignores a request from before the battle began, such as one that a browser sent before it heard that the game went back
 * to a save.
 */
export const OrdersRequest = z.strictObject({
  ...OrdersActivity.shape,
  game_number: GameNumber,
  revision: z.number().int().min(0),
});
/** The orders that a browser asks for or renews. */
export type OrdersRequest = z.infer<typeof OrdersRequest>;

/** What a browser reports that its person is in the middle of. A walk begins with its first step instead. */
export const ReportedActivity = z.discriminatedUnion('kind', [TownPlaceActivity, OrdersRequest]);
/** What a browser reports that its person is in the middle of. */
export type ReportedActivity = z.infer<typeof ReportedActivity>;

/**
 * Say which place in town the person has open, or whose orders they give, and say it again every few seconds while that
 * stays true, because the server drops a notice that nobody renews. `null` ends the person's place, or with `walk_id` the
 * walk that has the ID, and never another one. The server
 * ignores a place while the party isn't in town, orders outside the battle on a grid that they were made for, and both at a
 * refereed table.
 *
 * Orders for one member of a friend who is away cover all of that friend's members. The server adds them to the orders
 * that the person has, and leaves out each member whom the person may not stand in for or whose orders someone else has.
 * `take_over_from` names the person whom the sender takes the orders over from. When someone else took them over before,
 * the orders stay with that person. A player who sends it with a member of their own has all their own members back, from
 * whoever has them. That also ends the time that they stepped away and the round's long wait for those members.
 */
export const ClientActivityMessage = z.strictObject({
  type: z.literal('activity'),
  activity: ReportedActivity.nullable(),
  /** The walk that is over, with an `activity` of `null`. */
  walk_id: z.uuid().optional(),
  take_over_from: UserId.optional(),
  /** The client's `PROTOCOL_VERSION`. A frame about orders needs the current one. */
  protocol: z.number().int().optional(),
});

/**
 * Stop the walk that a person is taking the party on. Any member of a game with no referee may. `walk_id` is the ID in the
 * notice of the walk. Nothing happens when that walk is over, so a late request never stops the person's next one.
 */
export const StopWalkMessage = z.strictObject({
  type: z.literal('stop_walk'),
  user_id: UserId,
  walk_id: z.uuid(),
  /** The client's `PROTOCOL_VERSION`. The server refuses any other. */
  protocol: z.number().int(),
});

/**
 * What the others in the game are in the middle of. It replaces the client's list. The recipient is in it only for the
 * orders that they give for others, because the server decides who has them.
 */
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
