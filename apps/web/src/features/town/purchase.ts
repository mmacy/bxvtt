/** Sending purchases and keeping what each one changed. */
import { describeEvents, formatGold } from '@bxvtt/shared/text';
import type { MemberView, Rejection } from '@bxvtt/shared/bxapi';
import { useCallback, useState } from 'react';
import { useNoReferee, useParty, useSendCommand, useTableStoreApi, useTextContext } from '@/app';
import { cartLines, purchaseItemIds } from './cartLines';
import type { ShopItem } from './equipment';
import { COIN_KEYS } from './exchange';
import { readPurse, type Purse } from './inventory';
import { useTownUi } from './townUi';

/** What one purchase did, kept so the page can show what changed. */
export interface PurchaseReport {
  id: number;
  memberId: string;
  memberName: string;
  /** The sentences that describe the purchase. */
  lines: string[];
  /** What the buyer carried in coins before the purchase and after it, whatever anyone buys later. */
  purseBefore: Purse;
  purseAfter: Purse;
  /** The items bought, one entry for each kind. */
  bought: Array<{ id: string; name: string; itemType: string; lots: number }>;
}

/** A purchase that bxapi refused or that failed to send. */
export interface PurchaseProblem {
  memberId: string;
  memberName: string;
  /** Why the purchase didn't happen. */
  message: string;
  /** Why bxapi refused the purchase. Empty when it never reached bxapi. */
  rejections: readonly Rejection[];
  /** What each member carried in coins when the purchase failed, because the whole party pays. */
  purses: Readonly<Record<string, Purse>>;
}

/** What the purchase cost, in gold pieces, when bxapi refused it because the party lacks the coins, or else `null`. */
export function lackedGold(problem: Pick<PurchaseProblem, 'rejections'>): number | null {
  const cost = problem.rejections.find((entry) => entry.code === 'items.purchase.insufficient_funds')?.params
    ?.cost_gp;
  return typeof cost === 'number' ? cost : null;
}

/** What each member of a party carries in coins, by member ID. */
const pursesOf = (party: readonly MemberView[]): Record<string, Purse> =>
  Object.fromEntries(party.map((member) => [member.id, readPurse(member)]));

/** Whether a refusal for lack of coins still stands. Once anyone's coins change, the next try can end differently. */
function stands(problem: PurchaseProblem, party: readonly MemberView[]): boolean {
  if (lackedGold(problem) === null) return true;
  const purses = pursesOf(party);
  const ids = new Set([...Object.keys(purses), ...Object.keys(problem.purses)]);
  return [...ids].every((id) =>
    COIN_KEYS.every((key) => (purses[id]?.[key] ?? 0) === (problem.purses[id]?.[key] ?? 0)),
  );
}

let nextReportId = 1;
const PAUSE_MS = 300;

/**
 * Buys what is in members' carts.
 *
 * @param items - The catalog, to name and price what is in each cart.
 * @returns `buy(memberIds)` to buy for one or more members in turn, the reports, the problems, and `pending`.
 */
export function usePurchase(items: readonly ShopItem[]) {
  const party = useParty();
  const noReferee = useNoReferee();
  const store = useTableStoreApi();
  const ctx = useTextContext();
  const { send, pending } = useSendCommand();
  const [reports, setReports] = useState<PurchaseReport[]>([]);
  const [problems, setProblems] = useState<PurchaseProblem[]>([]);

  const buyFor = useCallback(
    async (memberId: string, firstReport: number): Promise<'stop' | void> => {
      // Each purchase draws on every purse, so one that follows another reads the party as it is by then.
      const partyNow = (): readonly MemberView[] => store.getState().game?.view.party ?? [];
      const member = partyNow().find((candidate) => candidate.id === memberId);
      if (member === undefined) return;
      const state = useTownUi.getState();
      const lines = cartLines(state.carts[member.id] ?? {}, items);
      if (lines.length === 0) return;
      const purseBefore = readPurse(member);
      const result = await send(
        { command_type: 'purchase_equipment', character_id: member.id, item_ids: purchaseItemIds(lines) },
        { display: 'inline' },
      );
      if (result.status === 'accepted') {
        const after = result.result.game.view.party.find((candidate) => candidate.id === member.id);
        const sentences = describeEvents(result.result.events, ctx, {
          messages: result.result.messages,
          only: 'player',
        }).map((line) => line.text);
        // Keep anything added while a friend considered the price.
        const current = useTownUi.getState();
        if (current.sessionId !== state.sessionId) return 'stop';
        const cart = current.carts[member.id];
        if (!noReferee || cart === state.carts[member.id]) current.clearCart(member.id);
        else {
          for (const { item, lots } of lines) {
            const id = item.summary.id;
            current.setLots(member.id, id, (cart?.[id] ?? 0) - lots);
          }
        }
        setReports((previous) => [
          {
            id: nextReportId++,
            memberId: member.id,
            memberName: member.name,
            lines: sentences,
            purseBefore,
            purseAfter: after === undefined ? purseBefore : readPurse(after),
            bought: lines.map((line) => ({
              id: line.item.summary.id,
              name: line.item.summary.name,
              itemType: line.item.summary.item_type,
              lots: line.lots,
            })),
          },
          ...previous.filter((report) => report.memberId !== member.id),
        ]);
      } else {
        // A receipt from before this try would read as this purchase's, whoever it is for.
        setReports((previous) => previous.filter((report) => report.id >= firstReport));
        if (result.message === null) return noReferee ? 'stop' : undefined;
        const { message } = result;
        const rejections = result.status === 'refused' ? result.rejections : [];
        const lacked = lackedGold({ rejections });
        setProblems((previous) => [
          ...previous.filter((problem) => problem.memberId !== member.id),
          {
            memberId: member.id,
            memberName: member.name,
            message: lacked === null ? message : `The party doesn't have ${formatGold(lacked)}.`,
            rejections,
            purses: pursesOf(partyNow()),
          },
        ]);
      }
    },
    [items, send, ctx, store, noReferee],
  );

  const buy = useCallback(
    async (memberIds: readonly string[]): Promise<void> => {
      // A refusal is about the last try, so it goes with the next one, whoever buys.
      setProblems([]);
      const firstReport = nextReportId;
      const { carts } = useTownUi.getState();
      for (const [index, id] of memberIds.entries()) {
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
        if (noReferee && useTownUi.getState().carts[id] !== carts[id]) continue;
        if ((await buyFor(id, firstReport)) === 'stop') break;
      }
    },
    [buyFor, noReferee],
  );

  const dismiss = useCallback((memberId: string) => {
    setReports((previous) => previous.filter((report) => report.memberId !== memberId));
  }, []);
  const clearProblem = useCallback((memberId: string) => {
    setProblems((previous) => previous.filter((problem) => problem.memberId !== memberId));
  }, []);
  /** Clears every refusal but one member's, for a viewer who turns to that member. */
  const keepProblem = useCallback((memberId: string) => {
    setProblems((previous) => previous.filter((problem) => problem.memberId === memberId));
  }, []);

  return {
    buy,
    pending,
    reports,
    problems: problems.filter((problem) => stands(problem, party)),
    dismiss,
    clearProblem,
    keepProblem,
  };
}
