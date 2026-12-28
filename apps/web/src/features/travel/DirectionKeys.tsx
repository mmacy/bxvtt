import { useGameMode, useShownMode, useTextContext } from '@/app';
import { DIRECTION_KEYS, hexDirectionLabel, type HexDirection } from '@/hexmap';
import { useDirection } from './direction';
import { closedText } from './moves';
import { useTravelKey } from './useTravelKey';

const DIRECTIONS = Object.keys(DIRECTION_KEYS) as HexDirection[];

function DirectionKey({ direction }: { direction: HexDirection }) {
  const ctx = useTextContext();
  const { moves, choose } = useDirection();
  const move = moves.find((candidate) => candidate.direction === direction);
  useTravelKey({
    id: `travel.direction.${direction}`,
    label: hexDirectionLabel(direction),
    icon: 'footprints',
    keys: DIRECTION_KEYS[direction],
    keywords: ['direction', 'march'],
    reason: move === undefined || move.open ? null : closedText(move, ctx),
    answers: true,
    run: () => choose(direction),
  });
  return null;
}

/**
 * The six direction keys, which lie around the 5 of a number pad, and the same six in the command palette. They work
 * anywhere on the play screen while the party travels, and in nothing else: a fight has other uses for the digits, also
 * while its last round plays.
 */
export function DirectionKeys() {
  const shown = useShownMode();
  const mode = useGameMode();
  if (shown !== 'traveling' || mode !== 'traveling') return null;
  return DIRECTIONS.map((direction) => <DirectionKey key={direction} direction={direction} />);
}
