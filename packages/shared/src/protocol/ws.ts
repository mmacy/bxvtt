import { CampaignMessage, CampaignState } from './campaigns';
import { z } from 'zod';
import {
  ActivitiesMessage,
  ClientActivityMessage,
  PersonActivity,
  StopWalkMessage,
  WalkStoppedMessage,
} from './activities';
import { Role, TableId, Timestamp, UserId } from './common';
import { LevelAnnotations, MapPing } from './annotations';
import { DeclarationsState } from './battle';
import { FeedEntry, FeedPage } from './feed';
import { GameState } from './game';
import { Notes } from './notes';
import { RejoinRequestSummary } from './rejoin';
import { OrderQuestion, OrderQuestionEnd } from './order-questions';
import { RestoreQuestion, RestoreQuestionEnd } from './saves';
import { TacticalState } from './tactical';
import { TableDetail } from './tables';
import { User } from './users';

/** The path of the WebSocket endpoint. */
export const WS_PATH = '/ws';

/**
 * Close codes the server uses. A client stops reconnecting after `auth_failed`, `removed`, and `game_missing`, and reconnects
 * after any other code: at once after `resync`, and with backoff otherwise.
 */
export const WS_CLOSE_CODES = {
  /** The server is shutting down. Reconnect with backoff. */
  server_shutdown: 1001,
  /** A message was larger than the limit. */
  message_too_large: 1009,
  /**
   * The first message wasn't a valid `auth` message, or the token or table is wrong. The server also closes a
   * connection with it when the sign-in that opened it ends: the user signed out there or from another browser, signed in
   * at too many others since, or claimed a rejoin request that a referee approved.
   */
  auth_failed: 4001,
  /** The user isn't a member of the table anymore: they left, a referee removed them, or the table was deleted. */
  removed: 4003,
  /** The client sent too many messages. Reconnect after a pause. */
  rate_limited: 4008,
  /** The user's role changed. Reconnect at once to get a snapshot for the new role. */
  resync: 4010,
  /**
   * bxapi no longer has the table's game, so no snapshot can be built until a referee ends the game or the host
   * restores bxapi's data. An `error` message with the code `game_missing` comes first. Don't reconnect on your
   * own: the table's HTTP routes still answer, so offer the member a way to leave, delete, or try again. A
   * `no_referee` game stays connected instead: its snapshot has no `game`, and `GameSummary.missing` is `true`, so the
   * people in it can agree on a save to restore. The same goes for a game that bxapi can't read, with
   * `GameSummary.unreadable`.
   */
  game_missing: 4012,
  /** The server can't build a snapshot now, usually because bxapi is down. Reconnect with backoff. */
  try_again_later: 1013,
} as const;

/** An input that a page reports, such as a key: an ID that the page makes for it, and keeps when it reports it again. */
const InputId = z.string().min(1).max(64);

/**
 * What a page knows of its person's input when it opens a connection. The server reads it before it decides anything about
 * the person, so an input that the last connection lost still counts. The fields are those of a {@link
 * ClientHeartbeatMessage}. Send the last input on every connection, with the ID it had before. `check` is the last
 * {@link IdleCheckMessage} that the page received, if any.
 */
export const PageReport = z.strictObject({
  idle_ms: z.number().int().min(0).nullable(),
  input: InputId.optional(),
  ends_absence: z.string().min(1).max(64).optional(),
  page: z.string().min(1).max(64).optional(),
  check: z.string().min(1).max(64).optional(),
});
/** What a page knows of its person's input. */
export type PageReport = z.infer<typeof PageReport>;

/**
 * The first message a client sends after the socket opens. The token goes in this message, never in the URL, so
 * no log or `Referer` header records it. `feed_after` is the `seq` of the last feed entry the client has, so
 * the snapshot catches up from there. A page that tells how long its person has done nothing sends that in `report` too.
 */
export const AuthMessage = z.strictObject({
  type: z.literal('auth'),
  token: z.string().min(1).max(200),
  table_id: TableId,
  feed_after: z.number().int().min(0).optional(),
  report: PageReport.optional(),
});
/** The first message a client sends. */
export type AuthMessage = z.infer<typeof AuthMessage>;

