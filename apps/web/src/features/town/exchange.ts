/**
 * The coin exchange in town: what to send, and how to word the engine's answers.
 *
 * The client computes no rate. It sends the coins the player chose and an `into`, and it words the engine's
 * `town.exchange.inexact` refusal from the parameters the engine gives (`remainder_cp`, and `coin` and
 * `exact_amount` for one denomination).
 */
import type { GameEvent, Rejection } from '@bxvtt/shared/protocol';
import { coinName, formatCoins, type Coins } from '@bxvtt/shared/text';
import type { Purse } from './inventory';

/** The coin metals in purse order, highest first. */
export const COIN_KEYS = ['pp', 'gp', 'ep', 'sp', 'cp'] as const;

/** A coin metal: `pp`, `gp`, `ep`, `sp`, or `cp`. */
export type CoinKey = (typeof COIN_KEYS)[number];

/** What an exchange turns the coins into: one metal, or the fewest coins of the same value. */
export type ExchangeInto = CoinKey | 'fewest';

/** The names the dialog and the sheet use for a metal. */
export const COIN_LABELS: Record<CoinKey, string> = {
  pp: 'Platinum',
  gp: 'Gold',
  ep: 'Electrum',
  sp: 'Silver',
  cp: 'Copper',
};

/** The coins of a purse that are above 0, in the shape `exchange_coins` takes. */
export function coinsOf(purse: Purse): Coins {
  const coins: Coins = {};
  for (const key of COIN_KEYS) if (purse[key] > 0) coins[key] = purse[key];
  return coins;
}

/** Whether a pile holds at least one coin. */
export function hasCoins(coins: Coins): boolean {
  return COIN_KEYS.some((key) => (coins[key] ?? 0) > 0);
}

/** The `exchange_coins` command for a member. */
export function exchangeCommand(characterId: string, coins: Coins, into: ExchangeInto) {
  return { command_type: 'exchange_coins', character_id: characterId, coins, into };
}

/** The command that sends every coin a member carries into the fewest coins of the same value. */
export function lightenCommand(characterId: string, purse: Purse) {
  return exchangeCommand(characterId, coinsOf(purse), 'fewest');
}

/**
 * Whether an accepted exchange changed nothing: the `coins_exchanged` event for the member has `given` equal to
 * `received` in every metal.
 *
 * @param events - The events of the accepted command.
 * @param characterId - The member who exchanged.
 */
export function exchangeChangedNothing(events: readonly GameEvent[], characterId: string): boolean {
  const event = events.find(
    (entry) => entry.event_type === 'coins_exchanged' && entry.character_id === characterId,
  );
  if (event?.event_type !== 'coins_exchanged') return false;
  return COIN_KEYS.every((key) => (event.given[key] ?? 0) === (event.received[key] ?? 0));
}

/** A fix the player can take after a refusal. */
export type ExchangeFix =
  /** Exchange this amount of the one metal into the same target. */
  | { kind: 'exact'; coins: Coins; label: string }
  /** Change "Into" to the fewest coins. */
  | { kind: 'fewest'; label: string };

/** How the dialog words an inexact refusal. */
export interface InexactAnswer {
  text: string;
  fix: ExchangeFix | null;
}

function isCoinKey(value: unknown): value is CoinKey {
  return typeof value === 'string' && (COIN_KEYS as readonly string[]).includes(value);
}

/**
 * Words the engine's `town.exchange.inexact` refusal for the coins the player chose.
 *
 * - One metal with an exact amount above 0: the amount that makes a whole number, with a button for it.
 * - One metal with an exact amount of 0: the amount is worth less than one coin of the target.
 * - Several metals: the copper that would be left over, with a button for the fewest coins.
 *
 * @param rejection - A `town.exchange.inexact` rejection.
 * @param given - The coins the player chose, read from the form.
 * @param into - The target the player chose.
 * @returns The sentence and the fix, or `null` when the params don't say enough to word it.
 */
export function inexactAnswer(rejection: Rejection, given: Coins, into: ExchangeInto): InexactAnswer | null {
  if (rejection.code !== 'town.exchange.inexact' || !isCoinKey(into)) return null;
  const params = rejection.params;
  const plural = coinName(into, 2);
  const coin = params.coin;
  const exact = params.exact_amount;
  if (isCoinKey(coin) && typeof exact === 'number') {
    if (exact > 0) {
      const amount = formatCoins({ [coin]: exact });
      return {
        text: `${formatCoins(given)} doesn't make a whole number of ${plural}. ${amount} does.`,
        fix: { kind: 'exact', coins: { [coin]: exact }, label: `Exchange ${amount}` },
      };
    }
    return { text: `${formatCoins(given)} is worth less than one ${coinName(into, 1)}.`, fix: null };
  }
  const left = params.remainder_cp;
  if (typeof left === 'number') {
    return {
      text: `These coins don't make a whole number of ${plural}. ${left} cp would be left over.`,
      fix: { kind: 'fewest', label: 'Use fewest coins' },
    };
  }
  return null;
}
