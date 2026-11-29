import type { GameEvent, Rejection } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { exchangeChangedNothing, inexactAnswer, lightenCommand } from './exchange';

function inexact(params: Rejection['params']): Rejection {
  return { code: 'town.exchange.inexact', params };
}

describe('inexactAnswer', () => {
  it('offers the exact amount of one coin', () => {
    const answer = inexactAnswer(
      inexact({ character: 'character-0001', into: 'pp', remainder_cp: 300, coin: 'gp', exact_amount: 10 }),
      { gp: 13 },
      'pp',
    );
    expect(answer).toEqual({
      text: "13 gp doesn't make a whole number of platinum pieces. 10 gp does.",
      fix: { kind: 'exact', coins: { gp: 10 }, label: 'Exchange 10 gp' },
    });
  });

  it('says the coins are worth less than one coin of the target, with no button', () => {
    const answer = inexactAnswer(
      inexact({ character: 'character-0001', into: 'pp', remainder_cp: 400, coin: 'gp', exact_amount: 0 }),
      { gp: 4 },
      'pp',
    );
    expect(answer).toEqual({ text: '4 gp is worth less than one platinum piece.', fix: null });
  });

  it('states what would be left over for several coins, and offers the fewest coins', () => {
    const answer = inexactAnswer(
      inexact({ character: 'character-0001', into: 'pp', remainder_cp: 170 }),
      { gp: 1903, sp: 887 },
      'pp',
    );
    expect(answer).toEqual({
      text: "These coins don't make a whole number of platinum pieces. 170 cp would be left over.",
      fix: { kind: 'fewest', label: 'Use fewest coins' },
    });
  });

  it('never prints a character ID', () => {
    const answer = inexactAnswer(
      inexact({ character: 'character-0001', into: 'sp', remainder_cp: 5, coin: 'cp', exact_amount: 10 }),
      { cp: 15 },
      'sp',
    );
    expect(JSON.stringify(answer)).not.toContain('character-');
  });

  it('says nothing for another code or for params it cannot read', () => {
    expect(
      inexactAnswer({ code: 'items.coins.insufficient', params: { coin: 'gp' } }, { gp: 1 }, 'pp'),
    ).toBeNull();
    expect(inexactAnswer(inexact({ character: 'character-0001' }), { gp: 1 }, 'pp')).toBeNull();
  });
});

describe('exchangeChangedNothing', () => {
  const event = (given: object, received: object): GameEvent =>
    ({
      event_type: 'coins_exchanged',
      code: 'town.coins.exchanged',
      visibility: 'player',
      character_id: 'character-0001',
      given: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...given },
      received: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...received },
    }) as unknown as GameEvent;

  it('is true when what the member gave is what the member received', () => {
    expect(exchangeChangedNothing([event({ pp: 398 }, { pp: 398 })], 'character-0001')).toBe(true);
  });

  it('is false when any metal differs', () => {
    expect(exchangeChangedNothing([event({ gp: 13 }, { pp: 2, gp: 3 })], 'character-0001')).toBe(false);
  });

  it('is false for another member and for an outcome with no exchange event', () => {
    expect(exchangeChangedNothing([event({ pp: 1 }, { pp: 1 })], 'character-0002')).toBe(false);
    expect(exchangeChangedNothing([], 'character-0001')).toBe(false);
  });
});

describe('lightenCommand', () => {
  it('sends every metal above 0 into the fewest coins', () => {
    expect(lightenCommand('character-0001', { pp: 0, gp: 1922, ep: 0, sp: 887, cp: 0 })).toEqual({
      command_type: 'exchange_coins',
      character_id: 'character-0001',
      coins: { gp: 1922, sp: 887 },
      into: 'fewest',
    });
  });
});