/**
 * A keepalive. The server answers with its own `heartbeat`. Send one every 20 seconds.
 *
 * `idle_ms` is the time in milliseconds since the person last moved the pointer, pressed a key, or touched the page in
 * this tab, or `null` when nobody has done so since the last report on this connection. A game with no referee uses it to
 * tell whether a person who is here has become idle. A tab that leaves it out counts as one in use.
 *
 * `input` is the ID of that input. The server counts each ID once, so an input that a page reports again after a reload or on
 * a new connection isn't news. An input without an ID always counts.
 *
 * `ends_absence` is the {@link AwayPerson} `absence` that an input ended. Nothing else in a heartbeat brings an idle person
 * back. Send it as soon as the person does something after the page heard of the absence, and in each heartbeat after that
 * until the presence no longer lists the absence. An input from before the page heard of it may be older than the absence,
 * so leave the name out.
 *
 * `page` is an ID that the open page makes for itself. It keeps the ID when it connects again, and passes it on to the page
 * that replaces it in a reload. When a page loses its connection, the server waits up to 30 seconds for the page's next
 * report before it counts the person as idle, because they may have used the page unheard. The ID tells the server that
 * the page is back.
 *
 * `check` is the ID of the {@link IdleCheckMessage} that the heartbeat answers.
 */
export const ClientHeartbeatMessage = PageReport.partial({ idle_ms: true })
  .extend({ type: z.literal('heartbeat') })
  .strict();

/** A map ping, which the server sends on to every member of the table. */
export const ClientPingMessage = MapPing.extend({
  type: z.literal('ping'),
}).strict();

/** Ask for a new snapshot, for example after the client finds its state inconsistent. */
export const ResyncMessage = z.strictObject({
  type: z.literal('resync'),
  feed_after: z.number().int().min(0).optional(),
});

/** Every message a client may send. */
export const ClientMessage = z.discriminatedUnion('type', [
  AuthMessage,
  ClientHeartbeatMessage,
  ClientPingMessage,
  ResyncMessage,
  ClientActivityMessage,
  StopWalkMessage,
]);
/** Every message a client may send. */
export type ClientMessage = z.infer<typeof ClientMessage>;

/** A member of a game with no referee who is away, so the members who are here may give their characters' orders. */
export const AwayPerson = z.object({
  user_id: UserId,
  /** When the person became away. */
  since: Timestamp,
  /**
   * Whether the person chose to step away. That ends with `PUT /api/tables/{table_id}/away`, or when they take the orders
   * of their own members back.
   */
  stepped_away: z.boolean(),
  /**
   * The name of this absence, when it began because the person did nothing. It ends when a heartbeat of theirs has the name
   * in `ends_absence`. An absence without a name ends with the return of the person's browser, or as `stepped_away` says.
   */
  absence: z.string().optional(),
});
/** A member of a game with no referee who is away. */
export type AwayPerson = z.infer<typeof AwayPerson>;

/** Body of `PUT /api/tables/{table_id}/away`: `true` to step away from the game, and `false` to come back. */
export const SetAwayRequest = z.strictObject({ away: z.boolean() });
/** Body of `PUT /api/tables/{table_id}/away`. */
export type SetAwayRequest = z.infer<typeof SetAwayRequest>;

/** Who is connected to the table now and, in a game with no referee, who is away. */
export const Presence = z.object({
  online: z.array(UserId),
  /**
   * The members who are away. Only a game with no referee has it. A person isn't away as soon as their connection ends,
   * so someone can be in neither list, and a connected person can be away.
   */
  away: z.array(AwayPerson).optional(),
  /**
   * The party members for whom the open battle round has waited so long that anyone here may give their orders, although
   * their player isn't away. A member stays in the list until the round ends or their player declares for them. Only a
   * game with no referee has it.
   */
  long_waits: z.array(z.string()).optional(),
});
/** Who is connected to the table now. */
export type Presence = z.infer<typeof Presence>;

