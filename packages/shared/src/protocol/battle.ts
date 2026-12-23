import { z } from 'zod';
import type { BattleDeclaration, CompanionView, EncounterView, MemberView } from '../bxapi';
import { GameNumber, MemberId, UserId } from './common';
import { GameState } from './game';

export type { BattleDeclaration };

/** An optional ID field of a declaration, which bxapi allows to be `null`. */
const OptionalId = z.string().max(100).nullable().optional();

/**
 * The fields of bxapi's `BattleDeclaration`, each with its shape. The `satisfies` check ties the keys to the
 * generated type: a field that bxapi adds, or one that it drops, fails the type check here instead of being
 * dropped or passed on without anyone noticing. Every field may be left out, because `character_id` comes from
 * the route and bxapi fills in its defaults.
 */
const DECLARATION_FIELDS = {
  character_id: z.string().max(64).optional(),
  action: z.enum([
    'attack',
    'cast',
    'turn_undead',
    'move',
    'use_item',
    'give_item',
    'hide',
    'hold',
    'wake',
    'ready_item',
  ]),
  target_group_id: OptionalId,
  weapon_id: OptionalId,
  spell_id: OptionalId,
  spell_mode: OptionalId,
  reversed: z.boolean().optional(),
  targets: z.array(z.string().max(100)).max(100).optional(),
  move: z.enum(['close', 'fighting_withdrawal', 'retreat']).nullable().optional(),
  replacement_id: OptionalId,
  item_id: OptionalId,
  gaze_defense: z.enum(['avert_eyes', 'mirror']).nullable().optional(),
  back_stab: z.boolean().optional(),
  ammunition_id: OptionalId,
} satisfies { [Key in keyof Required<BattleDeclaration>]: z.ZodType<BattleDeclaration[Key] | undefined> };

/**
 * A declaration for one member, as a client sends it: bxapi's `BattleDeclaration`, where `character_id` may be
 * left out because the route names the member. The server keeps only the fields bxapi defines and drops any
 * other, because every member of the table reads the stored declarations. bxapi checks the values when it
 * previews or resolves the round.
 */
export const DeclarationBody = z.object(DECLARATION_FIELDS);
/** A declaration for one member, as a client sends it. */
export type DeclarationBody = z.infer<typeof DeclarationBody>;

