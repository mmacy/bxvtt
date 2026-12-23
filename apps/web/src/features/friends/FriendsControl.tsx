import type { AwayPerson, Member } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import { useEffect, useRef, useState } from 'react';
import {
  useAlone,
  useAwayPeople,
  useMembers,
  useSeats,
  useTableDetail,
  useTableStore,
  useTableUi,
  useTableUser,
} from '@/app';
import {
  Avatar,
  AvatarStack,
  Badge,
  Button,
  Drawer,
  DropdownMenu,
  IconButton,
  Popover,
  breakpoints,
  useMediaQuery,
} from '@/ui';
import { RemovePersonDialog, removeItem } from './RemovePerson';
import { useStepAway } from './useStepAway';
import { awayFor } from './words';
import styles from './friends.module.css';

/** Where the invite button leaves the top bar, and the people open as a sheet. */
const PHONE_QUERY = `(max-width: ${breakpoints.phone - 1}px)`;

/** How often the time that a person has been away moves on while it shows. */
const TICK_MS = 15_000;

/** The server's time now, as this browser reckons it. It moves on while the component is on the page. */
function useServerNow(): number {
  const offset = useTableStore((s) => s.serverTimeOffsetMs);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now + offset;
}

/** One person in the game: who they are, whether they're away, and the characters they play. */
function Person({
  member,
  away,
  now,
  onRemove,
  onStep,
}: {
  member: Member;
  away: AwayPerson | null;
  now: number;
  /** Asks before the person leaves the game, or `null` for someone who may not remove them. */
  onRemove: (() => void) | null;
  /** The person's own row closes the list when they step away, because the bar across the screen takes over. */
  onStep: () => void;
}) {
  const me = useTableUser()?.id ?? null;
  const seats = useSeats();
  const { stepAway, comeBack, busy } = useStepAway();
  const mine = member.user_id === me;
  const names = seats.filter((seat) => seat.user_id === member.user_id).map((seat) => seat.name);
  const long = away === null ? null : awayFor(away.since, now);
  return (
    <li className={styles.person}>
      <Avatar
        name={member.name}
        color={member.color}
        size="md"
        presence={away === null ? undefined : 'away'}
        decorative
      />
      <div className={styles.grow}>
        <p className={styles.personName}>
          <span className={styles.name}>{member.name}</span>
          {mine && <span className={styles.muted}>You</span>}
          {away !== null && (
            <>
              <Badge tone="warning">Away</Badge>
              {long !== null && <span className={styles.muted}>{long}</span>}
            </>
          )}
        </p>
        <p className={styles.muted}>{names.length === 0 ? 'No character' : joinList(names)}</p>
      </div>
      {mine ? (
        away?.stepped_away === true ? (
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void comeBack()}>
            I&apos;m back
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            icon="pause"
            loading={busy}
            onClick={() => void stepAway().then((ok) => ok && onStep())}
          >
            Step away
          </Button>
        )
      ) : (
        onRemove !== null && (
          <DropdownMenu
            align="end"
            trigger={
              <IconButton icon="more" label={`More actions for ${member.name}`} variant="ghost" size="sm" />
            }
            items={[removeItem(onRemove)]}
          />
        )
      )}
    </li>
  );
}

/** The list of the people in the game, with **Invite friends** at its foot. */
function People({ onRemove, onClose }: { onRemove: (member: Member) => void; onClose: () => void }) {
  const table = useTableDetail();
  const members = useMembers();
  const away = useAwayPeople();
  const me = useTableUser()?.id ?? null;
  const setInviteOpen = useTableUi((s) => s.setInviteOpen);
  const now = useServerNow();
  const starter = me !== null && table?.created_by === me;
  const people = [...members].sort((a, b) => Number(b.user_id === me) - Number(a.user_id === me));
  return (
    <div className={styles.friends}>
      <ul className={styles.people}>
        {people.map((member) => (
          <Person
            key={member.user_id}
            member={member}
            away={away.find((person) => person.user_id === member.user_id) ?? null}
            now={now}
            onStep={onClose}
            onRemove={
              starter
                ? () => {
                    onClose();
                    onRemove(member);
                  }
                : null
            }
          />
        ))}
      </ul>
      <Button
        size="sm"
        variant="secondary"
        icon="plus"
        className={styles.start}
        onClick={() => {
          onClose();
          setInviteOpen(true);
        }}
      >
        Invite friends
      </Button>
    </div>
  );
}

/**
 * The people in a game with no referee, for the top bar: an avatar for each that opens the **Friends** list, and a button
 * that opens the invite link. On a phone the list opens as a sheet, and the sheet has the only invite button. It draws
 * nothing for a person who has the game to themselves.
 */
export function FriendsControl() {
  const table = useTableDetail();
  const alone = useAlone();
  const members = useMembers();
  const away = useAwayPeople();
  const phone = useMediaQuery(PHONE_QUERY);
  const setInviteOpen = useTableUi((s) => s.setInviteOpen);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  if (table?.kind !== 'no_referee') return null;
  // The last friend can leave while the list is open or the question is on screen.
  if (alone) return null;

  // The button lies over the avatars, so their initials aren't part of its name and a screen reader still finds each one.
  const people = (
    <button
      ref={trigger}
      type="button"
      className={styles.trigger}
      aria-label="Friends"
      {...(phone ? { 'aria-haspopup': 'dialog', 'aria-expanded': open, onClick: () => setOpen(true) } : {})}
    />
  );
  const list = <People onRemove={setRemoving} onClose={() => setOpen(false)} />;
  return (
    <>
      <span className={styles.inGame}>
        <AvatarStack
          label={`${members.length} in the game`}
          max={6}
          fit
          users={members.map((member) => ({
            id: member.user_id,
            name: member.name,
            color: member.color,
            presence: away.some((person) => person.user_id === member.user_id) ? 'away' : undefined,
          }))}
        />
        {phone ? (
          people
        ) : (
          <Popover
            trigger={people}
            title="Friends"
            align="end"
            width="340px"
            open={open}
            onOpenChange={setOpen}
          >
            {list}
          </Popover>
        )}
      </span>
      {phone ? (
        <Drawer open={open} onOpenChange={setOpen} title="Friends" side="bottom">
          {list}
        </Drawer>
      ) : (
        <IconButton icon="plus" label="Invite friends" onClick={() => setInviteOpen(true)} />
      )}
      <RemovePersonDialog
        table={table}
        member={removing}
        onClose={() => setRemoving(null)}
        returnFocus={trigger}
      />
    </>
  );
}
