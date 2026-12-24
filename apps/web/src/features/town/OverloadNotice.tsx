/**
 * The notice that the party can't move because a member carries too much, with the one-action fix. The full
 * variant sits on the town square and the Treasure buyers page. The short variant sits in the **Set out** dialog.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { joinList } from '@bxvtt/shared/text';
import { useState } from 'react';
import { useControllableMembers, useLegalCommand, useParty, useSendCommand, useTableUi } from '@/app';
import { Banner, Button } from '@/ui';
import { exchangeChangedNothing, lightenCommand } from './exchange';
import { isEmptyPurse, readPurse } from './inventory';
import { isOverloaded, overloadedMembers, readLoad } from './overload';
import styles from './OverloadNotice.module.css';

/** What the purse and the load were when a member's row last said the exchange has done all it can. */
interface Noted {
  /** The purse and the load that the note is about. The note goes when either changes. */
  key: string;
  /** Whether that exchange changed some coins, as opposed to changing nothing. */
  changed: boolean;
}

/** The purse and the carried load of a member, to tell when either changed. */
function loadKey(member: MemberView): string {
  return `${JSON.stringify(readPurse(member))}|${member.encumbrance?.carried_coins ?? ''}`;
}

/** The line under a row after **Lighten purse** has done all it can. */
function fewestLine(name: string, noted: Noted): string {
  return noted.changed
    ? `${name}'s coins are now the fewest they can be.`
    : `${name}'s coins are already the fewest they can be.`;
}

/**
 * Whether a row offers **Lighten purse**: the viewer plays the member, someone in town exchanges coins, the purse
 * holds coins, and an exchange hasn't just said it has done all it can.
 */
function offersLighten(member: MemberView, canExchange: boolean, noted: Noted | undefined): boolean {
  if (!canExchange || isEmptyPurse(readPurse(member))) return false;
  return noted?.key !== loadKey(member);
}

interface OverloadRowProps {
  member: MemberView;
  canAct: boolean;
  /** Whether someone in town exchanges coins. */
  exchange: boolean;
  noted: Noted | undefined;
  /** Whether this row's exchange is running, and whether another row's is. */
  busy: boolean;
  blocked: boolean;
  onLighten: () => void;
}

/** One overloaded member: the numbers, and the one button that fits what can be done for them. */
function OverloadRow({ member, canAct, exchange, noted, busy, blocked, onLighten }: OverloadRowProps) {
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const load = readLoad(member);
  const lighten = offersLighten(member, canAct && exchange, noted);
  const line = canAct && !lighten && noted?.key === loadKey(member) ? fewestLine(member.name, noted) : null;
  return (
    <li className={styles.row}>
      <strong className={styles.name}>{member.name}</strong>
      {load !== null && (
        <span
          className={styles.load}
        >{`${load.carried.toLocaleString('en-US')} of ${load.max.toLocaleString('en-US')} coins`}</span>
      )}
      {canAct &&
        // One button in one place, so keyboard focus stays on it when Lighten purse turns into Open inventory.
        (lighten ? (
          <Button
            size="sm"
            variant="secondary"
            className={styles.action}
            loading={busy}
            disabled={blocked}
            disabledReason="Wait for the other exchange to finish."
            aria-label={`Lighten purse for ${member.name}`}
            tooltip={`Exchange all of ${member.name}'s coins for the fewest coins of the same value`}
            onClick={onLighten}
          >
            Lighten purse
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            className={styles.action}
            aria-label={`Open inventory for ${member.name}`}
            onClick={() => openSheet(member.id, 'inventory')}
          >
            Open inventory
          </Button>
        ))}
      {line !== null && <p className={styles.same}>{line}</p>}
    </li>
  );
}

/**
 * Names the living members who carry too much to move. It renders nothing when everyone can move.
 *
 * @param variant - `full` lists each member with the numbers and the **Lighten purse** button. `short` is one
 * sentence for the **Set out** dialog.
 */
export function OverloadNotice({ variant = 'full' }: { variant?: 'full' | 'short' }) {
  const party = useParty();
  const controllable = useControllableMembers();
  const exchange = useLegalCommand('exchange_coins') !== null;
  const { send } = useSendCommand();
  const [noted, setNoted] = useState<Record<string, Noted>>({});
  const [running, setRunning] = useState<string | null>(null);
  const stuck = overloadedMembers(party);
  if (stuck.length === 0) return null;
  if (variant === 'short') {
    const verb = stuck.length === 1 ? 'carries' : 'carry';
    return (
      <Banner tone="warning" announce="none">
        {`The party can't move in the dungeon while ${joinList(stuck.map((member) => member.name))} ${verb} this much.`}
      </Banner>
    );
  }

  const lighten = async (member: MemberView) => {
    setRunning(member.id);
    const result = await send(lightenCommand(member.id, readPurse(member)));
    setRunning(null);
    if (result.status !== 'accepted') return;
    // A member who can move again leaves the list. One who can't gets a line that says the exchange is done.
    const after = result.result.game.view.party.find((candidate) => candidate.id === member.id);
    if (after === undefined || !isOverloaded(after)) return;
    const changed = !exchangeChangedNothing(result.result.events, member.id);
    setNoted((all) => ({ ...all, [member.id]: { key: loadKey(after), changed } }));
  };

  // Once no row offers Lighten purse, the hint is the only way on, so it doesn't say "also".
  const anyLighten = stuck.some((member) =>
    offersLighten(member, exchange && controllable.includes(member.id), noted[member.id]),
  );
  return (
    <Banner tone="warning" title="The party can't move" announce="status">
      <ul className={styles.rows}>
        {stuck.map((member) => (
          <OverloadRow
            key={member.id}
            member={member}
            canAct={controllable.includes(member.id)}
            exchange={exchange}
            noted={noted[member.id]}
            busy={running === member.id}
            blocked={running !== null && running !== member.id}
            onLighten={() => void lighten(member)}
          />
        ))}
      </ul>
      <p className={styles.hint}>
        {anyLighten
          ? 'You can also give coins or gear to a member who can carry more.'
          : 'Give coins or gear to a member who can carry more.'}
      </p>
    </Banner>
  );
}
