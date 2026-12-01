import { describe, expect, it } from 'vitest';
import { THEMES } from '../themes';
import { holdBandColor } from './glyphs';

describe('holdBandColor', () => {
  it('draws a hold in the magic colour, and in the door outline on a wizard-locked leaf, in every theme', () => {
    for (const theme of Object.values(THEMES)) {
      expect(holdBandColor({ wizardLocked: false }, theme)).toBe(theme.door.magic);
      expect(holdBandColor({ wizardLocked: true }, theme)).toBe(theme.door.stroke);
      expect(theme.door.stroke).not.toBe(theme.door.magic);
    }
  });
});
