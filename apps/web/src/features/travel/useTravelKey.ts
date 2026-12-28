import { useAction, useShortcut } from '@/app';
import type { IconName } from '@/ui';

/** An act of the party on the map of the country. */
export interface TravelKey {
  id: string;
  label: string;
  icon: IconName;
  /** Its key, or nothing for an act that only the palette has. */
  keys?: string | undefined;
  keywords?: string[];
  /** Why it's off, or `null`. */
  reason?: string | null;
  /** Whether the key says the reason itself, so it works while the act is off. */
  answers?: boolean;
  run: () => void;
}

/**
 * Gives an act its key and its entry in the command palette, so the palette and the list of shortcuts have the same acts
 * with the same reasons. The key waits while anything is open over the map.
 */
export function useTravelKey({
  id,
  label,
  icon,
  keys,
  keywords,
  reason = null,
  answers = false,
  run,
}: TravelKey): void {
  const definition = { id, label, group: 'Travel', run };
  useShortcut({
    ...definition,
    keys: keys ?? '',
    enabled: keys !== undefined && (reason === null || answers),
    disabledReason: keys === undefined ? null : reason,
    onPage: true,
  });
  useAction({
    ...definition,
    icon,
    ...(keys !== undefined && { shortcut: keys }),
    ...(keywords !== undefined && { keywords }),
    disabled: reason !== null,
    disabledReason: reason,
  });
}
