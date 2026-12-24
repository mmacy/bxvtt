import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../lib/cx';
import { Avatar } from './Avatar';
import { Button } from './Button';
import type { BannerAnnounce } from './Feedback';
import { ariaKeyShortcuts, Kbd } from './Kbd';
import { Card } from './Surfaces';
import styles from './AskCard.module.css';

export interface AskPerson {
  id: string;
  name: string;
  /** The person's color, as `Avatar` takes it. */
  color?: string;
}

export interface AskAnswer {
  /** The button's text, such as "Agree" or "Keep playing". */
  label: string;
  onClick: () => void;
}

export interface AskCardProps {
  /**
   * The question in one sentence, such as "Ana wants to restore “The crypt”, saved at Day 1, 14:20." For the person who
   * asked, it is the wait, such as "Waiting for Ben and Cy to agree."
   */
  children: ReactNode;
  /** A second line that helps the person decide. A screen reader hears it with the question. */
  detail?: ReactNode;
  /** Who asks. The avatar has no accessible name, so the question names them. */
  asker?: Omit<AskPerson, 'id'>;
  /** The icon in the avatar's place when nobody present is asking, such as for someone in another browser. */
  icon?: IconName;
  /**
   * The buttons: two for a person who is asked, one for the person who asked (**Cancel**), and none once this person
   * has answered. Neither is primary, because the card favors neither answer.
   */
  answers?: readonly [] | readonly [AskAnswer] | readonly [AskAnswer, AskAnswer];
  /** The answer that is on its way to the server: 0 for the first button, 1 for the second. The other one waits. */
  sending?: 0 | 1 | null;
  /** Who has answered or who hasn't, such as "Waiting for Cy to agree." A screen reader hears each change. */
  progress?: ReactNode;
  /** The people that `progress` is about. Their avatars go before the line. */
  people?: readonly AskPerson[];
  /**
   * How a screen reader learns of the question when the card appears. Defaults to `alert`, because a question ends by
   * itself after a time. Pass `status` to the person who asked, who then hears each change to the wait.
   */
  announce?: BannerAnnounce;
  /** The key that moves focus to the first button, as `Kbd` shows it. The card shows it while it has a button. */
  shortcut?: string | string[];
  /**
   * Whether each answer's accessible name is its label and then the question, such as "Talk. Ana wants Osric to talk to the
   * goblins.", for a card beside which the page can have a button of the same label. It needs a question of plain text.
   */
  namesQuestion?: boolean;
  className?: string;
}

/**
 * A question to everyone present, over the stage: restoring a save, or a friend who wants to come back. It isn't a
 * dialog: play goes on around it, and it never takes focus when it appears. When a person's answer takes the buttons
 * away, focus goes to the card, so the next Tab starts there.
 */
export function AskCard({
  children,
  detail,
  asker,
  icon,
  answers = [],
  sending = null,
  progress,
  people = [],
  announce = 'alert',
  shortcut,
  namesQuestion = false,
  className,
}: AskCardProps) {
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  const answered = useRef(false);
  const count = answers.length;
  useLayoutEffect(() => {
    if (!answered.current) return;
    answered.current = false;
    if (document.activeElement === document.body) card.current?.focus();
  }, [count]);
  return (
    <Card
      ref={card}
      role="group"
      aria-labelledby={`${id}-question`}
      aria-describedby={detail ? `${id}-detail` : undefined}
      tabIndex={-1}
      className={cx(styles.ask, className)}
    >
      {asker ? (
        <Avatar name={asker.name} color={asker.color} size="sm" decorative />
      ) : (
        icon && <Icon name={icon} size={20} className={styles.icon} />
      )}
      <div className={styles.body}>
        <div className={styles.text} role={announce === 'none' ? undefined : announce}>
          <p id={`${id}-question`} className={styles.question}>
            {children}
          </p>
          {detail && (
            <p id={`${id}-detail`} className={styles.detail}>
              {detail}
            </p>
          )}
        </div>
        <div className={cx(styles.progress, !progress && styles.empty)} role="status">
          {progress && (
            <>
              {people.length > 0 && (
                <span className={styles.people} aria-hidden="true">
                  {people.map((person) => (
                    <Avatar key={person.id} name={person.name} color={person.color} size="xs" decorative />
                  ))}
                </span>
              )}
              <span>{progress}</span>
            </>
          )}
        </div>
        {answers.length > 0 && (
          <div className={styles.answers} data-ask-answers="">
            {answers.map((answer, index) => (
              <Button
                key={index}
                size="sm"
                aria-keyshortcuts={
                  index === 0 && shortcut !== undefined ? ariaKeyShortcuts(shortcut) : undefined
                }
                aria-label={
                  namesQuestion && typeof children === 'string' ? `${answer.label}. ${children}` : undefined
                }
                loading={sending === index}
                disabled={sending !== null && sending !== index}
                onClick={() => {
                  answered.current = true;
                  answer.onClick();
                }}
              >
                {answer.label}
              </Button>
            ))}
          </div>
        )}
      </div>
      {shortcut !== undefined && answers.length > 0 && <Kbd keys={shortcut} decorative />}
    </Card>
  );
}
