import { z } from 'zod';
import type { CommandOutcome, EventPage, PlayerView, RefereeView, Rejection } from '../bxapi';
import { WalkStep } from './activities';
import { CharacterId, GameNumber, MemberId, TableId, UserId, displayString } from './common';
import { Arrival } from './feed';
import type { Ruleset } from './rulesets';

export type { EventPage, PlayerView, RefereeView, Rejection };

const MODES_ON_THE_MOVE: ReadonlySet<string> = new Set(['town', 'exploring', 'traveling']);

/**
 * Whether the party moves about in a mode: in town, in a dungeon, or on the map of the wilderness, with no encounter and no
 * fight. An encounter ends in one of them.
 *
 * @param mode - The game's mode, or `null` or `undefined` when there is no game.
 */
export function partyMovesAbout(mode: string | null | undefined): boolean {
  return mode != null && MODES_ON_THE_MOVE.has(mode);
}

/** One game event exactly as bxapi serializes it. */
type BxapiEvent = CommandOutcome['events'][number];

/**
 * One game event as the bxvtt server sends it. Each event has `event_type`, `code`, and `visibility`.
 *
 * It is bxapi's event, except that a player's copy leaves out the numbers behind a monster's attack, saving throw, and
 * damage, so a player sees only the outcome. The server removes them from these events, and these fields are optional here:
 *
 * - `attack_rolled`: an attack by a monster has no `roll`, `modifier`, `total`, `required`, or `natural`, and an
 *   attack on a monster has no `defender_ac`, `required`, or `natural`.
 * - `saving_throw_rolled`: a monster's saving throw has no `roll`, `modifier`, or `required`.
 * - `level_drained`: a drained monster has no `new_level` or `hp_lost`, and no drain has `spawn_consequence`.
 * - `monster_defeated`: has no `xp`, because a monster's experience value gives away its Hit Dice, and no
 *   `template_id`, because it names what a disguised creature really was. The party's award, `xp_awarded`, keeps
 *   its amounts.
 * - `undead_turned`: each kind in `types` has no `template_id`, which names what a disguised creature really was, and
 *   no `column` or `threshold`, which the kind's Hit Dice set. `family_id` and `group_ids` say what the players saw.
 * - `damage_dealt`: a monster's damage has an empty `rolls`, so a player reads the amount and not the dice.
 * - `trap`: has no `trap_ref`, the authored ID of the trap. `area_handle` or `feature_id` stands in for it.
 * - `search_completed`: has no `found`, which lists authored IDs. `finds` stands in for it.
 *
 * A player's copy of `initiative_rolled` or `tactical_initiative_rolled` has every roll, the monsters' included. An older
 * stored copy lacks the monsters' `rolls`, `modifier`, and `total`. Under side initiative it has `winner`, the side that won
 * the roll, when the server still holds the referee's copy and `order` lists a member and a monster that rolled.
 *
 * A player's copy also leaves out what bxapi's own player copy hides about a companion whom the referee controls, in
 * bxapi's form: a `null` in the field, and a flag that says why. In `attack_rolled`, `attacker_sheet_hidden` has
 * `modifier`, `total`, and `required` set to `null`, and `defender_sheet_hidden` has `defender_ac` and `required`. In
 * `saving_throw_rolled`, `target_sheet_hidden` has `modifier` and `required`. In `provisions`, `source_hidden` has
 * `from_id`. In `combatant_moved`, `sheet_hidden` has `movement_left`, with a `cost` of 0. In `member_added`, a
 * `shown_class_id` stands in `class_id`, with a `level` of 0. The companion's entry in an individual initiative roll
 * has no `rolls`, `modifier`, or `total`, which bxapi's copy keeps (mmacy/osrlib-python#935).
 *
 * A referee's copy has every field.
 */
