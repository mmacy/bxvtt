import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../lib/cx';
import { Button, type ButtonProps } from './Button';
import { Card } from './Surfaces';
import styles from './ChoiceCard.module.css';

export interface ChoiceCardProps extends Pick<ButtonProps, 'loading' | 'disabled' | 'disabledReason'> {
  /** The choice's name, on its button, such as "Roll a party". */
  title: string;
  icon: IconName;
  /** An icon on the button too, for the choice that acts at once. */
  buttonIcon?: IconName;
  /** One sentence, for a title that doesn't say what the choice does. The button has it as its description. */
  children?: ReactNode;
  /** A sentence about this choice now, such as the level of the characters. The button has it as its description too. */
  note?: ReactNode;
  /** A field that the choice reads, such as a `Field` with a `NumberInput` for the number of characters. */
  control?: ReactNode;
  /** Makes the button the primary one. Pass it to one choice at most. */
  primary?: boolean;
  onClick: () => void;
  className?: string;
}

/** One of a few large choices side by side, such as the three ways to fill a party. The button is its title. */
export function ChoiceCard({
  title,
  icon,
  buttonIcon,
  children,
  note,
  control,
  primary = false,
  loading,
  disabled,
  disabledReason,
  onClick,
  className,
}: ChoiceCardProps) {
  const id = useId();
  const described = Boolean(children) || Boolean(note);
  return (
    <Card padding="none" className={cx(styles.choice, className)}>
      <Icon name={icon} size={24} className={styles.icon} />
      {described && (
        <div id={id} className={styles.text}>
          {children && <p>{children}</p>}
          {note && <p>{note}</p>}
        </div>
      )}
      {control}
      <Button
        variant={primary ? 'primary' : 'secondary'}
        icon={buttonIcon}
        loading={loading}
        disabled={disabled}
        disabledReason={disabledReason}
        aria-describedby={described ? id : undefined}
        className={styles.button}
        onClick={onClick}
      >
        {title}
      </Button>
    </Card>
  );
}
