import { Suspense, type ReactElement } from 'react';
import { lazyPart, usePlayerView } from '@/app';
import { Dialog } from '@/ui';
import styles from './travel.module.css';

const ChartMapPart = lazyPart(() => import('./ChartMap').then((module) => module.ChartMap));

/** What the map takes focus by, so its keys read it from the start. */
const MAP = { selector: 'canvas[data-hex-map]' };

/** The party's map of the country in a dialog, for a party in town or in a dungeon. It takes no order. */
export function ChartDialog({
  open,
  onOpenChange,
  trigger,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: ReactElement;
}) {
  const name = usePlayerView()?.travel?.chart.name;
  if (name === undefined) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      title={name}
      size="lg"
      initialFocus={MAP}
    >
      <Suspense fallback={<div className={styles.chart} />}>
        <ChartMapPart />
      </Suspense>
    </Dialog>
  );
}
