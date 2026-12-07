/**
 * The wandering monster block on Now and in the Key tab: how often the level checks, the counter on Now, and the
 * table the checks roll on, printed as the table is written. A table rolls on its own dice and a row covers `roll`
 * to `roll_max`. A level with no table of its own rolls on the standard table, which bxapi names and returns for the
 * level's number, so this file never chooses one.
 */
import type { EncounterTable } from '@bxvtt/shared/bxapi';
import { formatDice, timeUnitNoun, wanderingCheckLine, wanderingRangeText } from '@bxvtt/shared/text';
import { checksOff, levelLabelOf, ownTableLabel, useStandardEncounterTable, useTableUi } from '@/app';
import { Badge, Icon, LinkButton } from '@/ui';
import type { DungeonSpec, LevelSpec } from '../model/adventure';
import { templateLabel } from '../model/describe';
import type { RefereeData } from '../useReferee';
import styles from './Wandering.module.css';

type TableRow = EncounterTable['rows'][number];

/** A table of an adventure written before `dice` and `roll_max` existed has neither, and rolls on a d20. */
interface PrintableTable {
  label?: string;
  dice?: string;
  rows: readonly TableRow[];
}

/** The rolls a printed row covers. */
export interface GroupedRow {
  row: TableRow;
  from: number;
  to: number;
}

/**
 * The table's rows as printed. A row with a `roll_max` covers `roll` to `roll_max` and stays as it is. A run of
 * neighbouring single rows with the same entry, which is how a table written for a d20 spells a range, prints as one
 * range: `1 to 6, Bandits on their rounds, 1d4`.
 */
export function groupRows(rows: readonly TableRow[]): GroupedRow[] {
  const same = (a: TableRow, b: TableRow) =>
    a.name === b.name &&
    a.count_dice === b.count_dice &&
    a.count_fixed === b.count_fixed &&
    JSON.stringify(a.entry) === JSON.stringify(b.entry);
  const single = (row: TableRow) => row.roll_max === null || row.roll_max === undefined;
  const out: GroupedRow[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (last && single(last.row) && single(row) && last.to === row.roll - 1 && same(last.row, row)) {
      last.to = row.roll;
    } else {
      out.push({ row, from: row.roll, to: row.roll_max ?? row.roll });
    }
  }
  return out;
}

/** W-08: the row's own name, or its monsters joined with "or", or "NPC party". */
function encounterText(row: TableRow, data: RefereeData): string {
  if (row.name) return row.name;
  return row.entry.kind === 'monster'
    ? row.entry.monster_ids.map((id) => templateLabel(id, data.adventure, 2)).join(' or ')
    : 'NPC party';
}

/** The table itself: the dice header, a row per range, and the "Number appearing" column. */
function RowsTable({ table, caption, data }: { table: PrintableTable; caption: string; data: RefereeData }) {
  return (
    <table className={styles.table}>
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className={styles.dice}>
            {formatDice(table.dice ?? '1d20')}
          </th>
          <th scope="col">Encounter</th>
          <th scope="col">
            <span className={styles.countHead}>Number appearing</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {groupRows(table.rows).map(({ row, from, to }) => (
          <tr key={from}>
            <td className={styles.range}>{wanderingRangeText(from, to)}</td>
            <td>{encounterText(row, data)}</td>
            <td className={styles.count}>
              {row.count_fixed ?? (row.count_dice ? formatDice(row.count_dice) : '')}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * W-17 and its rows: the link to the standard table for the level, and the rows bxapi returns for the level's
 * number. While the table loads, and when it can't be read, the link opens the rules reference's wandering tables
 * and no rows show.
 */
function StandardTable({
  levelNumber,
  caption,
  data,
}: {
  levelNumber: number;
  caption: string;
  data: RefereeData;
}) {
  const table = useStandardEncounterTable(levelNumber).data;
  const openCompendium = useTableUi((s) => s.openCompendium);
  return (
    <>
      <LinkButton
        className={styles.standard}
        onClick={() =>
          openCompendium({
            kind: 'tables',
            id: table ? `encounters/wandering-${table.id}` : 'encounters/wandering',
          })
        }
      >
        Standard table for dungeon level {levelNumber}
      </LinkButton>
      {table && table.rows.length > 0 && <RowsTable table={table} caption={caption} data={data} />}
    </>
  );
}

/** The level's wandering monster check and table. */
export function WanderingBlock({
  level,
  dungeon,
  data,
  showCounter,
}: {
  level: LevelSpec;
  dungeon: DungeonSpec;
  data: RefereeData;
  showCounter: boolean;
}) {
  // A sample read from its file before any table plays it can lack `wandering`, and then there is nothing to say.
  const wandering: LevelSpec['wandering'] | undefined = level.wandering;
  const state = data.state;
  const counter = state?.exploration.wandering_counter ?? 0;
  if (wandering === undefined) return null;
  if (checksOff(wandering)) return <p className={styles.none}>No wandering monsters on this level.</p>;
  const own = wandering.table ?? null;
  const label = levelLabelOf(level);
  // W-09 and W-10: the table's own label shows only when it adds a name, and then it also names the table.
  const ownLabel = ownTableLabel(own?.label, label, dungeon.name);
  const caption = `Wandering monsters: ${ownLabel ?? label}`;
  const turns = wandering.interval_turns;
  return (
    <div className={styles.block}>
      <div className={styles.head}>
        <Icon name="footprints" size={16} className={styles.icon} />
        <span className={styles.title}>{wanderingCheckLine(wandering.chance_in_six, turns)}</span>
      </div>
      {showCounter && (
        <div className={styles.meter}>
          <span>
            {counter} of {turns} {timeUnitNoun('turn', turns)} since the last check.
          </span>
          {state?.exploration.noise_since_check && <Badge tone="warning">Made noise</Badge>}
        </div>
      )}
      {own === null ? (
        <StandardTable levelNumber={level.number} caption={caption} data={data} />
      ) : (
        <>
          {ownLabel !== null && <p className={styles.label}>{ownLabel}</p>}
          {own.rows.length > 0 && <RowsTable table={own} caption={caption} data={data} />}
        </>
      )}
    </div>
  );
}
