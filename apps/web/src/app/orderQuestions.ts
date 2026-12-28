/** The questions to friends about an order, in a game with no referee: which are open, and how to ask one. */
import type { AskedOrder, OrderQuestion } from '@bxvtt/shared/protocol';
import { useCallback } from 'react';
import { askFriend } from './commands';
import { useChosenGame } from './orders';
import { useTableStore, useTableStoreApi } from './table/context';

/**
 * The open questions between this person and their friends.
 *
 * @returns `toAnswer`, the oldest question that waits for this person's answer, and `asked`, the one that this person
 *   asked. Each is `null` when there is none.
 */
export function useOrderQuestions(): { toAnswer: OrderQuestion | null; asked: OrderQuestion | null } {
  const questions = useTableStore((s) => s.orderQuestions);
  const me = useTableStore((s) => s.user?.id ?? null);
  return {
    toAnswer: questions.find((question) => question.player_id === me) ?? null,
    asked: questions.find((question) => question.user_id === me) ?? null,
  };
}

/** Asks a friend for an order to a member they play. `friendToAsk` says whom to ask. */
export function useAskFriend(): (order: AskedOrder) => Promise<void> {
  const store = useTableStoreApi();
  const chosenIn = useChosenGame();
  return useCallback((order: AskedOrder) => askFriend(store, chosenIn, order), [store, chosenIn]);
}
