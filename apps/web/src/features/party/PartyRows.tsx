import type { Member, RosterEntry } from '@bxvtt/shared/protocol';
import { useState, type ReactNode } from 'react';
import { getApi, useMembers, useMyCharacters, useTableDetail, useTableUser } from '@/app';
import { GiveDialog } from '@/features/friends';
import { CreationRulesMark, useMarchingOrder, useTableRequest } from '@/features/lobby';
import { StoredCharacterCard } from '@/features/sheet';
import { DropdownMenu, IconButton, PlayerChip, Skeleton, toast, type MenuEntry } from '@/ui';
import { mayChange, playerOf, refusalOf } from './party';
import { RenameDialog } from './RenameDialog';
import { focusWhenSettled } from '../sheet/focusAfter';
import styles from './party.module.css';

/** What the page is rolling: a whole party, one more character, every character again, or one again by entry ID. */
export type Rolling = 'party' | 'one' | 'again' | { entry: string };

/** Moves focus to the character's name, because the menu that gave them away goes. */
function focusName(entryId: string): void {
  focusWhenSettled(() =>
    document.querySelector<HTMLElement>(`[data-roster-entry="${CSS.escape(entryId)}"] button`),
  );
}

/** One character of the party: who plays them, their sheet, and what the person may do with them. */
function PartyRow({
  entry,
  buttons,
  rolling,
  onRollAnother,
}: {
  entry: RosterEntry;
  /** The buttons that move the character in the marching order. */
  buttons: ReactNode;
  rolling: Rolling | null;
  onRollAnother: () => void;
}) {
  const table = useTableDetail();
  const members = useMembers();
  const me = useTableUser()?.id ?? null;
  const request = useTableRequest();
  const myCharacters = useMyCharacters();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [giftTo, setGiftTo] = useState<Member | null>(null);
  if (table === null) return null;
  const player = playerOf(entry, members);
  const mine = player !== null && player.user_id === me;
  // A stored character is its owner's to rename, whoever plays it. A character that the game rolled is its player's.
  const mayRename =
    entry.ready_made === true
      ? mine
      : (myCharacters.items?.some((each) => each.id === entry.character_id) ?? false);

  const remove = () =>
    request(() => getApi().removeFromRoster(table.id, entry.id), {
      errorTitle: `Couldn't remove ${entry.name} from the party`,
    });
  const give = async (friend: Member) => {
    const { ok } = await request(() => getApi().setRosterPlayer(table.id, entry.id, friend.user_id), {
      errorTitle: `Couldn't give ${entry.name} to ${friend.name}`,
    });
    if (ok) focusName(entry.id);
  };
  // strings-ui.md has no title for taking a character that fails, so the problem's own title stands.
  const take = async (userId: string) => {
    const result = await request(() => getApi().setRosterPlayer(table.id, entry.id, userId), {
      display: 'inline',
    });
    if (result.ok) return;
    const { code, title, detail } = refusalOf(result.problem);
    toast.error(title, { description: detail === '' ? undefined : detail, id: `problem-${code}` });
  };

  const items: MenuEntry[] = [{ label: 'Open sheet', icon: 'eye', onSelect: () => setSheetOpen(true) }];
  if (player === null && me !== null)
    items.push({ label: 'Play this character', icon: 'user', onSelect: () => void take(me) });
  const changeable = mayChange(entry, members, me);
  if (changeable && entry.ready_made === true)
    items.push({
      label: 'Roll another',
      icon: 'dice',
      disabled: rolling !== null,
      onSelect: onRollAnother,
    });
  if (mayRename) items.push({ label: 'Rename', icon: 'edit', onSelect: () => setRenaming(true) });
  if (mine)
    for (const friend of members)
      if (friend.user_id !== me)
        items.push({
          label: `Give to ${friend.name}`,
          icon: 'user',
          onSelect: () => setGiftTo(friend),
        });
  if (changeable)
    items.push(
      { type: 'separator' },
      { label: 'Remove from party', icon: 'close', danger: true, onSelect: () => void remove() },
    );

  const chip =
    player === null ? (
      'No player'
    ) : members.length > 1 ? (
      <PlayerChip name={player.name} color={player.color} label={mine ? 'You' : undefined} />
    ) : null;
  return (
    <StoredCharacterCard
      characterId={entry.character_id}
      summary={entry}
      owner={player}
      player={chip}
      sheetOpen={sheetOpen}
      onSheetOpen={setSheetOpen}
      status={<CreationRulesMark entry={entry} settings={table.settings} inGame />}
      actions={
        <>
          {buttons}
          {/* The name opens the sheet, so a menu with that alone goes. */}
          {items.length > 1 && (
            <DropdownMenu
              align="end"
              trigger={
                <IconButton
                  icon="more"
                  label={`More actions for ${entry.name}`}
                  variant="ghost"
                  size="sm"
                  loading={typeof rolling === 'object' && rolling?.entry === entry.id}
                />
              }
              items={items}
            />
          )}
          {giftTo !== null && (
            <GiveDialog
              character={entry.name}
              friend={giftTo.name}
              onGive={() => give(giftTo)}
              onClose={() => setGiftTo(null)}
            />
          )}
          {renaming && <RenameDialog entry={entry} onClose={() => setRenaming(false)} />}
        </>
      }
    />
  );
}

/** The party in marching order, which anyone in the game may change, with a place held for a character on the way. */
export function PartyRows({
  rolling,
  onRollAnother,
}: {
  rolling: Rolling | null;
  onRollAnother: (entryId: string) => void;
}) {
  const { roster, dragProps, moveButtons } = useMarchingOrder(true);
  return (
    <ol className={styles.rows} aria-label="Party in marching order">
      {roster.map((entry, index) => (
        <li key={entry.id} data-roster-entry={entry.id} {...dragProps(entry.id, index)}>
          <span className={styles.rank} aria-hidden="true">
            {index + 1}
          </span>
          <div className={styles.grow}>
            <PartyRow
              entry={entry}
              buttons={moveButtons(entry, index)}
              rolling={rolling}
              onRollAnother={() => onRollAnother(entry.id)}
            />
          </div>
        </li>
      ))}
      {(rolling === 'party' || rolling === 'one') && (
        <li className={styles.coming} aria-hidden="true">
          <span className={styles.rank}>{roster.length + 1}</span>
          <div className={styles.grow}>
            <Skeleton shape="block" height={72} />
          </div>
        </li>
      )}
    </ol>
  );
}
