import { cx } from '../lib/cx';
import { Button, type ButtonProps } from './Button';
import { TextInput } from './TextInput';
import styles from './CopyField.module.css';

export interface CopyFieldProps extends Pick<
  ButtonProps,
  'variant' | 'loading' | 'disabled' | 'disabledReason' | 'tooltip'
> {
  /** The text to copy, such as an invite link. It can be empty while `loading`. */
  value: string;
  /** The field's accessible name, such as "Invite link". */
  label: string;
  /** The button's text, such as "Copy link". */
  copyLabel: string;
  /**
   * Called when the person presses the button. Copy the value here and say that it was copied. The field doesn't copy
   * by itself, because a screen may first have something to ask, such as the person's name.
   */
  onCopy: () => void;
  className?: string;
}

/**
 * A link that a person can read and copy, with the button that copies it. The field selects all of its text when it
 * gets focus, so a person can also copy it with the keyboard when the browser refuses the button.
 */
export function CopyField({
  value,
  label,
  copyLabel,
  onCopy,
  variant = 'secondary',
  loading,
  disabled,
  disabledReason,
  tooltip,
  className,
}: CopyFieldProps) {
  return (
    <div className={cx(styles.row, className)}>
      <TextInput
        value={value}
        readOnly
        aria-label={label}
        wrapperClassName={styles.field}
        onFocus={(event) => event.target.select()}
      />
      <Button
        variant={variant}
        icon="copy"
        loading={loading}
        disabled={disabled}
        disabledReason={disabledReason}
        tooltip={tooltip}
        onClick={onCopy}
      >
        {copyLabel}
      </Button>
    </div>
  );
}