export type GameEvent = BxapiEvent extends infer Event
  ? Event extends { event_type: 'attack_rolled' | 'saving_throw_rolled' }
    ? Omit<Event, 'modifier'> & { modifier?: number | null }
    : Event extends { event_type: 'level_drained' }
      ? Omit<Event, 'new_level' | 'hp_lost'> & { new_level?: number; hp_lost?: number }
      : Event extends { event_type: 'monster_defeated' }
        ? Omit<Event, 'xp' | 'template_id'> & { xp?: number; template_id?: string }
        : Event extends { event_type: 'undead_turned'; types: ReadonlyArray<infer Kind> }
          ? Omit<Event, 'types'> & {
              types: Array<
                Omit<Kind, 'template_id' | 'column' | 'threshold'> & {
                  template_id?: string;
                  column?: string | null;
                  threshold?: number | null;
                }
              >;
            }
          : Event extends { event_type: 'trap' }
            ? Omit<Event, 'trap_ref'> & { trap_ref?: string }
            : Event extends { event_type: 'search_completed' }
              ? Omit<Event, 'found'> & { found?: string[] }
              : Event extends {
                    event_type: 'initiative_rolled' | 'tactical_initiative_rolled';
                    entries: ReadonlyArray<infer Entry>;
                  }
                ? Omit<Event, 'entries'> & {
                    winner?: 'party' | 'monsters';
                    entries: Array<
                      Omit<Entry, 'rolls' | 'modifier' | 'total'> & {
                        rolls?: number[];
                        modifier?: number;
                        total?: number;
                      }
                    >;
                  }
                : Event
  : never;

/**
 * How the server decides who may send a command:
 *
 * - `member`: the command names an acting party member (`member_field`). The user who gives that member's orders (see
 *   `orderedBy`), or a referee, may send it.
 * - `party`: the command moves or speaks for the whole party. A referee or the caller may send it, or any
 *   member with a seat when `party_control` is `anyone`. A `party` command with a `member_field` may name a member
 *   there instead (`end_tactical_turn` with a `character_id`), and then it is a `member` command for that member.
 *   In a `no_referee` game, anyone who may give a living member's orders may send it, and `sell_treasure` also needs the
 *   orders of each member who carries what it sells.
 * - `referee`: a referee command. Only a referee may send it.
 * - `battle`: `resolve_battle_round` and `declare_tactical_round`. Nobody sends them directly. Use the declarations
 *   routes, or the tactical routes for a tactical battle.
 */
export const CommandClass = z.enum(['member', 'party', 'referee', 'battle']);
/** How the server decides who may send a command. */
export type CommandClass = z.infer<typeof CommandClass>;

/** A command that is legal in the session's current mode and that the user's role may send. */
export const LegalCommand = z.object({
  command_type: z.string(),
  /** bxapi's command kind: `play` or `referee`. */
  kind: z.enum(['play', 'referee']),
  class: CommandClass,
  /**
   * The field that names the acting member, such as `character_id`, or `null` when the command names none. A
   * dotted path reaches into a field that is an object: `take_tactical_action` names its member in
   * `action.character_id`. It is set for every `member` command, and for a `party` command that may name a member
   * (`end_tactical_turn`'s `character_id`, which ends the party's turn when left out). In a `no_referee` game these
   * include `take_treasure`'s `recipient_id`, `evade`'s `caster_id`, and `use_feature`'s `character_id`. At a table with
   * a referee those three have `null`, because the caller names any member whom a player orders.
   */
  member_field: z.string().nullable(),
});
/** A command that is legal in the current mode. */
export type LegalCommand = z.infer<typeof LegalCommand>;

/**
 * The link between a player character in the session and the user who plays them. `user_id: null` is an empty seat, which
 * referees control. In a `no_referee` game any member gives the orders of a character whose seat is empty. A retainer or a companion has no seat. `orderSeat` names the seat that gives their orders.
 */
export const Seat = z.object({
  member_id: MemberId,
  name: z.string(),
  user_id: UserId.nullable(),
});
/** A seat. */
export type Seat = z.infer<typeof Seat>;

/** The fields of bxapi's referee view that the server leaves out of {@link RefereeState}. */
export const REFEREE_VIEW_OMITTED_FIELDS = [
  'adventure',
  'command_log',
  'event_log',
  'listener_state',
  'allocator',
] as const;

