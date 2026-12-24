import type { TableDetail } from '@bxvtt/shared/protocol';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getApi,
  useApiAction,
  useIsReferee,
  useMembers,
  useMySeats,
  useTableDetail,
  useTableStoreApi,
  useTableUser,
} from '@/app';
import { Button, ConfirmDialog, Dialog, DialogClose, type MenuEntry } from '@/ui';

/** Which exit dialog is open. */
export type ExitDialog = 'leave' | 'delete';

/**
 * Which leave dialog the user sees, by the same rules the server applies to `POST /api/tables/:tableId/leave`:
 * the last member's leave deletes the table, and the only referee can't leave while anyone else is at the table.
 *
 * @param members - The table's members.
 * @param referee - Whether this user is a referee.
 */
export function leaveKind(
  members: readonly { role: 'referee' | 'player' }[],
  referee: boolean,
): 'leave' | 'deletes' | 'only_referee' {
  if (members.length <= 1) return 'deletes';
  if (referee && members.filter((m) => m.role === 'referee').length === 1) return 'only_referee';
  return 'leave';
}

/** The table and the user that the exit actions are for. */
export interface TableExitTarget {
  table: Pick<TableDetail, 'id' | 'name' | 'phase'>;
  members: readonly { role: 'referee' | 'player' }[];
  referee: boolean;
  /** For a game with no referee: whether this user started it, and so may delete it. */
  game?: {
    starter: boolean;
    /** Whether this user plays a character. */
    plays: boolean;
  };
}

/**
 * The "Leave table" and "Delete table" actions and their dialogs, for the table menu in the lobby and on the
 * play screen. Every member can leave, and only a referee sees "Delete table". The server checks both, so the
 * menu only offers what the server allows.
 *
 * @returns `items` for the table menu, and `dialogs` to render next to the menu.
 */
export function useTableExit(): {
  items: MenuEntry[];
  dialogs: ReactNode;
  open: (dialog: ExitDialog) => void;
} {
  const table = useTableDetail();
  const members = useMembers();
  const referee = useIsReferee();
  const store = useTableStoreApi();
  const selfId = useTableUser()?.id ?? null;
  const seats = useMySeats();
  // The server tells this client's connection that it was removed before the request answers. The flag tells the
  // table page that the removal is the user's own, so it shows no notice about it.
  return useTableExitFor(
    table === null
      ? null
      : {
          table,
          members,
          referee,
          ...(table.kind === 'no_referee'
            ? {
                game: {
                  starter: table.created_by === selfId,
                  // Once a game runs, its seats say who plays each character.
                  plays:
                    table.phase === 'lobby'
                      ? table.roster.some((entry) => entry.owner_user_id === selfId)
                      : seats.length > 0,
                },
              }
            : {}),
        },
    (requested) => store.getState().setExitRequested(requested),
  );
}

/**
 * The exit actions for a table that the user may not have open, such as one whose game can't be loaded: the
 * caller passes the table and the user's role.
 *
 * @param target - The table, its members, and whether the user is a referee, or `null` while unknown.
 * @param onExiting - Called with `true` before the request and `false` when it fails.
 * @returns `items` for a menu, `dialogs` to render, and `open` to show a dialog from a button.
 */
