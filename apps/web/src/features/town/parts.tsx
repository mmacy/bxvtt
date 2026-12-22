/** Small pieces that several parts of the town share: member choosers and place headings. */
import type { MemberView } from '@bxvtt/shared/bxapi';
import {
  Fragment,
  useCallback,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from 'react';
import { PersonToken, REFEREE_RING, YoursBadge, shortClassLine, tokenClass, useIsYours } from '@/app';
import { Icon, TokenPortrait, Tooltip, cx, type IconName, type TokenSize } from '@/ui';
import { memberStatus } from './members';
import styles from './parts.module.css';

export interface MemberChooserProps {
  members: readonly MemberView[];
  value: string | null;
  onChange: (memberId: string) => void;
  /** The group's accessible name, such as "Shopping for". */
  label: string;
  /** Extra content under each member's name, such as a purse. */
  meta?: (member: MemberView) => ReactNode;
  /** A badge or count on the trailing edge of each button. */
  badge?: (member: MemberView) => ReactNode;
  /**
   * The words after the name in the button's accessible name, such as "7 of 10 hp, hurt", so it reads "Brenna,
   * 7 of 10 hp, hurt". Include the text of `meta` and `badge`.
   */
  description?: (member: MemberView) => string;
  /**
   * Why a member can't be chosen, or `null` when they can. The button stays in the tab order, and hovering over it,
   * focusing it, or pressing it shows the reason.
   */
  disabledReason?: (member: MemberView) => string | null;
  /** Pass `false` to leave out the **Yours** badge, such as where the viewer can choose only their own members. */
  markYours?: boolean;
  className?: string;
}

/** Wraps a button that can't be chosen in its reason. A press shows the reason, which is how a touch user reads it. */
function WithReason({
  id,
  reason,
  children,
}: {
  id: string;
  reason: string;
  children: (reveal: () => void) => ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip content={reason} describe={false} open={open} onOpenChange={setOpen}>
        {children(() => setOpen(true))}
      </Tooltip>
      <span id={id} hidden>
        {reason}
      </span>
    </>
  );
}

/**
 * A row of buttons that picks one member. Each button shows the member's token and name, with the **Yours** badge
 * on the viewer's own members by default, and `aria-pressed` marks the chosen one.
 */
export function MemberChooser({
  members,
  value,
  onChange,
  label,
  meta,
  badge,
  description,
  disabledReason,
  markYours = true,
  className,
}: MemberChooserProps) {
  const isYours = useIsYours();
  const baseId = useId();
  return (
    <div role="group" aria-label={label} className={cx(styles.chooser, className)}>
      {members.map((member) => {
        const status = memberStatus(member);
        const yours = markYours && isYours(member.id);
        const reason = disabledReason?.(member) ?? null;
        const reasonId = `${baseId}-${member.id}`;
        const button = (reveal?: () => void) => (
          <button
            type="button"
            className={cx(styles.choice, value === member.id && styles.chosen)}
            aria-pressed={value === member.id}
            aria-label={`${member.name}, ${yours ? 'yours, ' : ''}${description ? description(member) : status.dead ? 'dead' : shortClassLine(member)}`}
            aria-disabled={reason !== null || undefined}
            aria-describedby={reason === null ? undefined : reasonId}
            onClick={reveal ?? (() => onChange(member.id))}
          >
            <PersonToken id={member.id} size={32} />
            <span className={styles.choiceText}>
              <span className={styles.choiceNameLine}>
                <span className={styles.choiceName}>{member.name}</span>
                {yours && (
                  <>
                    {' '}
                    <YoursBadge />
                  </>
                )}
              </span>{' '}
              <span className={styles.choiceMeta}>
                {meta ? meta(member) : status.dead ? 'Dead' : shortClassLine(member)}
              </span>
            </span>{' '}
            {badge?.(member)}
          </button>
        );
        return reason === null ? (
          <Fragment key={member.id}>{button()}</Fragment>
        ) : (
          <WithReason key={member.id} id={reasonId} reason={reason}>
            {button}
          </WithReason>
        );
      })}
    </div>
  );
}

/**
 * The heading of a part of town: an emblem, the place's name in the display face, and one line about it. The
 * name takes focus from script, so `TownStage` can move focus to it when the page opens.
 */
export function PlaceHeader({
  icon,
  title,
  lead,
  dense = false,
}: {
  icon: IconName;
  title: string;
  lead: string;
  /** A smaller heading without the lead line, for pages that need the room. */
  dense?: boolean;
}) {
  return (
    <header className={cx(styles.place, dense && styles.dense)}>
      <span className={styles.emblem}>
        <Icon name={icon} size={dense ? 20 : 24} />
      </span>
      <div>
        <h2 className={styles.placeTitle} tabIndex={-1}>
          {title}
        </h2>
        {dense ? <span className="visually-hidden">{lead}</span> : <p className={styles.placeLead}>{lead}</p>}
      </div>
    </header>
  );
}

/** The token of someone who isn't in the party: a person for hire, or a retainer who has quit. */
export function OutsiderToken({
  person,
  size = 40,
  faded = false,
}: {
  person: { name: string; class_id: string | null };
  size?: TokenSize;
  /** Takes the color out of the token, for someone who left in anger. */
  faded?: boolean;
}) {
  return (
    <TokenPortrait
      name={person.name}
      characterClass={tokenClass(person.class_id)}
      color={REFEREE_RING}
      size={size}
      showInitials={false}
      decorative
      {...(faded ? { className: styles.faded } : {})}
    />
  );
}

/**
 * A panel's heading, for focus that has nowhere better to go.
 *
 * @returns A ref for an element around the panel, and a ref to the heading that a dialog takes as `returnFocus`.
 */
export function usePanelHeading(): [RefCallback<HTMLElement>, RefObject<HTMLElement | null>] {
  const heading = useRef<HTMLElement | null>(null);
  const wrapper = useCallback((element: HTMLElement | null) => {
    heading.current = element?.querySelector('h2') ?? null;
    if (heading.current !== null) heading.current.tabIndex = -1;
  }, []);
  return [wrapper, heading];
}
