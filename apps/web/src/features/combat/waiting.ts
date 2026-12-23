/**
 * Who the round waits for: the members still to declare, grouped by the person who gives their orders. The battle
 * board's footer, its rows, and the action bar read it, so a person has one name and one avatar in all of them.
 */
import { joinList, memberName, type TextContext } from '@bxvtt/shared/text';
import { useCallback, useMemo } from 'react';
import {
  useAlone,
  useAwayPeople,
  useDeclarations,
  useIsReferee,
  useLongWaits,
  useMembers,
  useNoReferee,
  useTextContext,
} from '@/app';
import type { CombatPeople } from './people';

/** The person who gives a member's orders, as the waiting text names them. */
export interface OrderGiver {
  /** The user ID, or `referee` for the referee, as a player reads it. */
  key: string;
  /** What the text calls them: "you", their name, or "the referee". */
  label: string;
  /** Their name and color, as the top bar's avatar has them. */
  name: string;
  color: string | undefined;
}

/** Someone the round waits for, with the names of their members who haven't declared. */
export interface WaitingFor extends OrderGiver {
  members: string[];
}

/** The most names the waiting text gives for one person at the table. */
const WAITING_NAMES = 3;

/** The members one person hasn't declared for: every name, or the first 2 and how many more. */
export function waitingNames(names: readonly string[]): string {
  if (names.length <= WAITING_NAMES) return joinList([...names]);
  return `${names[0] ?? ''}, ${names[1] ?? ''}, and ${names.length - 2} more`;
}

/** "Waiting for Theo (Oswin) and the referee (Mirel).", or `null` when the round waits for nobody. */
export function waitingSentence(groups: readonly WaitingFor[]): string | null {
  if (groups.length === 0) return null;
  return `Waiting for ${joinList(groups.map((group) => `${group.label} (${waitingNames(group.members)})`))}.`;
}

/**
 * Finds the person who gives a member's orders. A member whom no player orders waits for the referee: the one who
 * reads this, or else the table's first.
 */
export function useOrderGiver(people: CombatPeople): (memberId: string) => OrderGiver {
  const members = useMembers();
  const isReferee = useIsReferee();
  // With no referee, the orders of someone whom nobody plays come from anyone in the game, so they are the reader's too.
  const orders = useNoReferee() || isReferee;
  return useCallback(
    (memberId: string) => {
      const owner = people.ownerOf(memberId);
      if (owner !== null)
        return {
          key: owner.user_id,
          label: owner.user_id === people.userId ? 'you' : owner.name,
          name: owner.name,
          color: owner.color,
        };
      const referees = members.filter((member) => member.role === 'referee');
      const referee = referees.find((member) => member.user_id === people.userId) ?? referees[0];
      return {
        // The members a referee orders are theirs to them. To anyone else, a companion waits for the referee, also when
        // that person plays characters too.
        key: orders ? (people.userId ?? 'referee') : 'referee',
        label: orders ? 'you' : 'the referee',
        name: referee?.name ?? 'Referee',
        color: referee?.color ?? people.colors[memberId],
      };
    },
    [members, orders, people],
  );
}

/** The members still to declare, grouped by the person who gives their orders, in the members' order. */
export function useWaitingFor(waiting: readonly string[], people: CombatPeople): readonly WaitingFor[] {
  const ctx = useTextContext();
  const giverOf = useOrderGiver(people);
  return useMemo(() => {
    const groups = new Map<string, WaitingFor>();
    for (const id of waiting) {
      const giver = giverOf(id);
      const group = groups.get(giver.key) ?? { ...giver, members: [] };
      group.members.push(memberName(id, ctx));
      groups.set(giver.key, group);
    }
    return [...groups.values()];
  }, [waiting, giverOf, ctx]);
}

/** What the wait line of a game with no referee reads. */
export interface RoundWait {
  /** The members who haven't declared, each with the player who gives their orders. */
  waiting: ReadonlyArray<{ memberId: string; giver: OrderGiver }>;
  userId: string | null;
  /** The user IDs of the people who are away. */
  away: readonly string[];
  /** The members for whom the round has waited so long that anyone here may declare. */
  longWaits: readonly string[];
  /** The people who declared for this user's own members, by member ID. */
  stoodIn: ReadonlyArray<{ memberId: string; name: string }>;
}

/**
 * What the round waits for, as one sentence for a person in a game with no referee, or `null` for nothing. What the
 * reader can do about a friend who doesn't declare comes before whom the round waits for.
 */
export function roundWaitLine(wait: RoundWait, ctx: TextContext): string | null {
  const { waiting, userId, away, longWaits, stoodIn } = wait;
  const names = (of: typeof waiting) => joinList(of.map(({ memberId }) => memberName(memberId, ctx)));
  const mine = waiting.filter(({ giver }) => giver.key === userId);
  const [helper] = stoodIn;
  if (mine.length === 0 && helper !== undefined) {
    const { name } = helper;
    const theirs = stoodIn.filter((entry) => entry.name === name);
    return `${name} declared for ${joinList(theirs.map(({ memberId }) => memberName(memberId, ctx)))}.`;
  }
  const [first] = waiting;
  if (first === undefined) return null;
  if (mine.length === waiting.length) return `Declare for ${names(mine)}.`;
  if (!away.includes(userId ?? '')) {
    const gone = waiting.find(({ giver }) => away.includes(giver.key));
    if (gone !== undefined)
      return `${gone.giver.name} is away, so anyone here can declare for ${names(waiting.filter(({ giver }) => giver.key === gone.giver.key))}.`;
    const long = waiting.filter(
      ({ memberId, giver }) => giver.key !== userId && longWaits.includes(memberId),
    );
    if (long.length > 0) return `Anyone can declare for ${names(long)}.`;
  }
  const groups = new Map<string, WaitingFor>();
  for (const { memberId, giver } of waiting) {
    const group = groups.get(giver.key) ?? { ...giver, members: [] };
    group.members.push(memberName(memberId, ctx));
    groups.set(giver.key, group);
  }
  return groups.size === 1
    ? `Waiting for ${first.giver.name} to declare for ${names(waiting)}.`
    : waitingSentence([...groups.values()]);
}

/**
 * The wait line of a game with no referee, from {@link roundWaitLine}, or `null` at any other table and for a person
 * alone, who has nobody to wait for.
 *
 * @param waiting - The members who haven't declared.
 * @param people - The people in the fight.
 */
export function useRoundWaitLine(waiting: readonly string[], people: CombatPeople): string | null {
  const ctx = useTextContext();
  const noReferee = useNoReferee();
  const alone = useAlone();
  const giverOf = useOrderGiver(people);
  const away = useAwayPeople();
  const longWaits = useLongWaits();
  const members = useMembers();
  const declarations = useDeclarations();
  if (!noReferee || alone) return null;
  const { declared_by: by = {}, declared_for: insteadOf = {} } = declarations ?? {};
  return roundWaitLine(
    {
      waiting: waiting.map((memberId) => ({ memberId, giver: giverOf(memberId) })),
      userId: people.userId,
      away: away.map((person) => person.user_id),
      longWaits,
      stoodIn: Object.entries(insteadOf).flatMap(([memberId, userId]) => {
        const person = members.find((member) => member.user_id === by[memberId]);
        return userId === people.userId && person !== undefined ? [{ memberId, name: person.name }] : [];
      }),
    },
    ctx,
  );
}
