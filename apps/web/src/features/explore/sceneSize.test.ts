import { describe, expect, it } from 'vitest';
import { breakpoints } from '@/ui';
import { isStageCompact, sameStage, sceneMaxHeight } from './sceneSize';

describe('the scene panel’s size', () => {
  it('is compact below the stage breakpoint, and not at it', () => {
    expect(isStageCompact(breakpoints.stageCompact - 1)).toBe(true);
    expect(isStageCompact(breakpoints.stageCompact)).toBe(false);
    expect(isStageCompact(338)).toBe(true);
  });

  it('caps a normal panel at half the stage on a compact one and 70% on a wide one', () => {
    // A phone: the stage is 338 by 747 px, and the panel is at most 374 px tall (mockup 02).
    expect(sceneMaxHeight({ width: 338, height: 747 })).toBeCloseTo(373.5);
    // 760 px: the stage is 708 by 803 px, and the panel stops at 402 px.
    expect(sceneMaxHeight({ width: 708, height: 803 })).toBeCloseTo(401.5);
    // 1440 px: the stage is 1007 by 803 px, and the panel is at most 562 px tall.
    expect(sceneMaxHeight({ width: 1007, height: 803 })).toBeCloseTo(562.1);
  });

  it('compares stage sizes', () => {
    expect(sameStage(null, null)).toBe(true);
    expect(sameStage({ width: 1, height: 2 }, { width: 1, height: 2 })).toBe(true);
    expect(sameStage({ width: 1, height: 2 }, { width: 1, height: 3 })).toBe(false);
    expect(sameStage(null, { width: 1, height: 2 })).toBe(false);
  });
});
