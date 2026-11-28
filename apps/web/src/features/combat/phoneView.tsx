/**
 * The phone battle view: below the phone breakpoint, a battle and the summary that follows it fill the stage
 * instead of floating over the map. **Map** hides the view to show the map, and **Back to the battle** returns.
 */
import { useCombatStage } from '@/app';
import { breakpoints, Button, useMediaQuery } from '@/ui';
import { useCombatUi } from './state';

/** Whether the screen is below the phone breakpoint, where the battle fills the stage. */
export function usePhoneWidth(): boolean {
  return useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
}

/**
 * Whether the phone battle view covers the stage now: during a battle, unless the player chose **Map**, and while
 * the summary of a fight is open.
 *
 * @param mode - The mode the screen shows (`useShownMode`).
 */
export function usePhoneBattleView(mode: string | null): boolean {
  const phone = usePhoneWidth();
  const mapShown = useCombatUi((s) => s.mapShown);
  const aftermath = useCombatStage((s) => s.aftermath);
  if (!phone) return false;
  if (mode === 'battle') return !mapShown;
  return aftermath !== null && (mode === 'exploring' || mode === 'town');
}

/** Whether the player hid the phone battle view to look at the map. */
export function useBattleMapShown(): boolean {
  return useCombatUi((s) => s.mapShown);
}

/** The button that brings the phone battle view back while the player looks at the map. */
export function BackToBattle() {
  const setMapShown = useCombatUi((s) => s.setMapShown);
  const beatOf = useCombatUi((s) => s.beatOf);
  const playing = useCombatUi((s) => s.playing);
  return (
    <Button
      size="md"
      variant="secondary"
      icon="battle"
      aria-label={
        playing && beatOf
          ? `Back to the battle, beat ${beatOf.index} of ${beatOf.total}`
          : 'Back to the battle'
      }
      onClick={() => setMapShown(false)}
    >
      Back to the battle
    </Button>
  );
}
