import type { EncounterTables as EncounterTableSet } from '@bxvtt/shared/bxapi';
import { useMonsterCatalog, type RuleTable } from '@/app';
import { alignmentLabel, classLabel, formatDice, wanderingRangeText } from '@bxvtt/shared/text';
import { SegmentedControl } from '@/ui';
import { useState } from 'react';
import { EntryLink, Inline } from '../Parts';
import styles from '../book.module.css';
import { titleFromId } from '../model';
import { Figure, useTableSet } from './shared';

const isEncounters = (table: RuleTable): table is EncounterTableSet => 'npc_class_levels' in table;

/** C-03: the level control's option. */
function optionLabel(min: number, max: number | null | undefined): string {
  if (max === null || max === undefined) return `Levels ${min}+`;
  return min === max ? `Level ${min}` : `Levels ${min} to ${max}`;
}

/** C-04: the table's caption. */
function captionLabel(min: number, max: number | null | undefined): string {
  if (max === null || max === undefined) return `Wandering monsters on dungeon levels ${min} and deeper`;
  return min === max
    ? `Wandering monsters on dungeon level ${min}`
    : `Wandering monsters on dungeon levels ${min} to ${max}`;
}

/** The anchor that opens the wandering tables at one table, such as `wandering-level_3`. */
export const WANDERING_ANCHOR = 'wandering-';

/** The table ID that an anchor names, or `null` for an anchor that names none. */
function tableOfAnchor(anchor: string | undefined): string | null {
  return anchor?.startsWith(WANDERING_ANCHOR) ? anchor.slice(WANDERING_ANCHOR.length) : null;
}

/** The wandering monster tables by dungeon level, and the tables for non-player adventurers. */
export function EncounterTables({ anchor }: { anchor?: string }) {
  const monsters = useMonsterCatalog();
  // A link from the referee's screens names the table for a level, as `wandering-level_3`. A link that arrives
  // while the book is open on this page turns the control to its table.
  const [level, setLevel] = useState<string | null>(tableOfAnchor(anchor));
  const [seenAnchor, setSeenAnchor] = useState(anchor);
  if (anchor !== seenAnchor) {
    setSeenAnchor(anchor);
    setLevel(tableOfAnchor(anchor));
  }
  const monsterName = (id: string) => monsters.data?.find((m) => m.id === id)?.name ?? titleFromId(id);
  return useTableSet('encounters', isEncounters, (t) => {
    const active = t.tables.find((table) => table.id === level) ?? t.tables[0];
    return (
      <>
        <Figure
          title="Wandering monsters"
          id="wandering"
          note="Roll on the table for the dungeon level. Use the number appearing listed here instead of the monster's stat block."
        >
          <div className={styles.tableControls}>
            <SegmentedControl
              aria-label="Dungeon level"
              size="sm"
              value={active?.id ?? ''}
              onValueChange={setLevel}
              options={t.tables.map((table) => ({
                value: table.id,
                label: optionLabel(table.min_level, table.max_level),
              }))}
            />
          </div>
          {active && (
            <table className={styles.ruleTable}>
              <caption className="visually-hidden">
                {captionLabel(active.min_level, active.max_level)}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{formatDice(active.dice)}</th>
                  <th scope="col">Encounter</th>
                  <th scope="col" className={styles.num}>
                    Number appearing
                  </th>
                </tr>
              </thead>
              <tbody>
                {active.rows.map((row) => {
                  const entry = row.entry;
                  const first = entry.kind === 'monster' ? entry.monster_ids[0] : undefined;
                  const forms = entry.kind === 'monster' ? entry.monster_ids : [];
                  return (
                    <tr key={row.roll}>
                      <th scope="row">{wanderingRangeText(row.roll, row.roll_max ?? row.roll)}</th>
                      <td>
                        {entry.kind === 'npc_party' ? (
                          <EntryLink kind="tables" id="encounters" anchor="npc-parties">
                            {row.name}
                          </EntryLink>
                        ) : forms.length === 1 && first ? (
                          <EntryLink kind="monsters" id={first}>
                            {row.name}
                          </EntryLink>
                        ) : (
                          <>
                            {row.name}
                            <span className={styles.statNote}>
                              {entry.kind === 'monster' && entry.variant_dice
                                ? `Roll ${formatDice(entry.variant_dice)} once for the whole group. Forms: `
                                : 'Forms: '}
                              <Inline
                                items={forms.map((id) => (
                                  <EntryLink key={id} kind="monsters" id={id}>
                                    {monsterName(id)}
                                  </EntryLink>
                                ))}
                              />
                            </span>
                          </>
                        )}
                      </td>
                      <td className={styles.num}>
                        {row.count_dice ? formatDice(row.count_dice) : row.count_fixed}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Figure>

        <Figure
          title="Non-player adventurers"
          id="npc-parties"
          note="Roll a d8 for each member's class and level, and a d6 for the party's alignment."
        >
          <table className={styles.ruleTable}>
            <caption className="visually-hidden">Class and level of a non-player adventurer</caption>
            <thead>
              <tr>
                <th scope="col">d8</th>
                <th scope="col">Class</th>
                <th scope="col" className={styles.num}>
                  Basic party level
                </th>
                <th scope="col" className={styles.num}>
                  Expert party level
                </th>
              </tr>
            </thead>
            <tbody>
              {t.npc_class_levels.map((row) => (
                <tr key={row.roll}>
                  <th scope="row">{row.roll}</th>
                  <td>
                    <EntryLink kind="classes" id={row.class_id}>
                      {classLabel(row.class_id)}
                    </EntryLink>
                  </td>
                  <td className={styles.num}>{formatDice(row.basic_dice)}</td>
                  <td className={styles.num}>{formatDice(row.expert_dice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className={styles.splitTables}>
            <table className={styles.ruleTable}>
              <caption className="visually-hidden">Alignment of a non-player party</caption>
              <thead>
                <tr>
                  <th scope="col">d6</th>
                  <th scope="col">Alignment</th>
                </tr>
              </thead>
              <tbody>
                {t.npc_alignment.map((band) => (
                  <tr key={band.roll_min}>
                    <th scope="row">{wanderingRangeText(band.roll_min, band.roll_max)}</th>
                    <td>{alignmentLabel(band.alignment)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className={styles.ruleTable}>
              <caption className="visually-hidden">Size of a non-player party</caption>
              <thead>
                <tr>
                  <th scope="col">Party</th>
                  <th scope="col" className={styles.num}>
                    Members
                  </th>
                </tr>
              </thead>
              <tbody>
                {t.npc_compositions.map((row) => (
                  <tr key={row.kind}>
                    <th scope="row">{titleFromId(row.kind)}</th>
                    <td className={styles.num}>{formatDice(row.count_dice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Figure>
      </>
    );
  });
}