/**
 * The dynamic part of bxapi's referee view: everything except the adventure document and the logs. A referee
 * reads the adventure from `GET /api/tables/{table_id}/game/adventure`, and events from
 * `GET /api/tables/{table_id}/game/events`.
 *
 * The server adds `hooks_in_journal`: the positions in the adventure's `hooks`, counting from 0, of each hook that
 * an accepted `add_journal_entry` command came from, in ascending order. The server reads it from bxapi's
 * `command_log`, where a command from a hook has the `source` `hook:{n}` (see {@link hookSource}). A save holds
 * the command log, so a restored save lists only the hooks added before the save.
 */
export type RefereeState = Omit<RefereeView, (typeof REFEREE_VIEW_OMITTED_FIELDS)[number]> & {
  hooks_in_journal: number[];
};

/**
 * The `source` of an `add_journal_entry` command that adds one of the adventure's hooks to the journal.
 *
 * @param index - The hook's position in the adventure's `hooks`, counting from 0.
 */
export function hookSource(index: number): string {
  return `hook:${index}`;
}

const HOOK_SOURCE = /^hook:(0|[1-9][0-9]*)$/;

/**
 * Lists the hooks that accepted commands added to the journal.
 *
 * @param commands - bxapi's `command_log`, the session's accepted commands in order.
 * @returns The position of each hook, counting from 0, once each, in ascending order.
 */