/**
 * The full table state for the user's role, sent after `auth` and after `resync`. `feed` holds the entries after
 * `feed_after`, or the newest entries when the client had none. `annotations` holds the party's current level.
 * `notes.referee` is `null` for a player.
 */
export const SnapshotMessage = z.object({
  campaign: CampaignState.optional(),
  type: z.literal('snapshot'),
  user: User,
  role: Role,
  table: TableDetail,
  presence: Presence,
  game: GameState.nullable(),
  declarations: DeclarationsState.nullable(),
  /**
   * The tactical battle's state, or `null` outside a tactical battle. Optional in the type so that older fixtures
   * still compile. This server always sends it.
   */
  tactical: TacticalState.nullable().optional(),
  feed: FeedPage,
  annotations: LevelAnnotations.nullable(),
  notes: z.object({ party: Notes, referee: Notes.nullable() }),
  server_time: Timestamp,
  /**
   * For a referee and for every member of a `no_referee` game, the table's pending rejoin requests. Absent for a player at a
   * `refereed` table. Optional in the type so that
   * older fixtures still compile.
   */
  rejoin_requests: z.array(RejoinRequestSummary).optional(),
  /** What the others are in the middle of, and the orders that the user gives for others. Only a game with no referee has it. */
  activities: z.array(PersonActivity).optional(),
  /** The open question about restoring a save, or `null` for none. Only a `no_referee` game has it. */
  restore_question: RestoreQuestion.nullable().optional(),
  /** The open questions that the user asked a friend or has to answer, oldest first. Only a `no_referee` game has it. */
  order_questions: z.array(OrderQuestion).optional(),
});

/** Who is connected changed or, in a game with no referee, who is away or which members the round has waited for. */
export const PresenceMessage = z.object({ type: z.literal('presence'), presence: Presence });

/** The table's members, settings, roster, or game summary changed. */
export const TableMessage = z.object({ type: z.literal('table'), table: TableDetail });

/**
 * The game changed: a command was accepted, a seat moved, a game started or ended, or a save was restored.
 * `game` is `null` when the table went back to its lobby.
 */
export const GameMessage = z.object({ type: z.literal('game'), game: GameState.nullable() });

/** A new feed entry that the user may read. */
export const FeedMessage = z.object({ type: z.literal('feed'), entry: FeedEntry });

/** The battle declarations changed. `declarations` is `null` outside a battle. */
export const DeclarationsMessage = z.object({
  type: z.literal('declarations'),
  declarations: DeclarationsState.nullable(),
});

/**
 * The tactical battle's state changed: a command was accepted, a member stored or cleared a declaration, or a
 * preview that failed was asked for again. `tactical` is `null` outside a tactical battle. The server sends it
 * after the `game` message of the same revision, so a client that shows a game state older than `tactical.revision`
 * is a message behind.
 */
export const TacticalMessage = z.object({
  type: z.literal('tactical'),
  tactical: TacticalState.nullable(),
});

/** The annotations on one level changed. The message holds every annotation on the level that the user may see. */
export const AnnotationsMessage = z.object({ type: z.literal('annotations'), annotations: LevelAnnotations });

/** A member pinged the map. Show it for a few seconds. */
export const ServerPingMessage = MapPing.extend({
  type: z.literal('ping'),
  user_id: UserId,
  at: Timestamp,
});

/** A notes document changed. */
export const NotesMessage = z.object({ type: z.literal('notes'), notes: Notes });

/**
 * Something happened that the user should hear about beyond the state change itself:
 *
 * - `table_changed`: the user's command lost a race, and the state they acted on is out of date.
 * - `game_restored`: a referee, or a person in a `no_referee` game, restored a save, so the table plays a new session. In
 *   such a game, the browser that asked for the restore doesn't receive it.
 * - `game_started` and `game_ended`: the table left or returned to its lobby.
 */
export const NoticeMessage = z.object({
  type: z.literal('notice'),
  code: z.enum(['table_changed', 'game_restored', 'game_started', 'game_ended']),
  detail: z.string(),
});

/**
 * The table's pending rejoin requests changed: one arrived, someone decided one, or one ended. Referees receive it, and every
 * member of a `no_referee` game.
 * The message holds every pending request of the table, so it replaces the client's list.
 */
