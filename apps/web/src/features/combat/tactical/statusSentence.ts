/**
 * The one line that the phone's battle sheet shows beside the selected member, such as the refusal of a command, the
 * turn's hint, or who the table waits for. The wording is the same as the action bar's and the turn panel's, so a person
 * reads the same sentence wherever it shows.
 */
import { joinList, memberName, possessive } from '@bxvtt/shared/text';
import { useCaller, useCanActForParty, useIsReferee, useMembers, useNoReferee, useTextContext } from '@/app';
import { useFriendOrders } from './friendOrders';
import { useMyCombatants, useShownPeople, useTacticalSlice, useTacticalView } from './hooks';
import { deserterHint, moveHint, roundToShow } from './model';
import { usePickState } from './pick';
import { pickHeading } from './PickPanel';
import { useTacticalUi } from './state';

/**
 * "Waiting for Priya (Tomas) and Theo (Mazpar)." for the members of others who may act now. A player hears it when
 * none of their own members acts. The referee acts for every member, so the referee hears it when every member who
 * acts belongs to a player.
 *
 * In a game with no referee it names the person who has the orders of a member whom nobody here plays, in place of the
 * player who is away. A member whom nobody plays has no name before theirs: "Waiting for Priya (Tomas) and Mazpar."
 * While the reader's own member acts too, the round waits for the reader as well. The line then says only who has the orders
 * of the member they selected: "Priya gives Tomas's orders." An idle player whose own member acts under someone else's
 * orders reads the same sentence, because the table doesn't wait for anyone but them.
 */
export function useWaitingForOthers(): string | null {
  const view = useTacticalView();
  const people = useShownPeople();
  const ctx = useTextContext();
  const mine = useMyCombatants();
  const referee = useIsReferee();
  const noReferee = useNoReferee();
  const orders = useFriendOrders();
  const members = useMembers();
  const selected = useTacticalUi((s) => s.selected);
  if (view === null) return null;
  const holderOf = (id: string) => members.find((member) => member.user_id === orders.holderOf(id));
  const own = (id: string) => (referee ? people.isMine(id) : mine.includes(id));
  const others = view.acting.filter((id) => !own(id));
  if (view.acting.some(own)) {
    const holder = selected !== null && others.includes(selected) ? holderOf(selected) : undefined;
    if (holder === undefined || selected === null) return null;
    return `${holder.name} gives ${possessive(memberName(selected, ctx))} orders.`;
  }
  if (others.length === 0) return null;
  const lent = noReferee ? others.filter((id) => orders.isIdle(id) && orders.isLent(id)) : [];
  const [holder] = lent.flatMap((id) => holderOf(id) ?? []);
  if (holder !== undefined) {
    const names = lent.filter((id) => holderOf(id) === holder).map((id) => possessive(memberName(id, ctx)));
    return `${holder.name} gives ${joinList(names)} orders.`;
  }
  const byOwner = new Map<string | null, string[]>();
  for (const id of others) {
    const holder = holderOf(id);
    // With the lens off, a companion waits for the referee who reads this.
    const nobody = noReferee ? null : referee ? 'you' : 'the referee';
    const owner = (holder ?? people.ownerOf(id))?.name ?? nobody;
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), memberName(id, ctx)]);
  }
  const waits = [...byOwner].flatMap(([owner, names]) =>
    owner === null ? names : [`${owner} (${joinList(names)})`],
  );
  return `Waiting for ${joinList(waits)}.`;
}

/**
 * Who may start the round, for a person who can't: "Waiting for Sam or the referee to start round 2." In a game with no
 * referee that is everyone with a living character, so it names nobody.
 */
export function waitingToStart(callerName: string | null, round: number, noReferee = false): string {
  if (noReferee) return `Waiting for round ${round} to start.`;
  return callerName
    ? `Waiting for ${callerName} or the referee to start round ${round}.`
    : `Waiting for the referee to start round ${round}.`;
}

/** The one line of the folded battle sheet, and whether it's a refusal, which alerts. */
export interface SheetLine {
  text: string;
  /** The refusal's own ID, so the same words refused twice alert twice. */
  refusal?: number;
}

/**
 * The line that the folded battle sheet shows for the selected member, or `null`. The first of these that applies: the
 * refusal of the last command, the heading of a pick, what the member's turn offers, and who the table waits for.
 */
export function useSheetLine(): SheetLine | null {
  const refusal = useTacticalUi((s) => s.refusal);
  const pick = usePickState((s) => s.pick);
  const turn = useTurnLine();
  if (refusal !== null) return { text: refusal.text, refusal: refusal.id };
  const text = pick === null ? turn : pickHeading(pick);
  return text === null ? null : { text };
}

/** What the selected member's turn offers, or who the table waits for, or `null`. */
function useTurnLine(): string | null {
  const view = useTacticalView();
  const { state, fresh, held } = useTacticalSlice();
  const ctx = useTextContext();
  const actForParty = useCanActForParty();
  const caller = useCaller();
  const noReferee = useNoReferee();
  const waiting = useWaitingForOthers();
  const selected = useTacticalUi((s) => s.selected);
  const mine = useMyCombatants();
  const people = useShownPeople();
  if (view === null || state === null) return null;
  const round = roundToShow(view);
  if (!view.round_open) {
    if (actForParty.allowed) return null;
    return waitingToStart(caller.member?.name ?? null, round, noReferee);
  }
  const preview = selected !== null && mine.includes(selected) ? state.turns[selected] : undefined;
  // The line stays while the panel holds, so it doesn't blink.
  if (preview && (fresh || held)) {
    if (preview.attacks.length > 0 || preview.body_attacks.length > 0) return 'Attacking ends the turn.';
    const hint =
      selected !== null && people.isDeserting(selected)
        ? deserterHint(preview, memberName(selected, ctx), ctx)
        : moveHint(preview, ctx);
    if (hint) return hint;
  }
  return waiting;
}
