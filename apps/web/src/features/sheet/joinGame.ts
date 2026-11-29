/**
 * Adding a character to a running game: who waits, who may offer, and the requests behind the three buttons. Every
 * call to the server for this feature is in this file.
 *
 * A player offers a character by putting it on the table's roster, which stays open during a game. A roster entry
 * whose `member_id` is `null` waits for the referee, who adds it to the game or takes it off the roster. The
 * server and bxapi decide who may join and when. This file only words what they refuse.
 */
import { isProblem } from '@bxvtt/shared/client';
import type { MemberView } from '@bxvtt/shared/bxapi';
import type { RosterEntry } from '@bxvtt/shared/protocol';
import { describeRejectionsText } from '@bxvtt/shared/text';
import { useCallback, useEffect, useRef } from 'react';
import { addMemberUnavailable, describeProblem, getApi, useTableStoreApi, useTextContext } from '@/app';

/**
 * The characters that wait for the referee: offered by their owner, and neither in the party nor removed from it.
 * A roster entry with no `member_id` field comes from a fixture that predates the field, and the server always
 * sends one, so only an explicit `null` waits. An entry with no `left_game` field hasn't left.
 *
 * @param roster - The table's roster.
 */
export function waitingEntries(roster: readonly RosterEntry[]): RosterEntry[] {
  return roster.filter((entry) => entry.member_id === null && entry.left_game !== true);
}

/**
 * The characters whose member a referee removed from the game. They stay on the roster, apart from the ones that
 * wait, so the referee can add them back and their owner can withdraw them.
 *
 * @param roster - The table's roster.
 */
export function leftEntries(roster: readonly RosterEntry[]): RosterEntry[] {
  return roster.filter((entry) => entry.member_id === null && entry.left_game === true);
}

/**
 * Whether a player has nobody left to play: no seat in the game, or every seated member dead.
 *
 * @param seatedMemberIds - The party members in the viewer's seats.
 * @param party - The party, the dead included.
 */
export function hasNoLivingCharacter(
  seatedMemberIds: readonly string[],
  party: readonly Pick<MemberView, 'id' | 'conditions'>[],
): boolean {
  return !seatedMemberIds.some((id) => {
    const member = party.find((m) => m.id === id);
    return member !== undefined && !member.conditions.includes('dead');
  });
}

/** Why a referee can't add a character now, from the game's mode: "You can't add a party member during a battle." */
export const addUnavailableReason = addMemberUnavailable;

/** What happened to a request to add a character to the party. */
export type AddOutcome = { status: 'added' } | { status: 'refused'; sentence: string };

/** What happened to a request that changes the roster. */
export type RosterOutcome = { status: 'done' } | { status: 'failed'; title: string; detail: string };

/** The requests for adding a character to a running game. */
export interface JoinGame {
  /** Offers a stored character to the referee. */
  offer: (characterId: string) => Promise<RosterOutcome>;
  /** Takes an offered character off the roster. Its owner withdraws it, and a referee declines it. */
  remove: (entry: RosterEntry) => Promise<RosterOutcome>;
  /** Adds a waiting character to the game, at the back of the marching order, in the owner's seat. A referee only. */
  add: (entry: RosterEntry) => Promise<AddOutcome>;
}

/** Hooks the three requests up to the open table. */
export function useJoinGame(): JoinGame {
  const store = useTableStoreApi();
  const ctx = useTextContext();
  const ctxRef = useRef(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  }, [ctx]);

  // The server words a character that joined the party while its owner withdrew it, and a rate limit.
  const failed = useCallback((error: unknown): RosterOutcome => {
    const problem = describeProblem(error);
    // The limiter on offers and withdrawals says what the player did too often, which "Wait 8 seconds" doesn't.
    if (isProblem(error, 'rate_limited') && error.problem.detail.trim() !== '') {
      return { status: 'failed', title: problem.title, detail: error.problem.detail };
    }
    return { status: 'failed', title: problem.title, detail: problem.detail };
  }, []);

  const offer = useCallback(
    async (characterId: string): Promise<RosterOutcome> => {
      try {
        store.getState().receiveTable(await getApi().addToRoster(store.getState().tableId, characterId));
        return { status: 'done' };
      } catch (error) {
        return failed(error);
      }
    },
    [store, failed],
  );

  const remove = useCallback(
    async (entry: RosterEntry): Promise<RosterOutcome> => {
      try {
        store.getState().receiveTable(await getApi().removeFromRoster(store.getState().tableId, entry.id));
        return { status: 'done' };
      } catch (error) {
        return failed(error);
      }
    },
    [store, failed],
  );

  const add = useCallback(
    async (entry: RosterEntry): Promise<AddOutcome> => {
      const state = store.getState();
      try {
        const result = await getApi().addGameMember(state.tableId, entry.character_id, state.game?.revision);
        store.getState().receiveGame(result.game);
        if (result.accepted) return { status: 'added' };
        return { status: 'refused', sentence: describeRejectionsText(result.rejections, ctxRef.current) };
      } catch (error) {
        if (isProblem(error, 'revision_conflict')) {
          try {
            store.getState().receiveGame(await getApi().getGame(state.tableId));
          } catch {
            // The server pushes the new state too, so a failed read here loses nothing.
          }
          return { status: 'refused', sentence: 'The game changed. Try again.' };
        }
        // The owner withdrew the character while the referee pressed the button. The row is gone already.
        if (isProblem(error, 'not_found')) {
          return { status: 'refused', sentence: `${entry.name} is no longer waiting.` };
        }
        const problem = describeProblem(error);
        // The server words these three for the referee, so the sentence is the problem's detail alone.
        const worded =
          isProblem(error, 'duplicate_character') ||
          isProblem(error, 'party_invalid') ||
          isProblem(error, 'game_active');
        return {
          status: 'refused',
          sentence: worded ? problem.detail : `${problem.title}. ${problem.detail}`,
        };
      }
    },
    [store],
  );

  return { offer, remove, add };
}
