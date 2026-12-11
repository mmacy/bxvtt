import { useId } from 'react';
import { Switch, type SwitchProps } from '@/ui';
import styles from './lobby.module.css';

/**
 * A switch for a rule that may not apply. With a `hint`, the switch is disabled and keeps its value, and the hint
 * sits under it at full contrast as the switch's description, announced once. Without one it is a plain `Switch`.
 */
export function HintedSwitch({
  hint,
  readOnly,
  ...switchProps
}: Omit<SwitchProps, 'aria-describedby' | 'disabled'> & { hint: string | null }) {
  const hintId = useId();
  return (
    <>
      <Switch
        {...switchProps}
        readOnly={readOnly}
        disabled={hint !== null}
        aria-describedby={hint === null ? undefined : hintId}
      />
      {hint !== null && (
        <p id={hintId} className={styles.ruleHint}>
          {hint}
        </p>
      )}
    </>
  );
}
