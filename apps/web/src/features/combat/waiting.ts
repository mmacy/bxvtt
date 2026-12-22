/**
 * Who the round waits for: the members still to declare, grouped by the person who gives their orders. The battle
 * board's footer, its rows, and the action bar read it, so a person has one name and one avatar in all of them.
 */
import { joinList, memberName } from '@bxvtt/shared/text';
import { useCallback, useMemo } from 'react';
import { useIsReferee, useMembers, useTextContext } from '@/app';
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
        key: isReferee ? (people.userId ?? 'referee') : 'referee',
        label: isReferee ? 'you' : 'the referee',
        name: referee?.name ?? 'Referee',
        color: referee?.color ?? people.colors[memberId],
      };
    },
    [members, isReferee, people],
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
