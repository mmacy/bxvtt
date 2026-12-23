import type { Member, TableDetail } from '@bxvtt/shared/protocol';
import { useRef, useState } from 'react';
import { useTableUser } from '@/app';
import { Invite, RemovePersonDialog, removeItem } from '@/features/friends';
import { Avatar, DropdownMenu, IconButton, Panel, PlayerChip } from '@/ui';
import { characterLine } from './party';
import styles from './party.module.css';

/** The people in the game with what each has in the party, and the invite link. A person alone sees only the link. */
export function FriendsPanel({ table }: { table: TableDetail }) {
  const me = useTableUser()?.id ?? null;
  const [removing, setRemoving] = useState<Member | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** Where focus goes when the question closes. The button that opened it goes with the person who was removed. */
  const afterRemoval = useRef<HTMLElement | null>(null);
  const friends = table.members.length > 1;
  const starter = me !== null && table.created_by === me;

  return (
    <Panel title={friends ? 'Friends' : 'Invite friends'}>
      <div ref={panel} className={styles.friends}>
        {friends && (
          <ul className={styles.people}>
            {table.members.map((member) => (
              <li key={member.user_id} className={styles.person}>
                <Avatar name={member.name} color={member.color} size="sm" decorative />
                <div className={styles.grow}>
                  <p className={styles.personName}>
                    {member.name}
                    {member.user_id === me && (
                      <PlayerChip name={member.name} color={member.color} label="You" />
                    )}
                  </p>
                  <p className={styles.muted}>{characterLine(table.roster, member.user_id)}</p>
                </div>
                {starter && member.user_id !== me && (
                  <DropdownMenu
                    align="end"
                    trigger={
                      <IconButton
                        icon="more"
                        label={`More actions for ${member.name}`}
                        variant="ghost"
                        size="sm"
                      />
                    }
                    items={[removeItem(() => setRemoving(member))]}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        <Invite table={table} />
      </div>
      <RemovePersonDialog
        table={table}
        member={removing}
        onClose={() => setRemoving(null)}
        onRemoved={() => {
          afterRemoval.current = panel.current?.querySelector<HTMLElement>('[data-invite] button') ?? null;
        }}
        returnFocus={afterRemoval}
      />
    </Panel>
  );
}