export function useTableExitFor(
  target: TableExitTarget | null,
  onExiting: (requested: boolean) => void = () => undefined,
): { items: MenuEntry[]; dialogs: ReactNode; open: (dialog: ExitDialog) => void } {
  const navigate = useNavigate();
  const { run } = useApiAction();
  const [open, setOpen] = useState<ExitDialog | null>(null);
  if (target === null) return { items: [], dialogs: null, open: () => undefined };
  const { table, members, referee, game } = target;
  const close = (next: boolean) => !next && setOpen(null);

  const kind = leaveKind(members, referee);
  const items: MenuEntry[] = [
    { label: 'Leave table', icon: 'log-out', danger: true, onSelect: () => setOpen('leave') },
    ...(referee
      ? [{ label: 'Delete table', icon: 'trash' as const, danger: true, onSelect: () => setOpen('delete') }]
      : []),
  ];

  const exit = async (work: () => Promise<void>, errorTitle: string) => {
    onExiting(true);
    const result = await run(work, { errorTitle });
    if (result.ok) navigate('/', { replace: true });
    else onExiting(false);
  };
  if (game !== undefined) {
    const alone = members.length < 2;
    // With one person in the game, deleting it is the way to leave it.
    return {
      items: [
        ...(alone
          ? []
          : [
              {
                label: 'Leave game',
                icon: 'log-out' as const,
                danger: true,
                onSelect: () => setOpen('leave'),
              },
            ]),
        ...(alone || game.starter
          ? [
              {
                label: 'Delete game',
                icon: 'trash' as const,
                danger: true,
                onSelect: () => setOpen('delete'),
              },
            ]
          : []),
      ],
      dialogs: (
        <>
          <ConfirmDialog
            open={open === 'leave'}
            onOpenChange={close}
            title="Leave this game?"
            description={
              game.plays ? 'Your characters stay in the party, and anyone can play them.' : undefined
            }
            confirmLabel="Leave game"
            tone="danger"
            onConfirm={() => exit(() => getApi().leaveTable(table.id), "Couldn't leave the game")}
          />
          <ConfirmDialog
            open={open === 'delete'}
            onOpenChange={close}
            title="Delete this game?"
            description={
              alone
                ? `This deletes your game of ${table.name}, with its saves and notes.`
                : 'This deletes the game for everyone, with its saves, messages, and notes.'
            }
            confirmLabel="Delete game"
            tone="danger"
            onConfirm={() =>
              exit(
                // Someone who didn't start the game deletes it by leaving, once nobody else is in it.
                () => (game.starter ? getApi().deleteTable(table.id) : getApi().leaveTable(table.id)),
                "Couldn't delete the game",
              )
            }
          />
        </>
      ),
      open: setOpen,
    };
  }
  const leave = () => exit(() => getApi().leaveTable(table.id), "Couldn't leave the table");
  const remove = () => exit(() => getApi().deleteTable(table.id), "Couldn't delete the table");

  const dialogs = (
    <>
      {kind === 'only_referee' ? (
        <Dialog
          open={open === 'leave'}
          onOpenChange={close}
          size="sm"
          title="Every table needs a referee"
          description="Make another member a referee before you leave, or delete the table."
          footer={
            <>
              <DialogClose>
                <Button variant="ghost">Close</Button>
              </DialogClose>
              <Button variant="danger" icon="trash" onClick={() => setOpen('delete')}>
                Delete table
              </Button>
            </>
          }
        />
      ) : (
        <ConfirmDialog
          open={open === 'leave'}
          onOpenChange={close}
          title={kind === 'deletes' ? 'Leave and delete table?' : 'Leave table?'}
          description={
            kind === 'deletes'
              ? `You're the last member, so leaving deletes ${table.name} with ${GONE}. You keep your characters.`
              : 'To come back, you need the invite link from the referee.'
          }
          confirmLabel={kind === 'deletes' ? 'Leave and delete table' : 'Leave table'}
          tone="danger"
          onConfirm={leave}
        />
      )}
      <DeleteTableDialog name={table.name} open={open === 'delete'} onOpenChange={close} onConfirm={remove} />
    </>
  );
  return { items, dialogs, open: setOpen };
}

const GONE = 'its saves, chat, notes, and adventures';

/** Props for {@link DeleteTableDialog}. */
export interface DeleteTableDialogProps {
  /** The table's name. */
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Deletes the table. The confirm button shows a spinner until the promise settles. */
  onConfirm: () => Promise<void>;
}

/** Asks a referee to confirm deleting a table, and says what goes with it. */
export function DeleteTableDialog({ name, open, onOpenChange, onConfirm }: DeleteTableDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Delete table?"
      description={`This deletes ${name} for everyone, with ${GONE}. Players keep their characters.`}
      confirmLabel="Delete table"
      tone="danger"
      onConfirm={onConfirm}
    />
  );
}
