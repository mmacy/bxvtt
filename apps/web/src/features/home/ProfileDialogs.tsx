import type { TableSummary } from '@bxvtt/shared/protocol';
import { isProblem } from '@bxvtt/shared/client';
import { useId } from 'react';
import { useNavigate } from 'react-router-dom';
import { reportError, useIdentity } from '@/app';
import { Button, ConfirmDialog, Dialog, DialogClose, Spinner, toast } from '@/ui';
import { keepHostKey } from '@/features/adventures/hostKey';
import { CopyReturnLink } from './ReturnLinkDialog';
import { useProfileTables, type ProfileTablesState } from './profileTables';
import styles from './profile.module.css';

/** What a table with a referee calls the author of an entry whose author isn't there anymore, and what a game does. */
const FORMER_MEMBER = 'A former member';
const SOMEONE_WHO_LEFT = 'Someone who left';

export interface ProfileDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Tables by name, under the sentence that says what happens to them. The list's name for a screen reader is `label`, or that
 * sentence.
 */
function TableNames({ tables, text, label }: { tables: TableSummary[]; text?: string; label?: string }) {
  const id = useId();
  return (
    <>
      {text !== undefined && (
        <p id={id} className={styles.text}>
          {text}
        </p>
      )}
      <ul
        className={styles.tableNames}
        aria-label={label}
        aria-labelledby={label === undefined ? id : undefined}
      >
        {tables.map((table) => (
          <li key={table.id}>{table.name}</li>
        ))}
      </ul>
    </>
  );
}

function Checking() {
  return (
    <div className={styles.checking}>
      <Spinner size={16} label="" />
      <span>Checking your games</span>
    </div>
  );
}

/** Whether the person is at a table with a referee. The answer is no until the tables are here. */
function atRefereedTable(tables: ProfileTablesState): boolean {
  return (
    tables !== null &&
    tables !== 'error' &&
    [...tables.alone, ...tables.others, ...tables.soleReferee].some((table) => table.kind !== 'no_referee')
  );
}

/** Forgets the host's key, because the next person at this browser may be someone else. */
function forgetHostKey(): void {
  keepHostKey(null);
}

/** Asks before signing this browser out, and offers the return link that brings the person back. */
export function SignOutDialog({ open, onOpenChange }: ProfileDialogProps) {
  const user = useIdentity((s) => s.user);
  const signOut = useIdentity((s) => s.signOut);
  const navigate = useNavigate();
  const tables = useProfileTables(open);
  if (user === null) return null;
  const stays = atRefereedTable(tables) ? 'Your games, tables, and characters' : 'Your games and characters';
  const confirm = () => {
    navigate('/');
    void signOut();
    forgetHostKey();
    toast.success('Signed out');
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Sign out of this browser?"
      description={`${stays} stay as they are, and any other browser you play in stays signed in. To play here again, you need a return link, so copy one first.`}
      confirmLabel="Sign out"
      onConfirm={confirm}
    >
      <CopyReturnLink />
    </ConfirmDialog>
  );
}

/** What deleting the profile does to each of the user's games and tables. */
function DeleteDetails({ tables }: { tables: ProfileTablesState }) {
  if (tables === null) return <Checking />;
  if (tables === 'error') {
    return (
      <p className={styles.text}>
        A game that only you play is deleted too, with its saves. Messages you wrote stay in those games under
        the name &quot;{SOMEONE_WHO_LEFT}&quot;.
      </p>
    );
  }
  const refereed = (table: TableSummary) => table.kind !== 'no_referee';
  const game = (table: TableSummary) => !refereed(table);
  const alone = { tables: tables.alone.filter(refereed), games: tables.alone.filter(game) };
  const others = { tables: tables.others.filter(refereed), games: tables.others.filter(game) };
  const playing = (list: TableSummary[]) => list.some((table) => table.phase === 'playing');
  return (
    <>
      {alone.games.length > 0 && (
        <div className={styles.group}>
          <TableNames
            tables={alone.games}
            text="Only you play these games, so they are deleted too, with their saves:"
          />
        </div>
      )}
      {others.games.length > 0 && (
        <div className={styles.group}>
          <TableNames tables={others.games} text="You leave these games:" />
          <p className={styles.text}>
            Messages you wrote stay in those games under the name &quot;{SOMEONE_WHO_LEFT}&quot;.
            {playing(others.games) &&
              ' A character you play in one of those games stays in its party, and anyone there can play it.'}
          </p>
        </div>
      )}
      {alone.tables.length > 0 && (
        <div className={styles.group}>
          <TableNames
            tables={alone.tables}
            label="Tables that are deleted"
            text="You're the only member of these tables, so they are deleted too, with their saved games:"
          />
        </div>
      )}
      {others.tables.length > 0 && (
        <div className={styles.group}>
          <TableNames tables={others.tables} label="Tables you leave" text="You leave these tables:" />
          <p className={styles.text}>
            Messages you wrote stay in their chat under the name &quot;{FORMER_MEMBER}&quot;.
            {playing(others.tables) &&
              ' A character you play in a game in progress stays in that game, and the referee controls it.'}
          </p>
        </div>
      )}
    </>
  );
}

/** Says why the profile can't be deleted yet: the user is the only referee of tables where others play. */
function BlockedDialog({ open, onOpenChange, tables }: ProfileDialogProps & { tables: TableSummary[] }) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      hideClose
      title="You can't delete your profile yet"
      description="You're the only referee of these tables, and other people still play there:"
      footer={
        <DialogClose>
          <Button variant="secondary">Close</Button>
        </DialogClose>
      }
    >
      <div className={styles.group}>
        <TableNames tables={tables} label="Tables where you're the only referee" />
        <p className={styles.text}>
          At each of these tables, make another member a referee, or delete the table from its table menu.
          Then delete your profile.
        </p>
      </div>
    </Dialog>
  );
}

/**
 * Asks before deleting the user, and says what happens to each of their tables. When the user is the only
 * referee of a table where others play, the server refuses, so the dialog says what to do first instead.
 */
export function DeleteProfileDialog({ open, onOpenChange }: ProfileDialogProps) {
  const user = useIdentity((s) => s.user);
  const deleteUser = useIdentity((s) => s.deleteUser);
  const navigate = useNavigate();
  const tables = useProfileTables(open);
  if (user === null) return null;
  // A person at a table with a referee reads about tables, because the lists below name both kinds.
  const refereed = atRefereedTable(tables);
  if (tables !== null && tables !== 'error' && tables.soleReferee.length > 0) {
    return <BlockedDialog open={open} onOpenChange={onOpenChange} tables={tables.soleReferee} />;
  }
  const confirm = async () => {
    try {
      await deleteUser();
    } catch (error) {
      if (isProblem(error, 'last_referee')) {
        // Someone changed a table's referees since the dialog opened. The server's detail names the tables.
        toast.error("You can't delete your profile yet", { description: error.problem.detail });
      } else {
        reportError(error, { title: "Couldn't delete your profile" });
      }
      return;
    }
    forgetHostKey();
    navigate('/');
    toast.success('Profile deleted');
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Delete your profile?"
      description={`This deletes ${user.name === '' ? 'your profile' : user.name} and every character you made, and takes you out of every ${refereed ? 'table' : 'game'}. You can't undo this.`}
      confirmLabel="Delete profile"
      tone="danger"
      onConfirm={confirm}
    >
      <DeleteDetails tables={tables} />
    </ConfirmDialog>
  );
}
