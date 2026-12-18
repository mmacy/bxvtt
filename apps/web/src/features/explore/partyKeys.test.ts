import { describe, expect, it } from 'vitest';
import type { Direction } from '@/map';
import { MAX_WAITING_KEYS, createPartyKeys, turnedFacing, type PartyKeyActions } from './partyKeys';

/** A party that answers each command only when the test says so, and records what was sent. */
function party(start: Direction = 'north') {
  let facing: Direction = start;
  let allowed = true;
  const sent: string[] = [];
  const answers: (() => void)[] = [];
  const answer = (apply: () => void) =>
    new Promise<void>((resolve) => {
      answers.push(() => {
        apply();
        resolve();
      });
    });
  const actions: PartyKeyActions = {
    facing: () => facing,
    canMove: () => allowed,
    canTurn: () => allowed,
    move: (direction, { repeatable }) => {
      sent.push(`move ${direction}${repeatable ? ' (held)' : ''}`);
      return answer(() => {});
    },
    turn: (next, { repeatable }) => {
      sent.push(`turn ${next}${repeatable ? ' (held)' : ''}`);
      return answer(() => {
        facing = next;
      });
    },
  };
  /** Answers the command on its way and lets the next one send. */
  const settle = async () => {
    answers.shift()?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return {
    keys: createPartyKeys(actions),
    sent,
    settle,
    forbid: () => {
      allowed = false;
    },
  };
}

describe('turnedFacing', () => {
  it('turns a quarter turn either way, or around', () => {
    expect(turnedFacing('north', 'left')).toBe('west');
    expect(turnedFacing('west', 'left')).toBe('south');
    expect(turnedFacing('north', 'right')).toBe('east');
    expect(turnedFacing('west', 'right')).toBe('north');
    expect(turnedFacing('east', 'around')).toBe('west');
  });
});

describe('createPartyKeys', () => {
  it('sends fast presses in order, each from the facing the press before it left', async () => {
    const { keys, sent, settle } = party();
    keys.press('right', false);
    keys.press('forward', false);
    keys.press('around', false);
    keys.press('forward', false);
    expect(sent).toEqual(['turn east']);
    await settle();
    expect(sent).toEqual(['turn east', 'move east']);
    await settle();
    await settle();
    await settle();
    expect(sent).toEqual(['turn east', 'move east', 'turn west', 'move west']);
  });

  it('steps again for a held up arrow only while nothing is on its way, and turns once for a held turn key', async () => {
    const { keys, sent, settle } = party();
    keys.press('forward', false);
    keys.press('forward', true);
    keys.press('left', true);
    await settle();
    keys.press('forward', true);
    keys.press('left', true);
    await settle();
    expect(sent).toEqual(['move north', 'move north (held)']);
  });

  it(`keeps at most ${MAX_WAITING_KEYS} presses waiting`, async () => {
    const { keys, sent, settle } = party();
    for (let press = 0; press < MAX_WAITING_KEYS + 3; press += 1) keys.press('forward', false);
    for (let press = 0; press < MAX_WAITING_KEYS + 3; press += 1) await settle();
    expect(sent).toHaveLength(MAX_WAITING_KEYS + 1);
  });

  it('drops the waiting presses once the party can no longer take them, such as when a fight begins', async () => {
    const { keys, sent, settle, forbid } = party();
    keys.press('forward', false);
    keys.press('forward', false);
    keys.press('left', false);
    forbid();
    await settle();
    expect(sent).toEqual(['move north']);
  });
});
