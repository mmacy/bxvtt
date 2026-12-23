import { hasSteppedAway, usePermissionContext } from '@/app';
import { Banner, Button } from '@/ui';
import { useStepAway } from './useStepAway';

/** The bar over the stage of a person who stepped away, until they press **I'm back**. */
export function AwayBar({ className }: { className?: string }) {
  const away = hasSteppedAway(usePermissionContext());
  const { comeBack, busy } = useStepAway();
  if (!away) return null;
  return (
    <Banner
      tone="info"
      icon="pause"
      className={className}
      actions={
        <Button size="sm" variant="primary" loading={busy} onClick={() => void comeBack()}>
          I&apos;m back
        </Button>
      }
    >
      You stepped away, and your friends can give orders for your characters.
    </Banner>
  );
}
