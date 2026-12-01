/**
 * Small parts the referee's purpose-built forms share: a segmented switch between two forms of one action, and a
 * segmented choice with a visible label beside it.
 */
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
