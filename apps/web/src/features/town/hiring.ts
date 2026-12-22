/**
 * Reads the player view and the results of commands for the Retainers page: who works for whom, what the party owes,
 * who is for hire, and what a settlement paid. Whether a command is legal comes from the view's rejections, never from
 * here.
 */
import type { MemberView, PlayerView, RetainerView } from '@bxvtt/shared/bxapi';
import type { FeedEntry, GameEvent } from '@bxvtt/shared/protocol';
import { count, formatCopper, formatCopperSum, joinList, possessive } from '@bxvtt/shared/text';

/** A party member who is a retainer. */
export type Retainer = MemberView & { retainer: RetainerView };

function isRetainer(member: MemberView): member is Retainer {
  return member.retainer != null;
}

export function isDead(member: Pick<MemberView, 'conditions'>): boolean {
  return member.conditions.includes('dead');
}

/** The player characters of the party, in marching order. A view from before retainers existed has nobody else. */
export function playerCharacters(party: readonly MemberView[]): MemberView[] {
  return party.filter((member) => (member.kind ?? 'player_character') === 'player_character');
}

/** The retainers whom the party pays, in marching order: not the dead, those turned to stone, or the deserting. */
export function retainersInService(party: readonly MemberView[]): Retainer[] {
  return party
    .filter(isRetainer)
    .filter(
      (member) =>
        !isDead(member) && !member.conditions.includes('petrified') && !(member.retainer.deserting ?? false),
    );
}

/** The retainers who came back from an adventure and wait for the party to settle up. */
export function waitingToSettle(party: readonly MemberView[]): Retainer[] {
  return retainersInService(party).filter((member) => member.retainer.unsettled ?? false);
}

/** What the party owes a list of retainers, in copper pieces. */
export function totalOwed(retainers: readonly Retainer[]): number {
  return retainers.reduce((sum, member) => sum + member.retainer.owed_cp, 0);
}

/** The names of up to three people, or a count of more. */
function namesOrCount(people: readonly Retainer[], counted: string): string {
  return people.length <= 3 ? joinList(people.map((member) => member.name)) : counted;
}

/** The banner on the square: whom the party owes, and how much, or that settling up costs nothing. */
export function settleSummary(waiting: readonly Retainer[]): string {
  const creditors = waiting.filter((member) => member.retainer.owed_cp > 0);
  if (creditors.length === 0)
    return `The party owes ${namesOrCount(waiting, `its ${waiting.length} retainers`)} nothing, so settling up is free.`;
  const who = namesOrCount(creditors, `${creditors.length} retainers`);
  const owed = formatCopper(totalOwed(creditors));
  return creditors.length === 1 ? `${who} is owed ${owed}.` : `${who} are owed ${owed} in all.`;
}

/** What an amount owed is for: `share of treasure`, `back pay`, or both amounts. `null` when nothing is owed. */
export function owedFor({
  owed_cp: owed,
  unsettled,
  adventure_share_cp: earned,
}: RetainerView): string | null {
  if (owed === 0) return null;
  // Once the party has settled up, whatever is still owed is from before, the last adventure's share included.
  const share = (unsettled ?? false) ? Math.min(owed, earned ?? 0) : 0;
  if (share === owed) return 'share of treasure';
  if (share === 0) return 'back pay';
  return `${formatCopper(share)} share, ${formatCopper(owed - share)} back pay`;
}

// Hiring -----------------------------------------------------------------------------------------------------

type EventOf<T extends GameEvent['event_type']> = Extract<GameEvent, { event_type: T }>;

/** The events of one type, from a command's result or a feed entry. */
export function eventsOf<T extends GameEvent['event_type']>(
  events: readonly GameEvent[],
  type: T,
): EventOf<T>[] {
  return events.filter((event): event is EventOf<T> => event.event_type === type);
}

/** What the newest search in the feed found, or `null` when the feed has none from this game. */
export function latestSearch(
  feed: readonly FeedEntry[],
  sessionId: string | null,
): EventOf<'applicants_found'> | null {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (entry?.kind !== 'game' || entry.session_id !== sessionId) continue;
    const found = eventsOf(entry.events, 'applicants_found').at(-1);
    if (found !== undefined) return found;
  }
  return null;
}

