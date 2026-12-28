import { z } from 'zod';
import type {
  Rejection,
  TacticalAction,
  TacticalDeclaration,
  TacticalDeclarationPreview,
  TacticalTurnPreview,
} from '../bxapi';
import { GameNumber, MemberId, OrderQuery, UserId } from './common';
import { DeclarationRefusal } from './battle';
import { GameState } from './game';

export type { TacticalAction, TacticalDeclaration, TacticalDeclarationPreview, TacticalTurnPreview };

/** An optional ID field of a declaration, which bxapi allows to be `null`. */
const OptionalId = z.string().max(100).nullable().optional();

/**
 * The fields of bxapi's `TacticalDeclaration`, each with its shape. The `satisfies` check ties the keys to the
 * generated type, as it does for an abstract battle's declaration: a field that bxapi adds, or one that it drops,
 * fails the type check here. Every field may be left out, because `character_id` comes from the route and bxapi
 * fills in its defaults. A member who declares nothing stores nothing.
 */
const TACTICAL_DECLARATION_FIELDS = {
  character_id: z.string().max(64).optional(),
  move: z.enum(['fighting_withdrawal', 'retreat']).nullable().optional(),
  weapon_id: OptionalId,
  spell_id: OptionalId,
  reversed: z.boolean().optional(),
  item_id: OptionalId,
  gaze_defense: z.enum(['avert_eyes', 'mirror']).nullable().optional(),
} satisfies {
  [Key in keyof Required<TacticalDeclaration>]: z.ZodType<TacticalDeclaration[Key] | undefined>;
};

/**
 * What a member declares before a tactical round opens, as a client sends it: bxapi's `TacticalDeclaration`, where
 * `character_id` may be left out because the route names the member. The server keeps only the fields bxapi
 * defines and drops any other, because every member of the table reads the stored declarations. bxapi checks the
 * values when it previews or opens the round.
 *
 * `{}` is a valid declaration. It means the member's owner decided to declare nothing this round, which differs
 * from storing no declaration, where the owner hasn't decided.
 */
export const TacticalDeclarationBody = z.object(TACTICAL_DECLARATION_FIELDS);
/** What a member declares before a tactical round opens, as a client sends it. */
export type TacticalDeclarationBody = z.infer<typeof TacticalDeclarationBody>;

/**
 * Body of `PUT /api/tables/{table_id}/game/tactical/declarations/{member_id}`. The user in the member's seat or a
 * referee may send it. Pass the `revision` of the state that the player acted on as `expected_revision`, so a declaration
 * that arrives late, such as after the round has opened, gets `revision_conflict` and changes nothing.
 */
