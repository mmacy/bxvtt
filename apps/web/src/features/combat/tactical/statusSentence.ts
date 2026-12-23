/**
 * The one line that the phone's battle sheet shows beside the selected member: what the monsters did, the turn's
 * hint, or who the table waits for. The wording is the same as the action bar's and the turn panel's, so a person
 * reads the same sentence wherever it shows.
 */
import { joinList, memberName } from '@bxvtt/shared/text';
import { useCaller, useCanActForParty, useIsReferee, useNoReferee, useTextContext } from '@/app';
import { actsWithoutOrders } from '../confusion';
import { useFrame } from './frame';
import { useMyCombatants, useShownPeople, useTacticalSlice, useTacticalView } from './hooks';
import { deserterHint, memberStatus, moveHint, roundToShow } from './model';
import { useTacticalUi } from './state';

/**
 * "Waiting for Priya (Tomas) and Theo (Mazpar)." for the members of others who may act now. A player hears it when
 * none of their own members acts. The referee acts for every member, so the referee hears it when every member who
 * acts belongs to a player.
 */
export function useWaitingForOthers(): string | null {
  const view = useTacticalView();
  const people = useShownPeople();
  const ctx = useTextContext();
  const mine = useMyCombatants();
  const referee = useIsReferee();
  if (view === null) return null;
  const own = (id: string) => (referee ? people.isMine(id) : mine.includes(id));
  const others = view.acting.filter((id) => !own(id));
  if (others.length === 0 || view.acting.some(own)) return null;
  const byOwner = new Map<string, string[]>();
  for (const id of others) {
    // With the lens off, a companion waits for the referee who reads this.
    const owner = people.ownerOf(id)?.name ?? (referee ? 'you' : 'the referee');
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), memberName(id, ctx)]);
  }
  return `Waiting for ${joinList([...byOwner].map(([owner, members]) => `${owner} (${joinList(members)})`))}.`;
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

/** The sentence for a screen where the person has nothing to do now, or `null`. */
export function useStatusSentence(): string | null {
  const view = useTacticalView();
  const { state, fresh, held } = useTacticalSlice();
  const ctx = useTextContext();
  const actForParty = useCanActForParty();
  const caller = useCaller();
  const noReferee = useNoReferee();
  const waiting = useWaitingForOthers();
  const account = useFrame((s) => s.account);
  const selected = useTacticalUi((s) => s.selected);
  const mine = useMyCombatants();
  const people = useShownPeople();
  if (view === null || state === null) return null;
  if (account) return account.lines[0] ?? null;
  const round = roundToShow(view);
  if (!view.round_open) {
    if (actForParty.allowed) return null;
    return waitingToStart(caller.member?.name ?? null, round, noReferee);
  }
  if (
    selected !== null &&
    mine.includes(selected) &&
    // Nobody gives a deserter orders, so there are none to act without.
    !people.isDeserting(selected) &&
    memberStatus(view, selected, state.session_plays) === 'confused'
  )
    return actsWithoutOrders(memberName(selected, ctx));
  const preview = selected !== null && mine.includes(selected) ? state.turns[selected] : undefined;
  // The hint stays while the panel holds, so the line doesn't blink.
  if (preview && (fresh || held)) {
    const hint =
      selected !== null && people.isDeserting(selected)
        ? deserterHint(preview, memberName(selected, ctx), ctx)
        : moveHint(preview, ctx);
    if (hint) return hint;
  }
  return waiting;
}