/**
 * Whether the party could have searched although the feed here has no search from this game: older entries are still
 * to load, or the feed has another game's entries, as after a referee restores a save.
 */
export function searchUnknown(
  feed: readonly FeedEntry[],
  hasOlder: boolean,
  sessionId: string | null,
): boolean {
  return hasOlder || feed.some((entry) => entry.kind === 'game' && entry.session_id !== sessionId);
}

/** The people to mark as new: those the last search found, when it left others in the list. */
export function newApplicants(search: EventOf<'applicants_found'> | null): ReadonlySet<string> {
  if (search === null || search.new_applicant_ids.length === search.applicants.length) return new Set();
  return new Set(search.new_applicant_ids);
}

/** What a screen reader hears after a search. */
export function searchResult(search: EventOf<'applicants_found'>): string {
  const names = search.applicants
    .filter((applicant) => search.new_applicant_ids.includes(applicant.applicant_id))
    .map((applicant) => applicant.name);
  if (names.length > 0) return `Found ${joinList(names)}.`;
  return search.applicants.length > 0 ? 'Found no one new.' : 'Found no one.';
}

/** The names of the characters whose offer a person for hire has refused, in marching order. */
export function refusedNames(
  view: Pick<PlayerView, 'party' | 'town_offer_rejections'>,
  applicantId: string,
): string[] {
  return playerCharacters(view.party)
    .filter(
      (member) =>
        view.town_offer_rejections?.[member.id]?.[applicantId]?.[0]?.code ===
        'town.hiring.offer_already_refused',
    )
    .map((member) => member.name);
}

/**
 * The characters the viewer can make an offer with: the living player characters whose orders they give. The dead count
 * only when nobody else is left, so the reason for a disabled offer says they're dead.
 */
export function offerers(party: readonly MemberView[], controllable: readonly string[]): MemberView[] {
  const mine = playerCharacters(party).filter((member) => controllable.includes(member.id));
  const living = mine.filter((member) => !isDead(member));
  return living.length > 0 ? living : mine;
}

/** How many living retainers a character has, which is what counts toward their limit. */
export function livingRetainers(party: readonly MemberView[], employerId: string): number {
  return party.filter(
    (member) => isRetainer(member) && member.retainer.employer_id === employerId && !isDead(member),
  ).length;
}

/** A character's retainers against their limit, for a screen reader: `1 retainer, 4 at most`. */
export function limitSpoken(retainers: number, limit: number): string {
  return `${count(retainers, 'retainer')}, ${limit} at most`;
}

/** The wage in gold and silver pieces that is at least an amount in copper pieces, to start the two inputs from. */
export function goldAndSilver(cp: number): { gold: number; silver: number } {
  const silver = Math.ceil(cp / 10);
  return { gold: Math.floor(silver / 10), silver: silver % 10 };
}

// Settling ---------------------------------------------------------------------------------------------------

/** The smallest bonus that makes a retainer more loyal, in copper pieces, or `null` when bxapi says that none does. */
export function bonusFor({ retainer }: Retainer): number | null {
  return retainer.loyalty_bonus_cp ?? null;
}

/** The bonuses that a settlement pays, from the retainers who are ticked. A tick with no bonus to pay counts for nothing. */
export function tickedBonuses(
  retainers: readonly Retainer[],
  ticked: readonly string[],
): { member_id: string; bonus_cp: number }[] {
  return retainers.flatMap((member) => {
    const amount = bonusFor(member);
    return amount !== null && ticked.includes(member.id) ? [{ member_id: member.id, bonus_cp: amount }] : [];
  });
}

/** The sums at the foot of the settle panel, in copper pieces. */
export interface SettleSums {
  funds: number;
  owed: number;
  bonuses: number;
  /** What the party has left, or what it lacks when `short` or `over`. */
  rest: number;
  /** Whether the party can't pay everything it owes. It then pays no bonus, and pays what it can. */
  short: boolean;
  /**
   * Whether the party can pay what it owes but not the bonuses on top, as when someone spends coin that a bonus was
   * counting on. bxapi refuses that settlement.
   */
  over: boolean;
}

