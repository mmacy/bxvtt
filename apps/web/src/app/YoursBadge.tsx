/** The one mark for the viewer's own characters, the same on every screen. */
import { Badge } from '@/ui';
import { useAlone } from './table/hooks';

/** The **Yours** badge, for a character whose seat the viewer holds. Decide with `useIsYours`. It draws
 * nothing for a person alone in a game with no referee, because everyone in the party is theirs. */
export function YoursBadge({ className }: { className?: string }) {
  if (useAlone()) return null;
  return (
    <Badge tone="neutral" appearance="outline" {...(className === undefined ? {} : { className })}>
      Yours
    </Badge>
  );
}
