/**
 * How strongly the map draws the night: the darkness outside the party's light and the light ring. A level lit by
 * daylight draws none of it. When daylight comes or goes on the level shown, the drawing crossfades.
 */

/** How long dawn and dusk take to crossfade on the map, in milliseconds: the kit's `--duration-daylight`. */
export const DAYLIGHT_FADE_MS = 1000;

/** The night drawing's strength, from 0 (daylight) to 1 (the party's light alone), and its crossfade. */
export interface NightFade {
  /** The level and layer it belongs to, so a change of level shows at once. */
  key: string;
  from: number;
  to: number;
  /** When the crossfade began, or `null` when the strength is `to` already. */
  start: number | null;
}

/** The strength a crossfade shows at `now`. */
export function nightFadeValue(fade: NightFade, now: number): number {
  if (fade.start === null) return fade.to;
  const t = Math.min(1, Math.max(0, (now - fade.start) / DAYLIGHT_FADE_MS));
  return t >= 1 ? fade.to : fade.from + (fade.to - fade.from) * t;
}

/**
 * The crossfade after a frame. A daylit level fades to 0, and any other to 1. A change on the same level fades from
 * where the drawing is now. A new level, the first frame, and reduced motion take the new strength at once.
 *
 * @param previous - The crossfade of the last frame, or `null` before the first.
 * @param frame - The level's key, whether it is daylit, whether motion is reduced, and the time.
 */
export function nextNightFade(
  previous: NightFade | null,
  frame: { key: string; daylit: boolean; reducedMotion: boolean; now: number },
): NightFade {
  const target = frame.daylit ? 0 : 1;
  if (previous === null || previous.key !== frame.key || frame.reducedMotion) {
    return { key: frame.key, from: target, to: target, start: null };
  }
  if (previous.to === target) return previous;
  return { key: frame.key, from: nightFadeValue(previous, frame.now), to: target, start: frame.now };
}
