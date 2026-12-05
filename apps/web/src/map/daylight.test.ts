import { describe, expect, it } from 'vitest';
import { DAYLIGHT_FADE_MS, nextNightFade, nightFadeValue, type NightFade } from './daylight';

const frame = (daylit: boolean, now: number, key = 'player:bell:1', reducedMotion = false) => ({
  key,
  daylit,
  reducedMotion,
  now,
});

describe('the night drawing at dawn and dusk', () => {
  it('starts at the level’s light at once', () => {
    expect(nightFadeValue(nextNightFade(null, frame(true, 0)), 0)).toBe(0);
    expect(nightFadeValue(nextNightFade(null, frame(false, 0)), 0)).toBe(1);
  });

  it('crossfades over the fade time when dusk falls on the same level', () => {
    let fade: NightFade = nextNightFade(null, frame(true, 0));
    fade = nextNightFade(fade, frame(false, 1000));
    expect(nightFadeValue(fade, 1000)).toBe(0);
    expect(nightFadeValue(fade, 1000 + DAYLIGHT_FADE_MS / 2)).toBeCloseTo(0.5);
    expect(nightFadeValue(fade, 1000 + DAYLIGHT_FADE_MS)).toBe(1);
    // A later frame keeps the same crossfade.
    expect(nextNightFade(fade, frame(false, 1200))).toBe(fade);
  });

  it('turns back from where it is when dawn comes during a dusk', () => {
    let fade = nextNightFade(null, frame(true, 0));
    fade = nextNightFade(fade, frame(false, 0));
    fade = nextNightFade(fade, frame(true, DAYLIGHT_FADE_MS / 4));
    expect(nightFadeValue(fade, DAYLIGHT_FADE_MS / 4)).toBeCloseTo(0.25);
    expect(nightFadeValue(fade, DAYLIGHT_FADE_MS * 2)).toBe(0);
  });

  it('changes at once on another level and with reduced motion', () => {
    const day = nextNightFade(null, frame(true, 0));
    expect(nightFadeValue(nextNightFade(day, frame(false, 10, 'player:bell:2')), 10)).toBe(1);
    expect(nightFadeValue(nextNightFade(day, frame(false, 10, 'player:bell:1', true)), 10)).toBe(1);
  });
});
