import { CountryMap } from '@/features/referee/wilderness/RefereeMap';
import { useEffect, useRef } from 'react';
import { useShownGame } from '@/app';

import styles from './travel.module.css';

/** The party's map of the country for reading, with no order on it, for a dialog in town or underground. */
export function ChartMap() {
  const { view } = useShownGame();
  const box = useRef<HTMLDivElement>(null);
  const travel = view?.travel;
  // The map's code can come after the dialog has opened and put the focus on its button.
  useEffect(() => {
    const dialog = box.current?.closest('[role="dialog"]');
    if (dialog?.contains(document.activeElement))
      box.current?.querySelector('canvas')?.focus({ preventScroll: true });
  }, []);
  if (travel == null) return null;
  return (
    <div ref={box} className={styles.chart}>
      <CountryMap
        // The dialog's title is the map's name.
        untitled
        chart={travel.chart}
        at={travel.at}
        crossedPercent={travel.crossed_percent}
        daytime={view?.daytime !== false}
      />
    </div>
  );
}