export const SaveTacticalDeclarationRequest = z.strictObject({
  declaration: TacticalDeclarationBody,
  expected_revision: z.number().int().optional(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber.optional(),
});
/** Body of `PUT /api/tables/{table_id}/game/tactical/declarations/{member_id}`. */
export type SaveTacticalDeclarationRequest = z.infer<typeof SaveTacticalDeclarationRequest>;

/**
 * Query of `DELETE /api/tables/{table_id}/game/tactical/declarations/{member_id}`. `expected_revision` is the same as in
 * {@link SaveTacticalDeclarationRequest}.
 */
export const ClearTacticalDeclarationQuery = OrderQuery.extend({
  expected_revision: z.coerce.number().int().optional(),
});
/** Query of `DELETE /api/tables/{table_id}/game/tactical/declarations/{member_id}`. */
export type ClearTacticalDeclarationQuery = z.infer<typeof ClearTacticalDeclarationQuery>;

/** A guard against a gaze, as a declaration names it. */
export type GazeGuard = NonNullable<TacticalDeclarationBody['gaze_defense']>;

/**
 * Body of `PUT /api/tables/{table_id}/game/tactical/guards/{member_id}`, in a game with no referee: the guard against a
 * gaze that a member keeps from round to round, or `null` for none. Whoever gives the member's orders may send it, during
 * a round and between rounds. Pass the `revision` and the `round` of the {@link TacticalState} that the player's screen
 * shows. The server refuses a choice made in another battle or another round with `revision_conflict`, and a change of the
 * revision within the round is no conflict.
 */
export const ChooseGuardRequest = z.strictObject({
  guard: TACTICAL_DECLARATION_FIELDS.gaze_defense.unwrap(),
  /** The revision of the state that the choice was made from. */
  revision: z.number().int(),
  /** The round of the state that the choice was made from. */
  round: z.number().int(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber.optional(),
});
/** Body of `PUT /api/tables/{table_id}/game/tactical/guards/{member_id}`. */
export type ChooseGuardRequest = z.infer<typeof ChooseGuardRequest>;

/**
 * Body of `POST /api/tables/{table_id}/game/tactical/round`: opens the next round with the stored declarations. The
 * caller, a referee, or any seated player when `party_control` is `anyone` may send it. Pass the `revision` of the
 * state the user acted on as `expected_revision`. When the game has moved on, the server sends nothing to bxapi and
 * answers 409 `revision_conflict`, so a second click can't open the next round with nothing stored.
 */
export const OpenTacticalRoundRequest = z.strictObject({
  expected_revision: z.number().int().min(0).optional(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber.optional(),
  /**
   * Whether the browser opens the round with nobody asking, as it does in a game with no referee when nobody has anything
   * to declare. Such a request doesn't show that its sender is here. When the game has moved on, the server answers 409
   * and sends no `table_changed` notice.
   */
  by_itself: z.boolean().optional(),
});
/** Body of `POST /api/tables/{table_id}/game/tactical/round`. */
export type OpenTacticalRoundRequest = z.infer<typeof OpenTacticalRoundRequest>;

/** A square `[x, y]` on the battlefield: `x` grows to the east and `y` to the south. */
const Square = z.tuple([
  z.number().int().min(-100_000).max(100_000),
  z.number().int().min(-100_000).max(100_000),
]);

/**
 * bxapi's `TacticalAction`: what a member does on their turn, which `take_tactical_action` takes inside its `action`
 * field. `POST /api/tables/{table_id}/game/tactical/area-preview` takes the same object, so the preview judges the
 * action the member is about to send. The `satisfies` check ties the keys to the generated type.
 */
export const TacticalActionBody = z.strictObject({
  character_id: MemberId,
  action: z.enum([
    'attack',
    'hide',
    'hold',
    'open_door',
    'close_door',
    'cast',
    'turn_undead',
    'use_item',
    'give_item',
    'wake',
    'ready_item',
  ]),
  targets: z.array(z.string().min(1).max(100)).max(100).optional(),
  weapon_id: OptionalId,
  ammunition_id: OptionalId,
  back_stab: z.boolean().optional(),
  door_side: z.enum(['north', 'east', 'south', 'west']).nullable().optional(),
  spell_id: OptionalId,
  spell_mode: OptionalId,
  reversed: z.boolean().optional(),
  item_id: OptionalId,
  aim: Square.nullable().optional(),
  toward: Square.nullable().optional(),
} satisfies { [Key in keyof Required<TacticalAction>]: z.ZodType<TacticalAction[Key] | undefined> });
/** What a member does on their turn, as a client sends it to the area preview. */
export type TacticalActionBody = z.infer<typeof TacticalActionBody>;

/**
 * The tactical battle at the table: what bxapi's previews say each member may do, and between rounds what each
 * member has declared. Every member of the table, player or referee, receives the same state, because bxapi's
 * previews answer with what the party may see and the party plans together. The `tactical` WebSocket message
 * carries the same object, and the server sends it after the `game` message of the same revision.
 *
 * One part differs by role: the choices and the declaration of a companion whom the referee controls (one in
 * `view.companions`) would say what is on a sheet the players don't see. A player's `options` leave the companion out,
 * the companion's entry in `turns` has only the `rejection` `party.control.referee_controls`, `declarations`,
 * `declared_by`, and `previous` have no entry for the companion, and a refusal of the companion's declaration has that
 * same code. `declared` lists the companion's ID once a declaration is stored, and says nothing of what it is. A
 * referee's copy has all of it.
 * Once the round opens, bxapi's player view shows everyone's declaration in `encounter.tactical.declarations`, the
 * companion's included.
 *
 * A client offers no command from a state whose `session_id` and `revision` aren't those of the game state it
 * shows. The state of a table that stores declarations changes without the game's revision changing, so a client
 * replaces the whole object each time one arrives.
 */
export const TacticalState = z.object({
  /** Whether the table is in a tactical battle, so the other fields apply. */
  active: z.boolean(),
  /** The session of the game that the state is for. A restored save has another one, and its revisions can repeat. */
  session_id: z.string(),
  /** The game revision the server built this state at. */
  revision: z.number().int(),
  /**
   * How many rounds the battle has opened (`encounter.tactical.round`), or `null` outside a tactical battle. While
   * the round is open, it's that round's number, and between rounds the stored declarations are for round
   * `round + 1`.
   */
  round: z.number().int().nullable(),
  /** Whether a round is open (`encounter.tactical.round_open`). A round that is open takes no declarations. */
  round_open: z.boolean(),
  /**
   * Between rounds, bxapi's `TacticalDeclarationPreview`: what each member may declare for the next round. `null`
   * while a round is open, outside a battle, and when the preview failed (`unavailable`).
   */
  options: z.custom<TacticalDeclarationPreview>().nullable(),
  /**
   * Between rounds, the IDs of the members who have a stored declaration, an empty one included, in the order of the
   * members on the field. Empty while a round is open.
   */
  declared: z.array(z.string()),
  /**
   * Between rounds, the stored declarations by member ID, each with `character_id` filled in. Empty while a round is
   * open. A member with no entry hasn't decided. An entry with no field but `character_id` is an empty declaration,
   * which means the owner decided to declare nothing, and it counts as stored. The server leaves an empty
   * declaration out of the `declare_tactical_round` it sends.
   *
   * When a declare step begins (the battle starts, or a round ends and the battle goes on), the server stores a
   * declaration with only `weapon_id` for a member with nothing stored, in two cases. The member declared that slow
   * weapon in the round just played and the new `options` still list it in the member's `slow_weapons`, or `options`
   * list exactly one weapon for the member and it is in `slow_weapons`. The owner can change or clear it like any
   * stored declaration.
   *
   * In a game with no referee, that declaration also has `gaze_defense`, the guard that the member keeps in the battle,
   * while `options` still list it. A member with a guard and no slow weapon gets a declaration with only the guard.
   */
  declarations: z.record(z.string(), z.custom<TacticalDeclaration>()),
  /** Who stored each declaration, by member ID. */
  declared_by: z.record(z.string(), UserId),
  /**
   * Whom each declaration was made for, by member ID, when someone other than the member's player made it in a game with
   * no referee. Missing when nobody stood in for anyone.
   */
  declared_for: z.record(z.string(), UserId).optional(),
  /**
   * While a round is open in a game with no referee, the guard against a gaze that each member takes up in the next round,
   * by member ID, for the members whose guard someone chose since this round opened. `null` is no guard. The guards of
   * this round are in the player view, in `encounter.tactical.declarations`. Missing when nobody chose one.
   */
  guards: z.record(z.string(), z.custom<GazeGuard | null>()).optional(),
  /**
   * Between rounds, why bxapi would refuse the stored declarations, from its command preview of
   * `declare_tactical_round` built from them. Empty when it would accept them, when none is stored, and when the
   * preview failed. A refused declaration stays stored, because the player can change it. After a refused opening,
   * these are the opening's rejections. A rejection that names no declaring member has `member_id: null`.
   */
  refusals: z.array(DeclarationRefusal),
  /**
   * The declarations the server sent when it opened the last round, by member ID. Empty before the first round
   * opens, when the last round opened with none, and after the battle ends. A member who declared nothing has no
   * entry. The same fields as `declarations`.
   */
  previous: z.record(z.string(), z.custom<TacticalDeclaration>()),
  /**
   * While a round is open, bxapi's `TacticalTurnPreview` of each member in `encounter.tactical.acting`, by member
   * ID: the moves, exits, attacks, doors, and magic the session accepts from them now, or the rejection that every
   * command for them would get. Empty between rounds. Every option in it is a command that the session accepts at
   * `revision`.
   */
  turns: z.record(z.string(), z.custom<TacticalTurnPreview>()),
  /**
   * Whether something that this state needs from bxapi failed. Between rounds, `options` is then `null`. During a
   * round, `turns` has no entry for a member in `acting`. The server asks bxapi again
   * after 5 seconds and sends the new state.
   */
  unavailable: z.boolean(),
});
/** The tactical battle at the table. */
export type TacticalState = z.infer<typeof TacticalState>;

/**
 * Response of `POST /api/tables/{table_id}/game/tactical/round`. When bxapi refuses the round, `accepted` is
 * `false`, the declarations stay, and `tactical.refusals` has the rejections.
 */
export const OpenTacticalRoundResult = z.object({
  accepted: z.boolean(),
  tactical: TacticalState,
  game: GameState,
});
/** Response of `POST /api/tables/{table_id}/game/tactical/round`. */
export type OpenTacticalRoundResult = z.infer<typeof OpenTacticalRoundResult>;

/**
 * Response of `POST /api/tables/{table_id}/game/tactical/area-preview`: bxapi's `TacticalAreaPreview` for the
 * action, with the revision it was judged at. `rejections` is what `take_tactical_action` would refuse the action
 * with now, and is empty when the session would accept it. `squares` are the squares of the area the party has seen,
 * ordered by `y`, then `x`, and `affected` are the creatures the party sees that the action would take, in the
 * order it takes them. For a spell that takes only as many creatures as its dice allow, such as *sleep*, `affected` is
 * every creature that the spell can reach, and nothing here says how many it takes. When bxapi's preview failed, `unavailable` is `true` and the three lists are empty.
 */
export const TacticalAreaResult = z.object({
  revision: z.number().int(),
  rejections: z.array(z.custom<Rejection>()),
  squares: z.array(Square),
  affected: z.array(z.string()),
  unavailable: z.boolean(),
});
/** Response of `POST /api/tables/{table_id}/game/tactical/area-preview`. */
export type TacticalAreaResult = z.infer<typeof TacticalAreaResult>;
