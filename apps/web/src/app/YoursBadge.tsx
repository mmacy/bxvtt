/** The one mark for the viewer's own characters, the same on every screen. */
import { Badge } from '@/ui';

/** The **Yours** badge, for a character whose seat the viewer holds. Decide with `useIsYours`. */
export function YoursBadge({ className }: { className?: string }) {
  return (
    <Badge tone="neutral" appearance="outline" {...(className === undefined ? {} : { className })}>
      Yours
    </Badge>
  );
}