/**
 * Adds up a settlement. A party that can't pay everything it owes pays no bonus, because none would work.
 *
 * @param retainers - The retainers in service.
 * @param fundsCp - `PlayerView.town_settle_funds_cp`.
 * @param ticked - The IDs of the retainers whose bonus is ticked.
 */
export function settleSums(
  retainers: readonly Retainer[],
  fundsCp: number,
  ticked: readonly string[],
): SettleSums {
  const owed = totalOwed(retainers);
  const short = fundsCp < owed;
  const bonuses = short
    ? 0
    : tickedBonuses(retainers, ticked).reduce((sum, bonus) => sum + bonus.bonus_cp, 0);
  const rest = fundsCp - owed - bonuses;
  return { funds: fundsCp, owed, bonuses, rest: Math.abs(rest), short, over: !short && rest < 0 };
}

/** One line of the receipt. */
export interface ReceiptRow {
  id: string;
  name: string;
  classId: string | null;
  /** Everything the retainer got, the bonus included, in copper pieces. */
  paid: number;
  /** The part of `paid` that is a bonus. */
  bonus: number;
  /** Whose purses paid, or why nobody's did. `null` when nothing was paid and nothing is owed. */
  from: string | null;
  owed: number;
  quit: boolean;
  /** Who has what the retainer left, or `null` when they left nothing. */
  leftWith: string | null;
}

/** Whose purses paid, and how much each when there's more than one. `null` when nobody's did. */
function paidFrom(
  payers: readonly string[],
  payments: readonly number[],
  nameOf: (id: string) => string,
): string | null {
  const [first] = payers;
  if (first === undefined) return null;
  if (payers.length === 1) return `From ${possessive(nameOf(first))} purse`;
  return payers
    .map((id, index) => `${possessive(nameOf(id))} purse: ${formatCopperSum(payments[index] ?? 0)}.`)
    .join(' ');
}

/**
 * What a settlement did, for each retainer who was in service. Those who quit come first.
 *
 * @param events - The events of the accepted `settle_retainers`.
 * @param party - The party from before the settlement, because someone who quits is no longer in the view.
 */
export function receiptOf(events: readonly GameEvent[], party: readonly MemberView[]): ReceiptRow[] {
  const nameOf = (id: string) => party.find((member) => member.id === id)?.name ?? 'someone';
  const payments = eventsOf(events, 'retainer_paid');
  const paid = new Map(payments.map((event) => [event.character_id, event]));
  const noCoin = payments.some((event) => (event.payers ?? []).length > 0)
    ? 'The party ran out of coin.'
    : 'The party had no coin.';
  const quits = new Set(
    eventsOf(events, 'member_removed')
      .filter((event) => event.reason === 'quit')
      .map((event) => event.character_id),
  );
  const left = new Map(
    eventsOf(events, 'items_given').map((event) => [event.character_id, event.recipient_id]),
  );
  const rows = retainersInService(party).map((member): ReceiptRow => {
    const payment = paid.get(member.id);
    const recipient = quits.has(member.id) ? left.get(member.id) : undefined;
    return {
      id: member.id,
      name: member.name,
      classId: member.class_id,
      paid: payment === undefined ? 0 : payment.paid_cp + (payment.bonus_cp ?? 0),
      bonus: payment?.bonus_cp ?? 0,
      from:
        payment === undefined
          ? null
          : (paidFrom(payment.payers ?? [], payment.payments_cp ?? [], nameOf) ?? noCoin),
      owed: payment?.owed_cp ?? 0,
      quit: quits.has(member.id),
      leftWith: recipient === undefined ? null : nameOf(recipient),
    };
  });
  return [...rows.filter((row) => row.quit), ...rows.filter((row) => !row.quit)];
}

/** What a screen reader hears after the receipt's heading. */
export function receiptSummary(rows: readonly ReceiptRow[]): string {
  const total = rows.reduce((sum, row) => sum + row.paid, 0);
  const quit = rows.filter((row) => row.quit).map((row) => row.name);
  const paid = `The party paid ${total === 0 ? 'nothing' : `${formatCopper(total)} in all`}.`;
  return quit.length === 0 ? paid : `${paid} ${joinList(quit)} quit.`;
}
