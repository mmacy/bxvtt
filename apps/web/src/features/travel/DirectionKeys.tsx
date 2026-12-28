import { useGameMode, useShortcut, useShownMode } from '@/app';
import { DIRECTION_KEYS, hexDirectionLabel, type HexDirection } from '@/hexmap';
import { useDialogOpen } from '@/ui';
import { useDirection } from './direction';

const DIRECTIONS = Object.keys(DIRECTION_KEYS) as HexDirection[];

function DirectionKey({ direction, enabled }: { direction: HexDirection; enabled: boolean }) {
  const { choose } = useDirection();
  const dialogOpen = useDialogOpen();
  useShortcut({
    id: `travel.direction.${direction}`,
    keys: DIRECTION_KEYS[direction],
    label: hexDirectionLabel(direction),
    group: 'Travel',
    enabled,
    // The list of keys is a dialog too and shows only the shortcuts that are enabled, so this one stays enabled.
    run: () => {
      if (!dialogOpen) choose(direction);
    },
  });
  return null;
}

/**
 * The six direction keys, which lie around the 5 of a number pad. They work anywhere on the play screen while the party
 * travels, and in nothing else: a fight has other uses for the digits, also while its last round plays.
 */
export function DirectionKeys() {
  const shown = useShownMode();
  const mode = useGameMode();
  const enabled = shown === 'traveling' && mode === 'traveling';
  return DIRECTIONS.map((direction) => (
    <DirectionKey key={direction} direction={direction} enabled={enabled} />
  ));
}