/** Body of `PUT /api/tables/{table_id}/game/declarations/{member_id}`. The seat's user or a referee may send it. */
export const SaveDeclarationRequest = z.strictObject({
  declaration: DeclarationBody,
  /**
   * The `round` of the declarations that the sender chose from. When another round is open by the time the request
   * arrives, the server answers 409 `revision_conflict` and stores nothing, so an action chosen for one round is never
   * declared for the next. Without it, the declaration is for the round that is open.
   */
  round: z.number().int().optional(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber.optional(),
});
/** Body of `PUT /api/tables/{table_id}/game/declarations/{member_id}`. */
export type SaveDeclarationRequest = z.infer<typeof SaveDeclarationRequest>;

/**
 * One reason the session would refuse a stored declaration, or did refuse it, with the member whose declaration
 * it is. Since osrlib 2.7, every rejection of a declaration names its member in `params.character`.
 */
export const DeclarationRefusal = z.object({
  /** The member whose declaration the session refuses, or `null` for a rejection of the round as a whole. */
  member_id: MemberId.nullable(),
  code: z.string(),
  params: z.record(z.string(), z.unknown()),
});
/** One reason the session would refuse a stored declaration. */
export type DeclarationRefusal = z.infer<typeof DeclarationRefusal>;

/**
 * Where everyone would stand once the round's declared moves are made, and who could still hide or back-stab, from
 * bxapi's battle round preview.
 *
 * The web client offers Hide and Back-stab from `can_hide` and `can_back_stab` here when a projection exists, and
 * from `view.encounter.can_hide` and `view.encounter.can_back_stab` otherwise, such as before anyone declares or
 * when the preview failed.
 */
export const RoundProjection = z.object({
  /**
   * Each living member's place on the range track after the declared moves, in feet forward of the party line,
   * as in `view.encounter.advance_feet`.
   */
  advance_feet: z.record(z.string(), z.number()),
  /**
   * For each group that hasn't fled, keyed by group ID, the members who would stand in its front rank after the
   * declared moves, as in `view.encounter.groups[].front_rank`.
   */
  front_rank: z.record(z.string(), z.array(MemberId)),
  /**
   * Every row of the party's ranks toward the nearest group after the declared moves, nearest first, each row in
   * marching order, as in `view.encounter.ranks`. From the preview's `ranks`. The board stands each planned portrait
   * in its rank's column. Absent from a projection stored before this field, and when the preview states no ranks.
   */
  ranks: z.array(z.array(MemberId)).optional(),
  /**
   * The declarers who could declare `hide` beside the other stored declarations, in marching order, each judged
   * as if the hide took the place of their own declaration. From the preview's `can_hide`.
   */
  can_hide: z.array(MemberId),
  /**
   * The declarers who could declare an `attack` with `back_stab` beside the other stored declarations, in
   * marching order. From the preview's `can_back_stab`.
   */
  can_back_stab: z.array(MemberId),
  /**
   * For each stored `attack` declaration that names a group, keyed by member ID, whether bxapi would make it a
   * melee or a missile attack, as a candidate's `attack_kinds` says. The board names a declared dagger attack from
   * afar as a throw with it. A member has no entry when bxapi's checks didn't get that far. Optional in the type so
   * that the web fixtures captured before it compile. This server always sends it.
   */
  attack_kinds: z.record(z.string(), z.enum(['melee', 'missile'])).optional(),
});
/** Where everyone would stand once the round's declared moves are made. */
export type RoundProjection = z.infer<typeof RoundProjection>;

/**
 * Why the server couldn't resolve a round by itself, as the problem code that a person who asked for it would read:
 * the game service is unreachable, out of date, out of storage, or busy, or (`bxapi_error`) anything else went wrong.
 */
export const ResolveFailure = z.enum([
  'bxapi_error',
  'bxapi_unavailable',
  'bxapi_outdated',
  'bxapi_storage_full',
  'session_busy',
]);
/** Why the server couldn't resolve a round by itself. */
export type ResolveFailure = z.infer<typeof ResolveFailure>;

/**
 * The declarations for the current battle round. Everyone at the table sees them, because the party plans
 * together. The `declarations` WebSocket message carries the same object.
 *
 * One part differs by role: what a referee declares for a companion they control (one in `view.companions`) would say
 * what is on a sheet the players don't see. A player's copy lists the companion in `declarers`, and in `declared` once
 * the referee has declared, and has no entry for the companion in `declarations`, `declared_by`, `previous`, or the
 * projection's `can_hide`, `can_back_stab`, and `attack_kinds`. When the session would refuse the companion's
 * declaration, the player's `refusals` has one refusal for the companion with the code
 * `party.control.referee_controls`.
 */
export const DeclarationsState = z.object({
  /** Whether the party is in a battle, so declarations apply. */
  active: z.boolean(),
  /** The session revision the declarations were made at. */
  revision: z.number().int(),
  /**
   * How many rounds of the battle bxapi has resolved (`EncounterView.battle_round`), or `null` outside a battle.
   * Round 1 is declared at 0, the declarations stored here are for round `round + 1`, and `previous` holds those of
   * round `round`.
   */
  round: z.number().int().nullable(),
  /** The members who must declare this round, from `view.encounter.declarers`. */
  declarers: z.array(MemberId),
  /** The declarers who have a saved declaration. */
  declared: z.array(MemberId),
  /** The saved declarations, keyed by member ID, each with `character_id` filled in. */
  declarations: z.record(z.string(), z.custom<BattleDeclaration>()),
  /** Who saved each declaration, keyed by member ID. */
  declared_by: z.record(z.string(), UserId),
  /**
   * Whom each declaration was made for, by member ID, when someone other than the member's player made it in a game with
   * no referee. Missing when nobody stood in for anyone.
   */
  declared_for: z.record(z.string(), UserId).optional(),
  /**
   * Why the session would refuse the stored declarations, from bxapi's battle round preview, or an empty list
   * when it would accept them. A refused declaration stays stored, because whether it works can depend on the
   * moves the others declare. The server previews the stored declarations whenever it builds this state, so
   * the list changes as members declare. When the preview fails, the list is empty and `projection` is `null`.
   */
  refusals: z.array(DeclarationRefusal),
  /**
   * Where everyone would stand once the stored declarations' moves are made, or `null` when nobody has declared
   * or the preview failed.
   */
  projection: RoundProjection.nullable(),
  /**
   * Whether bxapi's preview of the stored declarations failed, so `refusals` is empty because the server couldn't
   * check the declarations, not because they would work. The server asks bxapi again when it next builds this
   * state, at least a few seconds later, such as when a member declares, clears a declaration, or reloads.
   * Optional in the type so that the web fixtures captured before it compile. This server always sends it.
   */
  preview_unavailable: z.boolean().optional(),
  /**
   * Why the round is still open although everyone has declared, the table's `auto_resolve` is on, and nothing is
   * refused: the server sent these declarations to bxapi, and bxapi failed. `null` when that hasn't happened. The
   * server doesn't try again by itself. A changed declaration clears the failure, and so does a round that resolves.
   * The caller or a referee can also try again with `POST /api/tables/{table_id}/game/declarations/resolve`. Optional in
   * the type so that the web fixtures captured before it compile. This server always sends it.
   */
  resolve_failed: ResolveFailure.nullable().optional(),
  /**
   * Each member's declaration in the last round the battle resolved, keyed by member ID, with the same fields as a
   * stored declaration in `declarations`. A member whom a referee's early resolve left to hold has `hold`. Empty in
   * round 1 and outside a battle. The board offers each member's entry as a one-click choice. Optional in the type
   * so that the web fixtures captured before it compile. This server always sends it.
   */
  previous: z.record(z.string(), DeclarationBody).optional(),
});
/** The declarations for the current battle round. */
export type DeclarationsState = z.infer<typeof DeclarationsState>;

/**
 * The battle as the player view stated it just before the command that ended it: the encounter and the party at
 * `revision`. The battle's summary draws its range track from it, by playing the last round's events on it, in a
 * browser that didn't watch the battle, such as after a reload. Every member reads the same player view.
 */
export const BattleEnd = z.object({
  /** The revision of the command that ended the battle. */
  end_revision: z.number().int(),
  /** The revision just before that command, which `encounter` and `party` describe. */
  revision: z.number().int(),
  /** The player view's encounter at `revision`, with `in_battle` set. */
  encounter: z.custom<EncounterView>(),
  /** The player view's party at `revision`. */
  party: z.array(z.custom<MemberView>()),
  /** The companions whom the referee controlled at `revision`, as the players saw them. They aren't in `party`. */
  companions: z.array(z.custom<CompanionView>()),
  /** The ID of every party member at `revision`, companions included, in marching order. */
  marching_order: z.array(z.string()),
});
/** The battle as it stood just before the command that ended it. */
export type BattleEnd = z.infer<typeof BattleEnd>;

/** The most candidates one preview request may carry. bxapi sets the same limit. */
export const MAX_PREVIEW_CANDIDATES = 64;
/** The most target IDs one preview request may carry, over all its candidates. bxapi sets the same limit. */
export const MAX_PREVIEW_TARGETS = 256;

/** Whether a declaration leaves the field a candidate's targets go in at its default. */
function leavesTargetOpen(candidate: {
  declaration: DeclarationBody;
  target_field: 'target_group_id' | 'targets';
}): boolean {
  return candidate.target_field === 'target_group_id'
    ? candidate.declaration.target_group_id == null
    : (candidate.declaration.targets ?? []).length === 0;
}

/**
 * One action a member could declare, to judge at each of several targets: bxapi's `BattleCandidate`, with the
 * member named in `member_id`. `declaration` is complete except for the field that `target_field` names, which it
 * leaves out. A fighting withdrawal or a retreat can't be a candidate, because it takes no target. A client saves
 * one as a declaration, and the stored declarations' preview judges it.
 */
export const PreviewCandidate = z
  .strictObject({
    member_id: MemberId,
    declaration: DeclarationBody,
    target_field: z.enum(['target_group_id', 'targets']),
    target_ids: z
      .array(z.string().min(1).max(100))
      .max(MAX_PREVIEW_TARGETS)
      .refine((ids) => new Set(ids).size === ids.length, 'No target ID may repeat.'),
  })
  .refine(leavesTargetOpen, 'The declaration must leave the field that target_field names empty.')
  .refine(
    (candidate) =>
      candidate.declaration.move !== 'fighting_withdrawal' && candidate.declaration.move !== 'retreat',
    "A fighting withdrawal or a retreat can't be a candidate.",
  );
/** One action a member could declare, to judge at each of several targets. */
export type PreviewCandidate = z.infer<typeof PreviewCandidate>;

/**
 * Body of `POST /api/tables/{table_id}/game/declarations/preview`: the candidates to judge, for declarers in seats
 * the user holds, or any declarer for a referee. The server asks bxapi to judge each candidate at each of its
 * targets, in place of the member's own stored declaration and beside everyone else's, and stores nothing. So a
 * client learns which targets each choice on a member's menu reaches before the player picks one. At most
 * {@link MAX_PREVIEW_CANDIDATES} candidates and {@link MAX_PREVIEW_TARGETS} target IDs over all of them.
 */
export const PreviewCandidatesRequest = z.strictObject({
  candidates: z
    .array(PreviewCandidate)
    .max(MAX_PREVIEW_CANDIDATES)
    .refine(
      (candidates) =>
        candidates.reduce((total, candidate) => total + candidate.target_ids.length, 0) <=
        MAX_PREVIEW_TARGETS,
      `At most ${MAX_PREVIEW_TARGETS} target IDs over all candidates.`,
    ),
});
/** Body of `POST /api/tables/{table_id}/game/declarations/preview`. */
export type PreviewCandidatesRequest = z.infer<typeof PreviewCandidatesRequest>;

/** One reason bxapi would refuse a candidate at a target: a rejection code and its params. */
export const CandidateRejection = z.object({
  code: z.string(),
  params: z.record(z.string(), z.unknown()),
});
/** One reason bxapi would refuse a candidate at a target. */
export type CandidateRejection = z.infer<typeof CandidateRejection>;

/**
 * bxapi's answer for one candidate: `rejections` has an entry for each target the server judged, empty when the
 * session would accept the candidate there. `attack_kinds` says whether an `attack` would be a melee or a missile
 * attack at a target, for each target the session judged that far. Both describe the plan as it stands: a monster
 * that moves first can change them when the round resolves.
 *
 * For a player, the server judges only the targets the player view lists, so a target ID the view doesn't show
 * has no entry.
 */
export const CandidateJudgement = z.object({
  rejections: z.record(z.string(), z.array(CandidateRejection)),
  attack_kinds: z.record(z.string(), z.enum(['melee', 'missile'])),
});
/** bxapi's answer for one candidate. */
export type CandidateJudgement = z.infer<typeof CandidateJudgement>;

/**
 * Response of `POST /api/tables/{table_id}/game/declarations/preview`: the revision the preview judged, and one
 * entry per candidate, in the order of the request. An entry is `null` for a candidate the server didn't judge,
 * such as one for a member who can no longer act, from a client a push behind. `unavailable` is true when bxapi's
 * preview failed, and then every entry is `null`.
 */
export const PreviewCandidatesResult = z.object({
  revision: z.number().int(),
  judgements: z.array(CandidateJudgement.nullable()),
  unavailable: z.boolean(),
});
/** Response of `POST /api/tables/{table_id}/game/declarations/preview`. */
export type PreviewCandidatesResult = z.infer<typeof PreviewCandidatesResult>;

/**
 * Body of `POST /api/tables/{table_id}/game/declarations/check`: one declaration for a declarer, to preview in the
 * whole plan in place of the member's own, without storing it. The seat's user or a referee may send it. A client
 * checks a one-click choice this way before it offers it, because a candidate's judgement reports only the
 * candidate's own rejections and not whether it makes another member's saved declaration fail
 * (mmacy/osrlib-python#424).
 */
export const CheckDeclarationRequest = z.strictObject({
  member_id: MemberId,
  declaration: DeclarationBody,
});
/** Body of `POST /api/tables/{table_id}/game/declarations/check`. */
export type CheckDeclarationRequest = z.infer<typeof CheckDeclarationRequest>;

/**
 * Response of `POST /api/tables/{table_id}/game/declarations/check`. `accepted` is true when bxapi's preview of the
 * plan refuses neither the declaration nor any saved declaration that it accepted before. It is false when the
 * member can't act, the battle ended, or the preview failed, and `unavailable` then says whether the preview failed.
 */
export const DeclarationCheck = z.object({
  revision: z.number().int(),
  accepted: z.boolean(),
  unavailable: z.boolean(),
  /**
   * Every reason the session would refuse the declaration itself, with the codes and params of the plan's own
   * refusals, or an empty list when only another member's saved declaration would fail, or nothing was judged.
   * Optional in the type so that the web fixtures captured before it compile. This server always sends it.
   */
  rejections: z.array(CandidateRejection).optional(),
});
/** Response of `POST /api/tables/{table_id}/game/declarations/check`. */
export type DeclarationCheck = z.infer<typeof DeclarationCheck>;

/**
 * Body of `POST /api/tables/{table_id}/game/declarations/resolve`. The caller or a referee may resolve a round
 * once every declarer has declared. A referee may pass `fill_with_hold` to resolve early, and the server then
 * declares `hold` for each member who hasn't declared. It never replaces a stored declaration, even one the
 * session would refuse, so a round with a refused declaration is refused until its member declares again.
 */
export const ResolveRoundRequest = z.strictObject({
  fill_with_hold: z.boolean().optional(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber.optional(),
});
/** Body of `POST /api/tables/{table_id}/game/declarations/resolve`. */
export type ResolveRoundRequest = z.infer<typeof ResolveRoundRequest>;

/**
 * Body of `POST /api/tables/{table_id}/game/declarations/hold-for-away`, in a game with no referee. Anyone who is here
 * may send it. The server declares `hold` for each member who has no declaration, or one that bxapi would refuse, and
 * whose player is away or who has no player. It never declares for a member whose player is here. Pass the `round` of the
 * state the user acted on, so a second click can't declare for the next round.
 */
export const HoldForAwayRequest = z.strictObject({
  round: z.number().int().min(0).optional(),
  /** The game that the order is for (see {@link GameNumber}). */
  game_number: GameNumber.optional(),
});
/** Body of `POST /api/tables/{table_id}/game/declarations/hold-for-away`. */
export type HoldForAwayRequest = z.infer<typeof HoldForAwayRequest>;

/**
 * Response of `POST /api/tables/{table_id}/game/declarations/resolve`. When bxapi refuses the round, `accepted`
 * is `false`, the declarations stay, and `declarations.refusals` names each declaration that bxapi refused.
 */
export const ResolveRoundResult = z.object({
  accepted: z.boolean(),
  declarations: DeclarationsState,
  game: GameState,
});
/** Response of `POST /api/tables/{table_id}/game/declarations/resolve`. */
export type ResolveRoundResult = z.infer<typeof ResolveRoundResult>;
