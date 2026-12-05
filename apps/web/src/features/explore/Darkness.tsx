import { useState } from 'react';
import { cx, useKitReducedMotion } from '@/ui';
import styles from './explore.module.css';

interface DarknessProps {
  /** Whether the dark closes in around the party now. */
  dark: boolean;
  /** The party's cell. */
  x: number;
  y: number;
}

/**
 * The darkness around the party on the player's map. It fades in when the dark comes, such as at dusk, and fades
 * out before it goes, such as at dawn, over `--duration-daylight`. A map that opens in the dark draws it at once,
 * and under reduced motion the darkness comes and goes at once.
 */
export function Darkness({ dark, x, y }: DarknessProps) {
  const reduce = useKitReducedMotion();
  const [shown, setShown] = useState(dark);
  const [entering, setEntering] = useState(false);
  // The dark came after the map opened: draw it and fade it in.
  if (dark && !shown) {
    setShown(true);
    setEntering(!reduce);
  }
  // Under reduced motion the darkness goes without a fade, so nothing waits for the fade's end.
  if (!dark && shown && reduce) {
    setShown(false);
    setEntering(false);
  }
  if (!shown) return null;
  return (
    <div
      className={cx(styles.darkness, !dark ? styles.darknessOut : entering && styles.darknessIn)}
      data-overlay="darkness"
      data-wx={x + 0.5}
      data-wy={y + 0.5}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (dark) setEntering(false);
        else {
          setShown(false);
          setEntering(false);
        }
      }}
    />
  );
}
