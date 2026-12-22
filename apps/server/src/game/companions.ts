import type { DeclarationRefusal, PlayerView } from '@bxvtt/shared/protocol';

/**
 * Who a bxapi preview is for, as its `visibility` query. bxapi answers `player` unless it's told, whoever asks, and
 * then says nothing about a companion whom the referee controls. The referee plans that companion's turn from the
 * `referee` answer.
 */
export type PreviewVisibility = 'player' | 'referee';

/**
 * The companions whom the referee controls, whose sheets the players don't see. A referee's plans for one, such as the
 * spell it casts or the weapon it swings, would say what is on the sheet, so no player's copy has them.
 *
 * @param view - The player view, whose `companions` lists them.
 */
export function hiddenCompanions(view: PlayerView): ReadonlySet<string> {
  return new Set(view.companions.map((companion) => companion.id));
}

/**
 * The players' copy of the refusals of a round: a refusal of a hidden companion's declaration keeps neither its code
 * nor its params, which can name a spell or an item. In its place, one refusal for the companion has the code that
 * bxapi's own player answer gives, `party.control.referee_controls`, so the players see whom the round waits for.
 *
 * @param refusals - The refusals as a referee reads them.
 * @param hidden - The companions whose sheets the players don't see.
 */
export function playerRefusals(
  refusals: readonly DeclarationRefusal[],
  hidden: ReadonlySet<string>,
): DeclarationRefusal[] {
  const told = new Set<string>();
  return refusals.flatMap((refusal) => {
    const memberId = refusal.member_id;
    if (memberId === null || !hidden.has(memberId)) return [refusal];
    if (told.has(memberId)) return [];
    told.add(memberId);
    return [{ member_id: memberId, code: 'party.control.referee_controls', params: { character: memberId } }];
  });
}

/**
 * A copy of a record keyed by member ID without the hidden companions.
 *
 * @param record - The record.
 * @param hidden - The companions whose sheets the players don't see.
 */
export function withoutHidden<T>(
  record: Readonly<Record<string, T>>,
  hidden: ReadonlySet<string>,
): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([memberId]) => !hidden.has(memberId)));
}
