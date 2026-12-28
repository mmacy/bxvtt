import type { PlayerView, RefereeView, Ruleset } from '../bxapi';

/** The parts of the player view that list the party. */
export type MarchingView = Pick<PlayerView, 'party'> &
  Partial<Pick<PlayerView, 'companions' | 'marching_order'>>;

type Member = PlayerView['party'][number];
type Companion = PlayerView['companions'][number];

/**
 * One member of the party in marching order: a member whose sheet the players see, or a companion whom the referee
 * controls, whose entry has only what the party can observe.
 */
export type MarchingMember = { member: Member; companion: null } | { member: null; companion: Companion };

/**
 * Lists the whole party in marching order, the dead included: the members in `party`, and the companions whom the
 * referee controls from `companions`. A member whom `marching_order` doesn't name comes last.
 *
 * @param view - The player view.
 */
export function marchingMembers(view: MarchingView): MarchingMember[] {
  const entries = new Map<string, MarchingMember>();
  for (const member of view.party) entries.set(member.id, { member, companion: null });
  for (const companion of view.companions ?? []) entries.set(companion.id, { member: null, companion });
  const ordered = (view.marching_order ?? []).flatMap((id) => {
    const entry = entries.get(id);
    entries.delete(id);
    return entry === undefined ? [] : [entry];
  });
  return [...ordered, ...entries.values()];
}

/**
 * Whether the party has as many members as the game allows, so nobody else can join it. A companion who joins when the
 * encounter ends counts already, once however often the join was scheduled, as bxapi counts them. Only a referee's state
 * lists one. A companion who is scheduled to leave still counts.
 *
 * @param game - The game state. Its `max_party_size` is `null` when the server hasn't read the limit from bxapi, and then
 *   the answer is `false`, and bxapi refuses a member too many.
 * @param characterRef - The adventure's character who would join, whose place isn't counted twice.
 */
export function partyIsFull(
  game: {
    view: Pick<PlayerView, 'marching_order'>;
    max_party_size?: number | null;
    referee?: Partial<Pick<RefereeView, 'held_commands' | 'joined_characters'>> | null;
  },
  characterRef?: string,
): boolean {
  if (game.max_party_size == null) return false;
  const joined = game.referee?.joined_characters ?? {};
  const joining = new Set(
    (game.referee?.held_commands ?? []).flatMap((command) =>
      command.command_type === 'join_party' && !Object.hasOwn(joined, command.character_ref)
        ? [command.character_ref]
        : [],
    ),
  );
  if (characterRef !== undefined) joining.delete(characterRef);
  return game.view.marching_order.length + joining.size >= game.max_party_size;
}

/**
 * The members whose turns `end_tactical_turn` would end when it names nobody. bxapi ends the turn of each member who
 * may act now, and under side initiative by combatants, of each able member whose turn isn't over, because the whole
 * party's run passes. A member whose turn the session plays (`session_played`) isn't one of them,
 * because nobody ends that turn.
 *
 * @param view - The player view.
 * @param ruleset - The ruleset the game plays by.
 */
export function turnsEndedTogether(
  view: Pick<PlayerView, 'encounter'>,
  ruleset: Pick<Ruleset, 'tactical_side_turns'> | null | undefined,
): string[] {
  const tactical = view.encounter?.tactical;
  if (tactical == null) return [];
  if (tactical.side_acting == null || ruleset?.tactical_side_turns !== 'combatants') return tactical.acting;
  return tactical.combatants
    .filter(
      (combatant) =>
        combatant.side === 'party' &&
        combatant.able &&
        !combatant.turn_over &&
        !tactical.session_played.includes(combatant.id),
    )
    .map((combatant) => combatant.id);
}