export function hooksInJournal(commands: readonly RefereeView['command_log'][number][]): number[] {
  const found = new Set<number>();
  for (const command of commands) {
    if (command.command_type !== 'add_journal_entry' || typeof command.source !== 'string') continue;
    const match = HOOK_SOURCE.exec(command.source);
    if (match?.[1] !== undefined) found.add(Number(match[1]));
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * An obstacle the party has discovered. A door can have both marks. A missing mark leaves the obstacle unknown.
 */
export const DoorMark = z.object({
  dungeon_id: z.string(),
  level_number: z.number().int(),
  /** The door's key in the `edges` of that level in the player view's `explored`, such as `4,7:north`. */
  edge: z.string(),
  mark: z.enum(['stuck', 'locked']),
});
/** A door that didn't open when the party tried it. */
export type DoorMark = z.infer<typeof DoorMark>;

/** The doors the party knows from the player view and any earlier refusals that bxvtt saved. */
export function discoveredDoors(
  explored: PlayerView['explored'],
  saved: readonly DoorMark[] = [],
): DoorMark[] {
  const marks = [...saved];
  for (const { dungeon_id, level_number, edges } of explored) {
    for (const [edge, door] of Object.entries(edges)) {
      if (door.kind !== 'door' || door.door_open || !(door.door_locked || door.door_stuck)) continue;
      const add = (mark: DoorMark['mark']) => {
        if (
          saved.some(
            (m) =>
              m.dungeon_id === dungeon_id &&
              m.level_number === level_number &&
              m.edge === edge &&
              m.mark === mark,
          )
        )
          return;
        marks.push({ dungeon_id, level_number, edge, mark });
      };
      if (door.door_stuck) add('stuck');
      if (door.door_locked) add('locked');
    }
  }
  return marks;
}

/**
 * The state of a table's game for one user. The `game` WebSocket message carries the same object, so a client
 * replaces its copy with each one. Every copy has the player `view`, which states what the party perceives,
 * including item names (`item_names` and `item_names_plural`), the emptied caches (`MapFeatureView.emptied`), and
 * the room traps the party knows (`EnteredAreaView.trap_state`). A player's copy has `referee: null`. A
 * referee's copy has the dynamic referee state in `referee`, built at the same `revision`, which includes
 * `feature_handles`: the player handle of every feature, keyed by its raw reference.
 */
export const GameState = z.object({
  table_id: TableId,
  session_id: z.string(),
  adventure_id: z.string().nullable(),
  adventure_name: z.string(),
  mode: z.string(),
  ended: z.boolean(),
  revision: z.number().int(),
  /**
   * Which of the table's games this is (see {@link GameNumber}). `BxvttClient` sends it back with every order. Optional in
   * the type so that older fixtures still compile. This server always sends it.
   */
  game_number: GameNumber.optional(),
  /** bxapi's player view at `revision`. */
  view: z.custom<PlayerView>(),
  /**
   * The commands that are legal now and that this user's role may send. In town they leave out what the town has nobody
   * for, such as `purchase_healing` in a town with no temple.
   */
  commands: z.array(LegalCommand),
  seats: z.array(Seat),
  /**
   * Who plays each player character who waits in town, in the order of the view's `away`. `user_id` is `null` when nobody
   * does, as after that person left the game. The character gets the seat back when they rejoin the party. Until then nobody
   * acts for the party through them, so `seats` leaves them out. A retainer or a companion who waits isn't in the list.
   * Optional in the type so that older fixtures still compile. This server always sends it.
   */
  waiting: z.array(Seat).optional(),
  caller_user_id: UserId.nullable(),
  referee: z.custom<RefereeState>().nullable(),
  /**
   * The hour of the day at which the game clock read zero, the view's `start_hour`, or `null` when the view has none.
   * Pass it to `formatGameClock` so the clock reads the time of day. The same value goes on each
   * feed entry and save of the game, so every clock reads the same moment the same way. Optional in the type so that
   * older fixtures still compile. This server always sends it.
   */
  start_hour: z.number().int().min(0).max(23).nullable().optional(),
  /**
   * In a referee's copy only: whether the game started on a rolled dungeon that no referee had read. A referee's
   * browser starts its referee lens off once for such a game. A player's copy never has the field.
   */
  started_unread: z.boolean().optional(),
  /**
   * The ruleset the game plays by: the one the server sent bxapi when the game started, or for a restored game, the
   * one its save kept, as bxapi's session info states it. It can differ from the table's `settings.ruleset`, which a
   * referee changes for the next game. Every member receives it, because a game's rules aren't referee data.
   * `null` when the server doesn't know it. Optional in the type so that older fixtures still compile. This server
   * always sends it.
   */
  ruleset: z.custom<Ruleset>().nullable().optional(),
  /**
   * The arrival whose texts the players are being shown, or `null` when there is none. Every copy has the same
   * value, because it comes from the player view.
   *
   * The server sets it when it writes the feed entry for a command that first put a dungeon or a level on the
   * party's map, to that entry's `arrival` (see {@link Arrival}; `area_id` is the room the party landed in, or
   * `null` outside every room). It stays while the party stays in that place: on any square outside every room of
   * that level when `area_id` is `null`, or in that room when it isn't. It clears when the party walks into a room,
   * leaves the room it landed in, goes to another level, or leaves the dungeon. A command that doesn't move the
   * party leaves it as it is. A first visit to a room alone never sets it.
   *
   * The server reads it back from the newest feed entry of the current session that moved the party, so it reads
   * the same after a reload, a reconnect, a late join, and a server restart. A session that a save restored, before
   * its first move, reads the entries of the session the save was made in, up to the save, so a save made during an
   * arrival restores with it. A save the server can't place among its game's entries restores with `null`, and a
   * new game starts with `null`. Optional in the type so that older fixtures still compile. This server always
   * sends it.
   */
  arrival: Arrival.nullable().optional(),
  /**
   * The most members a party can have, from bxapi's `GET /v1/meta`. The party is full when the view's
   * `marching_order`, which lists the dead and every companion too, has this many IDs or more, and then nobody can
   * join it. `null` when the server doesn't know it. Optional in the type so that older fixtures still compile. This
   * server always sends it.
   */
  max_party_size: z.number().int().positive().nullable().optional(),
  /**
   * The members who stand when no player character does, in marching order: the retainers and the companions who are
   * neither dead nor turned to stone. They take orders, and the game goes on. The view's `promote_rejections` says who
   * can take over, and states nothing in a fight. `null` while a player character stands and when nobody does. Only in
   * a `no_referee` game.
   */
  last_standing: z.array(MemberId).nullable().optional(),
  /**
   * The doors that wouldn't open for the party. A mark stays until the door opens, and a `locked` mark until somebody
   * unlocks the door. A restored save has the marks it was made with. Only in a `no_referee` game.
   */
  door_marks: z.array(DoorMark).optional(),
});
/** The state of a table's game for one user. */
export type GameState = z.infer<typeof GameState>;

/**
 * Body of `POST /api/tables/{table_id}/game`: start a game from the roster. Referee only. `adventure_id` is an
 * `id` from the table's adventure list. The game plays by the table's stored ruleset (`settings.ruleset`). `seed`
 * makes the session's dice repeatable.
 */
export const StartGameRequest = z.strictObject({
  adventure_id: z.string().min(1).max(200),
  name: displayString(200).optional(),
  seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  /** `TableDetail.game_number` of the lobby that the person started from. */
  game_number: GameNumber,
});
/** Body of `POST /api/tables/{table_id}/game`. */
export type StartGameRequest = z.infer<typeof StartGameRequest>;

/** A bxapi command: `command_type` and the command's own fields, which bxapi checks against its schema. */
export const Command = z.looseObject({
  command_type: z.string().min(1).max(100),
});
/** A bxapi command. */
export type Command = z.infer<typeof Command>;

/** Commands that bxapi can price before the party pays. */
export const PaymentCommandType = z.enum([
  'purchase_equipment',
  'purchase_healing',
  'seek_retainers',
  'use_feature',
]);

/** Body of `POST /api/tables/{table_id}/game/payment/preview`. */
export const PaymentPreviewRequest = z.strictObject({
  command: Command.extend({ command_type: PaymentCommandType }),
  expected_revision: z.number().int().min(0).optional(),
  game_number: GameNumber,
});

export type PaymentPreviewRequest = z.infer<typeof PaymentPreviewRequest>;

/** Whether a command shares out the experience of the expedition and closes it. */
function endsExpedition(command: Command): boolean {
  return (
    command.command_type === 'end_expedition' ||
    (command.command_type === 'place_party' && command.ends_expedition === true)
  );
}

/**
 * Body of `POST /api/tables/{table_id}/game/commands`. Pass the `revision` of the state the user acted on as
 * `expected_revision`. When the game has moved on, the server sends nothing to bxapi and answers 409
 * `revision_conflict`.
 *
 * A player's `take_treasure`, `inspect_treasure`, or `remove_treasure_trap` names a `feature:` handle from the
 * player view (`features_here`), or `pile` for dropped goods. A player's `use_feature` names the `feature:` handle of
 * a feature in `explored[].features[]` or `town_features[]` that has `uses`, and the `use:` handle of one of them in
 * `use_id`. The server refuses any other `feature_id` from a player with `exploration.feature.unknown`, and any other
 * `use_id` with `exploration.feature.use_unknown`, and doesn't send it to bxapi, because the player view doesn't show
 * raw IDs. A referee's tools send the same handles, from the referee state's `feature_handles`.
 *
 * A `move_party` or `open_door` that is a step of a walk to a place on the map has `walk`. In a game with no referee,
 * the others then see where the person is walking the party, and any of them can stop the walk. The server answers 409
 * `walk_stopped` to every step of a walk that is over. A refereed table ignores `walk`.
 *
 * A command that ends the expedition has to name `expected_revision` too: `end_expedition`, and a `place_party` with
 * `ends_expedition`. The award depends on who is with the party and on what it spent, so the server
 * never ends an expedition for someone who saw another one.
 */
export const CommandRequest = z
  .strictObject({
    command: Command,
    expected_revision: z.number().int().min(0).optional(),
    /** The game that the order is for (see {@link GameNumber}). */
    game_number: GameNumber,
    walk: WalkStep.optional(),
  })
  .superRefine((request, issues) => {
    if (endsExpedition(request.command) && request.expected_revision === undefined)
      issues.addIssue({
        code: 'custom',
        path: ['expected_revision'],
        message: 'Required for a command that ends the expedition',
      });
  });
/** Body of `POST /api/tables/{table_id}/game/commands`. */
export type CommandRequest = z.infer<typeof CommandRequest>;

/**
 * Response of `POST /api/tables/{table_id}/game/commands`. A refused command has `accepted: false` and bxapi's
 * `rejections`, and only the sender receives it. `events` and `messages` are projected for the sender's role.
 * `game` is the sender's game state after the command.
 */
export const CommandResult = z.object({
  /** The question ID while the party waits for a friend to pay. The command has no result or rejections yet. */
  pending_payment: z.string().optional(),
  accepted: z.boolean(),
  rejections: z.array(z.custom<Rejection>()),
  events: z.array(z.custom<GameEvent>()),
  messages: z.array(z.string()),
  mode: z.string(),
  ended: z.boolean(),
  revision: z.number().int(),
  game: GameState,
});
/** Response of `POST /api/tables/{table_id}/game/commands`. */
export type CommandResult = z.infer<typeof CommandResult>;

/**
 * Body of `POST /api/tables/{table_id}/game/members`: add a character to the game in progress at a table
 * with a referee. A `no_referee` game has the commands `roll_recruit` and `enrol_recruit` instead. `character_id` names
 * a character on the table's roster or one of the caller's own stored characters, which the server puts on the
 * roster first. A referee may add any roster entry, in any mode bxapi allows. A player may add only their own
 * character, and only in `town`. Pass the `revision` of the state the caller acted on as `expected_revision`, as for
 * a command.
 */
export const AddMemberRequest = z.strictObject({
  character_id: CharacterId,
  expected_revision: z.number().int().min(0).optional(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber,
});
/** Body of `POST /api/tables/{table_id}/game/members`. */
export type AddMemberRequest = z.infer<typeof AddMemberRequest>;

/**
 * Body of `POST /api/tables/{table_id}/game/members/{member_id}/remove`: take a member out of the party for good.
 * `give_to` names another member, who takes everything the leaving member carries. Leave it out or pass `null` and
 * the belongings leave the game with the member. A referee may remove any member. A player may remove only a player
 * character in their own seat, and only in `town`, or in `exploring` when the member is dead. A player may also remove a dead
 * retainer or companion whose orders they gave. A `no_referee` game has the command `leave_behind` instead.
 */
export const RemoveMemberRequest = z.strictObject({
  give_to: MemberId.nullable().optional(),
  expected_revision: z.number().int().min(0).optional(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber,
});
/** Body of `POST /api/tables/{table_id}/game/members/{member_id}/remove`. */
export type RemoveMemberRequest = z.infer<typeof RemoveMemberRequest>;

/** Query of `GET /api/tables/{table_id}/game/events`. A player may only read `player` events. */
export const EventsQuery = z.strictObject({
  after: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  visibility: z.enum(['player', 'referee']).optional(),
});
/** Query of `GET /api/tables/{table_id}/game/events`. */
export type EventsQuery = z.infer<typeof EventsQuery>;

/**
 * Body of `PUT /api/tables/{table_id}/game/seats/{member_id}`: give a seat to a member, or empty it with `null`. At a
 * `refereed` table only a referee may. In a `no_referee` game the user in the seat gives it to another member, and any
 * member takes an empty one for themselves. Nobody empties a seat there.
 */
export const UpdateSeatRequest = z.strictObject({
  user_id: UserId.nullable(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber,
});
/** Body of `PUT /api/tables/{table_id}/game/seats/{member_id}`. */
export type UpdateSeatRequest = z.infer<typeof UpdateSeatRequest>;

/** Response of `PUT /api/tables/{table_id}/game/seats/{member_id}`: every seat after the change. */
export const SeatList = z.object({ items: z.array(Seat) });
/** Response of `PUT /api/tables/{table_id}/game/seats/{member_id}`. */
export type SeatList = z.infer<typeof SeatList>;
