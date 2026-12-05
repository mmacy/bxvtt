/**
 * A rolled room's stocking in the referee's key: the badges for a special room, the lair, and a hidden room.
 */
import type { StockingRoom } from '@bxvtt/shared/protocol';
import { Badge } from '@/ui';

/** The words a room's stocking adds to its row and to the search: its badges and its example trap. */
export function stockingWords(room: StockingRoom | null): string[] {
  if (room === null) return [];
  return [
    ...(room.contents === 'special' ? ['Special'] : []),
    ...(room.contents === 'lair' ? ['Lair'] : []),
    ...(room.hidden ? ['Hidden'] : []),
    ...(room.trap_example === null ? [] : [room.trap_example.name]),
  ];
}

/** A room's stocking badges, after its other badges. */
export function StockingBadges({ room }: { room: StockingRoom | null }) {
  if (room === null) return null;
  return (
    <>
      {room.contents === 'special' && <Badge tone="referee">Special</Badge>}
      {room.contents === 'lair' && <Badge tone="referee">Lair</Badge>}
      {room.hidden && <Badge tone="referee">Hidden</Badge>}
    </>
  );
}
