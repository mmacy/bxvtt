import type { TextContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { roundWaitLine, type OrderGiver, type RoundWait } from './waiting';

const ctx = {
  members: {
    wren: { name: 'Wren' },
    garrick: { name: 'Garrick' },
    oda: { name: 'Oda' },
    pim: { name: 'Pim' },
  },
  monsters: {},
  groups: {},
} as unknown as TextContext;

const giver = (key: string, name: string): OrderGiver => ({
  key,
  name,
  label: key === 'ana' ? 'you' : name,
  color: undefined,
});
const ANA = giver('ana', 'Ana');
const BEN = giver('ben', 'Ben');
const CY = giver('cy', 'Cy');

const WREN = { memberId: 'wren', giver: ANA };
const GARRICK = { memberId: 'garrick', giver: BEN };
const ODA = { memberId: 'oda', giver: BEN };
const PIM = { memberId: 'pim', giver: CY };

const line = (over: Partial<RoundWait>) =>
  roundWaitLine({ waiting: [], userId: 'ana', away: [], longWaits: [], stoodIn: [], ...over }, ctx);

describe('roundWaitLine', () => {
  it('says nothing when everyone has declared', () => {
    expect(line({})).toBeNull();
  });

  it('tells the reader when the round waits only for them', () => {
    expect(line({ waiting: [WREN] })).toBe('Declare for Wren.');
  });

  it('names the one friend it waits for, or each of several', () => {
    expect(line({ waiting: [GARRICK, ODA] })).toBe('Waiting for Ben to declare for Garrick and Oda.');
    expect(line({ waiting: [WREN, GARRICK, PIM] })).toBe(
      'Waiting for you (Wren), Ben (Garrick), and Cy (Pim).',
    );
  });

  it('says that anyone can declare for a friend who is away, or for whom the round has waited long', () => {
    expect(line({ waiting: [WREN, GARRICK, PIM], away: ['ben'] })).toBe(
      'Ben is away, so anyone here can declare for Garrick.',
    );
    expect(line({ waiting: [GARRICK, ODA], longWaits: ['garrick'] })).toBe('Anyone can declare for Garrick.');
  });

  it('tells the player whom a friend declared for, once nothing waits for the player', () => {
    const stoodIn = [{ memberId: 'wren', name: 'Ben' }];
    expect(line({ stoodIn, waiting: [PIM] })).toBe('Ben declared for Wren.');
    expect(line({ stoodIn, waiting: [WREN] })).toBe('Declare for Wren.');
  });
});