export const RejoinRequestsMessage = z.object({
  type: z.literal('rejoin_requests'),
  requests: z.array(RejoinRequestSummary),
});

/**
 * The question about restoring a save opened, changed, or ended. Every member of a `no_referee` game receives it. While
 * `question` is `null`, none is open, and `ended` says how the last one ended.
 */
export const RestoreQuestionMessage = z.object({
  type: z.literal('restore_question'),
  question: RestoreQuestion.nullable(),
  ended: RestoreQuestionEnd.nullable(),
});

/**
 * A question to a friend about an order opened or ended. Only the person who asked and the person who is asked receive it.
 * `questions` holds every open question of the recipient's, oldest first, so it replaces the client's list. `ended` says
 * how one ended, or is `null` when one opened.
 */
export const OrderQuestionsMessage = z.object({
  type: z.literal('order_questions'),
  questions: z.array(OrderQuestion),
  ended: OrderQuestionEnd.nullable(),
});

/** The answer to a client `heartbeat`. */
export const ServerHeartbeatMessage = z.object({ type: z.literal('heartbeat'), server_time: Timestamp });

/**
 * The server asks whether the person has done something on this page, because it would otherwise count them as idle. Answer
 * at once with a heartbeat that has the `id` in `check`. The people in the game who may give the person's orders wait for
 * the answer. Only a game with no referee has it, and only the person's own pages receive it.
 */
export const IdleCheckMessage = z.object({ type: z.literal('idle_check'), id: z.string() });

/**
 * The server couldn't use a client message. The connection stays open unless a close follows.
 *
 * With `rate_limited` after a message that the client may send again, `refused` has the type of that message and
 * `retry_after` has the seconds to wait. A person who pressed **Stop** hears of a refused `stop_walk`. Nothing that a
 * person did failed when the server drops an `activity`, so a client shows nothing for it.
 *
 * With `rate_limited` in answer to `auth`, `reason` is `unauthorized` when the server doesn't have the sign-in either, so
 * waiting doesn't help.
 */
export const ErrorMessage = z.object({
  type: z.literal('error'),
  code: z.string(),
  detail: z.string(),
  refused: z.enum(['activity', 'stop_walk', 'ping', 'resync']).optional(),
  retry_after: z.number().int().optional(),
  reason: z.enum(['unauthorized']).optional(),
});

/**
 * The user isn't a member of the table anymore. The server closes the socket with `removed` next.
 *
 * Two reasons are only for a `no_referee` game. With `moved`, a friend let another browser in to the user's place, and the
 * user can take it back with `POST /api/tables/{table_id}/moved-place/take-back`. The server also answers a connection that
 * such a user opens with it. With `taken_back`, the person whose place it was took it back, and `name` is their name.
 */
export const RemovedMessage = z.object({
  type: z.literal('removed'),
  reason: z.enum(['left', 'kicked', 'table_deleted', 'moved', 'taken_back']),
  /** The name of the person who has the place now, when it moved. */
  name: z.string().optional(),
});

/** Every message the server sends. */
export const ServerMessage = z.discriminatedUnion('type', [
  SnapshotMessage,
  PresenceMessage,
  TableMessage,
  GameMessage,
  FeedMessage,
  DeclarationsMessage,
  TacticalMessage,
  AnnotationsMessage,
  ServerPingMessage,
  NotesMessage,
  NoticeMessage,
  ServerHeartbeatMessage,
  IdleCheckMessage,
  ErrorMessage,
  RemovedMessage,
  RejoinRequestsMessage,
  ActivitiesMessage,
  WalkStoppedMessage,
  RestoreQuestionMessage,
  OrderQuestionsMessage,
]);
/** Every message the server sends. */
export type ServerMessage = z.infer<typeof ServerMessage>;
/** The server can also send campaign updates when the campaign routes are on. */
export const CampaignServerMessage = z.discriminatedUnion('type', [
  ...ServerMessage.options,
  CampaignMessage,
]);
export type CampaignServerMessage = z.infer<typeof CampaignServerMessage>;
/** A server message of one type. */
export type ServerMessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
