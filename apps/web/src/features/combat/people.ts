/**
 * The people in a fight: who gives each one's orders, which of them this user plans for, and the parts of a sheet
 * that planning reads.
 *
 * The players' sheets come from the player view. A companion whom the referee controls has none there, so a referee
 * with the lens on plans from the referee state, and nobody else has a sheet for them.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import type { Member } from '@bxvtt/shared/protocol';
import { useMemo } from 'react';
import {
  isDeserting,
  ringColor,
  useCompany,
  useIsReferee,
  useNoReferee,
  usePermissionContext,
  canStandIn,
  useRefereeLens,
  useRefereeState,
  useSeats,
  useTableUser,
  type CompanyEntry,
} from '@/app';
import { CONFUSED } from './confusion';
import type { CombatSnapshot } from './memory';
import { sheetOfCompanion, type ActingMember } from './model';

/** One person in the fight. */
export interface BattlePerson {
  person: CompanyEntry;
  /** What to plan their action from, or `null` for a companion whose sheet this user doesn't see. */
  sheet: ActingMember | null;
}

/** The party as an earlier view had it, for a board that shows a round from its start. */
export type HeldParty = Omit<CombatSnapshot, 'sessionId' | 'revision'>;

/** The whole party from a held view, or from the live one with `null`. */
function useFighters(held: HeldParty | null): readonly CompanyEntry[] {
  const seats = useSeats();
  const game = useMemo(
    () =>
      held === null
        ? undefined
        : {
            view: {
              party: [...held.party],
              companions: [...(held.companions ?? [])],
              marching_order: [...(held.marching_order ?? [])],
              encounter: held.encounter,
            },
            seats,
          },
    [held, seats],
  );
  return useCompany(game);
}

/**
 * Everyone in the party, in marching order, with the sheet this user plans each one's action from.
 *
 * @param held - The view to read in place of the live one, such as the one from before the round that plays back.
 */
export function useBattlePeople(held: HeldParty | null = null): readonly BattlePerson[] {
  const company = useFighters(held);
  const live = useRefereeState();
  const lens = useRefereeLens();
  const referee = held === null ? live : lens ? held.referee : null;
  return useMemo(
    () =>
      company.map((person) => ({
        person,
        sheet: person.member ?? sheetOfCompanion(person.companion, referee),
      })),
    [company, referee],
  );
}

/** Whether a living person is confused. */
export function isConfused(person: CompanyEntry): boolean {
  return !person.dead && (person.member ?? person.companion).conditions.includes(CONFUSED);
}

export interface CombatPeople {
  /** The person at the table who gives the party member's orders, or `null` when only a referee does. */
  ownerOf: (memberId: string) => Member | null;
  /** The color of each token's ring, by party member ID. */
  colors: Record<string, string>;
  /**
   * Whether this user declares for the member: they give the member's orders, or they are a referee and no player
   * does. A companion whom the referee controls counts only with the lens on.
   */
  isMine: (memberId: string) => boolean;
  /**
   * Whether this user may declare for the member in place of the player who plays them, in a game with no referee,
   * because that player is away or the round has waited long.
   */
  standsIn: (memberId: string) => boolean;
  /**
   * Whether the member is one of this user's own people, whatever the lens says. It differs from `isMine` for a
   * companion whom the referee controls while the lens is off.
   */
  isOwn: (memberId: string) => boolean;
  /** Whether the referee controls the companion, so the players don't see their sheet. */
  isHidden: (memberId: string) => boolean;
  /** Whether the member is a retainer who deserts, so they only flee. */
  isDeserting: (memberId: string) => boolean;
  /** Whether the member is confused, whoever gives their orders. A dead member isn't. */
  isConfused: (memberId: string) => boolean;
  userId: string | null;
}

/**
 * Who gives each person's orders, and the colors that say so.
 *
 * @param held - The view to read in place of the live one, as in {@link useBattlePeople}.
 */
export function useCombatPeople(held: HeldParty | null = null): CombatPeople {
  const company = useFighters(held);
  const user = useTableUser();
  const referee = useIsReferee();
  const lens = useRefereeLens();
  const noReferee = useNoReferee();
  const permissions = usePermissionContext();
  return useMemo(() => {
    const byId = new Map(company.map((person) => [person.id, person]));
    const isOwn = (memberId: string) => {
      const person = byId.get(memberId);
      return person !== undefined && (person.yours || ((referee || noReferee) && person.orderedBy === null));
    };
    const isHidden = (memberId: string) => byId.get(memberId)?.companion != null;
    return {
      ownerOf: (memberId: string) => byId.get(memberId)?.orderedBy ?? null,
      colors: Object.fromEntries(company.map((person) => [person.id, ringColor(person)])),
      isMine: (memberId: string) => isOwn(memberId) && (lens || !isHidden(memberId)),
      isOwn,
      standsIn: (memberId: string) => !isOwn(memberId) && canStandIn(permissions, memberId),
      isHidden,
      isDeserting: (memberId: string) => byId.get(memberId)?.deserting ?? false,
      isConfused: (memberId: string) => {
        const person = byId.get(memberId);
        return person !== undefined && isConfused(person);
      },
      userId: user?.id ?? null,
    };
  }, [company, user, referee, lens, noReferee, permissions]);
}

/**
 * The members from whom bxapi takes an order in an encounter before a battle. It refuses every command that names a
 * deserter, so the panel's member lists leave deserters out.
 *
 * @param party - The whole party.
 */
export function whoTakeOrders(party: readonly MemberView[]): MemberView[] {
  return party.filter((member) => !isDeserting(member, party));
}
