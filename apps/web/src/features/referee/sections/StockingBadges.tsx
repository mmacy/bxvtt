/**
 * A rolled room's stocking in the referee's key: the badges for a special room, the lair, and a hidden room.
 */
import type { StockingRoom } from '@bxvtt/shared/protocol';
import { Badge, type BadgeTone } from '@/ui';

/** A badge in a room's row: its word and its tone. */
export interface RowBadge {
  label: string;
  tone: BadgeTone;
}

/** The badges a room's stocking adds to its row, after its other badges. */
export function stockingBadges(room: StockingRoom | null): RowBadge[] {
  if (room === null) return [];
  return [
    ...(room.contents === 'special' ? [{ label: 'Special', tone: 'info' as const }] : []),
    ...(room.contents === 'lair' ? [{ label: 'Lair', tone: 'referee' as const }] : []),
    ...(room.hidden ? [{ label: 'Hidden', tone: 'referee' as const }] : []),
  ];
}

/** A room's stocking badges, after its other badges. */
export function StockingBadges({ room }: { room: StockingRoom | null }) {
  return stockingBadges(room).map((badge) => (
    <Badge key={badge.label} tone={badge.tone}>
      {badge.label}
    </Badge>
  ));
}
