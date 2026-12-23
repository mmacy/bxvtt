import type { TableSummary } from '@bxvtt/shared/protocol';
import { sessionModeLabel } from '@bxvtt/shared/text';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { getApi, useApiAction } from '@/app';
import { DeleteTableDialog } from '@/features/lobby/TableExit';
import { Badge, Card, Icon, IconButton } from '@/ui';
import styles from './home.module.css';

/** What a table is doing, as separate facts: where it is, and in a game, the adventure and the mode. */
function tableStatus(table: TableSummary): string[] {
  if (table.game === null || table.phase === 'lobby') return ['In the lobby'];
  // A game that can't be loaded has no mode to tell.
  if (table.game.missing === true) return [table.game.adventure_name];
  return [table.game.adventure_name, sessionModeLabel(table.game.mode)];
}

/** The trash button on a referee's table card, with its confirm dialog. */
function DeleteTableButton({ table, onDeleted }: { table: TableSummary; onDeleted: () => void }) {
  const { run } = useApiAction();
  const [open, setOpen] = useState(false);
  const remove = async () => {
    const result = await run(() => getApi().deleteTable(table.id), {
      success: `You deleted ${table.name}`,
      errorTitle: "Couldn't delete the table",
    });
    if (result.ok) onDeleted();
  };
  return (
    <>
      <IconButton
        icon="trash"
        label={`Delete ${table.name}`}
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
      />
      <DeleteTableDialog name={table.name} open={open} onOpenChange={setOpen} onConfirm={remove} />
    </>
  );
}

/** A table in the person's lists, with what it is doing. The whole row opens it. */
export function TableRow({ table, onGone }: { table: TableSummary; onGone: () => void }) {
  const referee = table.role === 'referee';
  return (
    <Card interactive padding="none" className={styles.tableCard}>
      <RouterLink to={`/tables/${table.id}`} className={styles.tableLink}>
        <span className={styles.tableText}>
          <span className={styles.tableName}>{table.name}</span>
          <span className={styles.tableMeta}>
            {[
              ...tableStatus(table),
              table.member_count === 1 ? '1 member' : `${table.member_count} members`,
            ].map((fact, index, facts) => (
              // The comma ends the fact before it, because the browser puts a space between flex items.
              <span key={index}>
                {fact}
                {index < facts.length - 1 && <span className="visually-hidden-inline">,</span>}
              </span>
            ))}
          </span>
        </span>
        {!referee && (
          <Badge tone="neutral" icon="user">
            Player
          </Badge>
        )}
        {table.phase === 'playing' &&
          (table.game?.missing === true ? (
            <Badge tone="danger">Can&apos;t load</Badge>
          ) : (
            <Badge tone="success" icon="play">
              Playing
            </Badge>
          ))}
        <Icon name="chevron-right" size={16} className={styles.tableChevron} />
      </RouterLink>
      {referee && (
        <span className={styles.tableActions}>
          <DeleteTableButton table={table} onDeleted={onGone} />
        </span>
      )}
    </Card>
  );
}
