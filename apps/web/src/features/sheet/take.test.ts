import type { Rejection } from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import { takeStanding } from './take';

const able: Rejection = { code: 'exploration.take.source_able', params: {} };
const stone: Rejection = { code: 'exploration.take.source_petrified', params: { character: 'c1' } };
const down: Rejection = { code: 'session.command.member_incapacitated', params: {} };
const order = ['c1', 'c2', 'c3', 'c4'];

describe('takeStanding', () => {
  it('takes from a member whose pairs bxapi accepts, and lists the accepted takers in marching order', () => {
    // c1 is dead. c2 and c3 can act, and c4 is dead too.
    const standing = takeStanding({ c3: [], c2: [], c4: [down] }, order);
    expect(standing).toEqual({ helpless: true, accepted: ['c2', 'c3'], refusal: null });
  });

  it('gives Give, not Take, to a member who can act', () => {
    const standing = takeStanding({ c2: [able], c3: [able], c4: [down] }, order);
    expect(standing).toEqual({ helpless: false, accepted: [], refusal: null });
  });

  it('takes from a member turned to stone, with no taker accepted and the reason bxapi gave', () => {
    const standing = takeStanding({ c2: [stone], c3: [stone], c4: [down] }, order);
    expect(standing).toEqual({ helpless: true, accepted: [], refusal: stone });
  });

  it('offers nothing when the map has no entry, as in a battle or a stored game', () => {
    expect(takeStanding(undefined, order)).toEqual({ helpless: false, accepted: [], refusal: null });
    expect(takeStanding({}, order)).toEqual({ helpless: false, accepted: [], refusal: null });
  });

  it('shows less when every other member is unable to act, because the map can not tell the member apart', () => {
    expect(takeStanding({ c2: [down], c3: [down] }, order).helpless).toBe(false);
  });

  it('never reads a code it does not know as a fact about the member', () => {
    // A newer engine adds a code about the taker, so it reaches every member's entry, the living included.
    const newer: Rejection = { code: 'exploration.take.taker_busy', params: {} };
    expect(takeStanding({ c2: [newer], c3: [newer], c4: [down] }, order)).toEqual({
      helpless: false,
      accepted: [],
      refusal: null,
    });
    // The known facts still read as before when an unknown code sits beside them.
    expect(takeStanding({ c2: [stone], c3: [newer], c4: [down] }, order)).toEqual({
      helpless: true,
      accepted: [],
      refusal: stone,
    });
    expect(takeStanding({ c2: [], c3: [newer], c4: [down] }, order)).toEqual({
      helpless: true,
      accepted: ['c2'],
      refusal: null,
    });
  });
});
