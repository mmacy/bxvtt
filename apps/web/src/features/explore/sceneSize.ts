/**
 * How tall the scene panel gets. The panel measures the map's stage and works every size out here, so the code that
 * decides whether "Show more" shows and the CSS that caps the panel read the same number.
 */
import { breakpoints } from '@/ui';

/** The size of the map's stage, in CSS pixels. */
export interface StageSize {
  width: number;
  height: number;
}

/** The share of the stage's height that a normal panel may take, on a wide stage and on a compact one. */
const NORMAL_SHARE = { wide: 0.7, compact: 0.5 } as const;

/** Whether a stage this wide uses the compact map controls: it is narrower than `breakpoints.stageCompact`. */
export function isStageCompact(width: number): boolean {
  return width < breakpoints.stageCompact;
}

/**
 * The tallest a panel gets before "Show more", in px: 70% of the stage's height, or 50% on a compact stage, where
 * the panel would otherwise cover the party.
 */
export function sceneMaxHeight(stage: StageSize): number {
  return stage.height * (isStageCompact(stage.width) ? NORMAL_SHARE.compact : NORMAL_SHARE.wide);
}

/** The window's size, which stands in for the stage until the panel has measured it. */
export function windowStage(): StageSize {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Whether two stage sizes are the same, so a measure that finds no change changes no state. */
export function sameStage(a: StageSize | null, b: StageSize | null): boolean {
  return a === b || (a !== null && b !== null && a.width === b.width && a.height === b.height);
}
