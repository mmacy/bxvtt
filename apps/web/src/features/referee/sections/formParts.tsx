/**
 * Small parts the referee's purpose-built forms share: a segmented switch between two forms of one action, and a
 * segmented choice with a visible label beside it, and the busy states of a row of buttons.
 */
import { useState } from 'react';
import { breakpoints, SegmentedControl, useMediaQuery } from '@/ui';
import styles from '../referee.module.css';

/** A switch between the modes of one action, such as giving or taking coins. */
export function ModeSwitch<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <SegmentedControl
      aria-label={label}
      value={value}
      onValueChange={(next) => onChange(next as T)}
      options={options.map((o) => ({ value: o.value, label: o.label }))}
    />
  );
}

/**
 * A choice between a few values, with its name beside the segments. The segments carry the name too. They stay
 * small on a wide screen and take a thumb's size below the phone breakpoint, as the trap control does.
 */
export function LabelledChoice({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
}) {
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const size = phone ? 'md' : 'sm';
  return (
    <div className={styles.triState}>
      <span className={styles.triLabel}>{label}</span>
      <SegmentedControl
        size={size}
        aria-label={label}
        value={value}
        onValueChange={onChange}
        options={[...options]}
      />
    </div>
  );
}

/**
 * Marks which of a part's buttons runs a command. A button that runs shows as busy and keeps keyboard focus, where a
 * `disabled` button would drop it. The part's other buttons wait with `disabled`.
 *
 * @param busy - Whether the part's commands are running, from `useRefereeCommand`.
 * @returns `press`, which runs a named button's work, and `state`, the button's `loading` and `disabled` props.
 */
export function useButtons(busy: boolean) {
  const [pressed, setPressed] = useState<string | null>(null);
  const press = async (name: string, work: () => Promise<unknown>) => {
    setPressed(name);
    try {
      await work();
    } finally {
      setPressed(null);
    }
  };
  const state = (name: string) => ({ loading: busy && pressed === name, disabled: busy && pressed !== name });
  return { press, state };
}
