/**
 * The phone battle view: below the phone breakpoint, a battle and the summary that follows it fill the stage
 * instead of floating over the map. **Map** hides the view to show the map, and **Back to the battle** returns.
 */
import { partyMovesAbout } from '@bxvtt/shared/protocol';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useCombatStage } from '@/app';
import { breakpoints, Button, useMediaQuery } from '@/ui';
import { useCombatUi } from './state';

function subscribeResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/** The window's width in CSS pixels, which changes when the window resizes or a phone rotates. */
export function useViewportWidth(): number {
  return useSyncExternalStore(
    subscribeResize,
    () => window.innerWidth,
    () => 0,
  );
}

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
  // The board is the map during a battle on the grid, so it has no Map button and no tool rail.
  if (mode === 'tactical') return true;
  if (mode === 'battle') return !mapShown;
  return aftermath !== null && partyMovesAbout(mode);
}

/** Whether the player hid the phone battle view to look at the map. */
export function useBattleMapShown(): boolean {
  return useCombatUi((s) => s.mapShown);
}

/**
 * Whether the battle board, in a battle that has it, shows its rows and its footer: on a phone unless the player looks
 * at the map, and at wider widths unless the board is collapsed.
 */
export function useBoardOpen(): boolean {
  const phone = usePhoneWidth();
  const mapShown = useCombatUi((s) => s.mapShown);
  const collapsed = useCombatUi((s) => s.collapsed);
  return phone ? !mapShown : !collapsed;
}

/**
 * The button that brings the phone battle view back while the player looks at the map. It takes focus when it
 * appears, because **Map**, which had it, is now hidden.
 */
export function BackToBattle() {
  const setMapShown = useCombatUi((s) => s.setMapShown);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus();
  }, []);
  const beatOf = useCombatUi((s) => s.beatOf);
  const playing = useCombatUi((s) => s.playing);
  return (
    <Button
      ref={button}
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
