/** What the battle screens tell the person who orders a confused character. bxapi decides what the character does. */

/** The condition of a character under the *confusion* spell. */
export const CONFUSED = 'confused';

/** The hint where a person declares for a confused character, who may lose the declaration to the confusion. */
export function mightNotHappen(name: string): string {
  return `What you declare for ${name} might not happen.`;
}

/** The hint on a turn that the game plays for a character. The view doesn't say why, so the hint doesn't either. */
export function takesNoOrders(name: string): string {
  return `${name} takes no orders this round.`;
}
