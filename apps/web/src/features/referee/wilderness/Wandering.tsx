import type {
  EncounterTable,
  EncounterTables,
  HighLevelPartyRow,
  NpcPartyResponse,
  Terrain,
  WanderingEncounterResponse,
  WildernessRules,
} from '@bxvtt/shared/bxapi';
import { alignmentLabel, formatDice } from '@bxvtt/shared/text';
import { useState } from 'react';
import { useRulesEntry, useStandardEncounterTable } from '@/app';
import { terrainLabel } from '@/hexmap';
import { Banner, Button, DataTable, Dialog, Field, NumberInput, Select, Skeleton } from '@/ui';
import { PartyList, ResultHeader, useGenerator } from '../sections/Generators';
import { SpawnMonstersForm } from '../sections/QuickActions';
import styles from '../sections/sections.module.css';
import type { RefereeData } from '../useReferee';
import { TerrainField } from './TerrainField';

type Row = WanderingEncounterResponse['row'];

function tableName(row: Row) {
  return row.count_dice
    ? row.name + ' · ' + formatDice(row.count_dice)
    : row.count_fixed != null
      ? row.name + ' ×' + row.count_fixed
      : row.name;
}

function Party({ row }: { row: HighLevelPartyRow }) {
  const { generate, pending, result, error } = useGenerator<NpcPartyResponse>('high-level-party');
  const party = result?.value.party;
  return (
    <>
      {error && <Banner tone="danger">{error}</Banner>}
      {!party ? (
        <Button loading={pending} onClick={() => generate({ row })}>
          Roll the party
        </Button>
      ) : (
        <>
          <ResultHeader
            title={row.name + ' · ' + alignmentLabel(party.alignment)}
            seed={result.value.seed}
            pending={pending}
            onAgain={() => void generate({ row })}
            onRepeat={() => void generate({ row, seed: result.value.seed })}
          />
          <PartyList party={party} />
        </>
      )}
    </>
  );
}

function FollowUp({ row, data }: { row: Row; data: RefereeData }) {
  const [adding, setAdding] = useState(false);
  if ('role_counts' in row) return <Party row={row} />;
  const monster = row.entry.kind === 'monster' && row.entry.monster_ids[0];
  if (!monster) return null;
  return adding ? (
    <SpawnMonstersForm
      data={data}
      initialMonster={monster}
      initialCount={row.count_fixed ?? undefined}
      initialDice={row.count_dice ?? undefined}
    />
  ) : (
    <Button variant="secondary" onClick={() => setAdding(true)}>
      Add monsters
    </Button>
  );
}

function Tables({ table, column }: { table?: EncounterTable | null; column?: string | null }) {
  const { data, error } = useRulesEntry<EncounterTables>(column ? 'tables/encounters' : null);
  if (table)
    return (
      <DataTable
        caption={table.label}
        hideCaption
        rows={table.rows}
        rowKey={(row) => String(row.roll)}
        empty="No entries"
        columns={[
          {
            key: 'roll',
            header: 'Roll',
            numeric: true,
            cell: (row) => (row.roll_max == null ? row.roll : row.roll + '-' + row.roll_max),
          },
          { key: 'name', header: 'Name' },
          {
            key: 'count',
            header: 'Number appearing',
            cell: (row) => (row.count_dice ? formatDice(row.count_dice) : row.count_fixed),
          },
        ]}
      />
    );
  if (error) return <Banner tone="danger">{error.detail}</Banner>;
  if (!data || !column) return <Skeleton lines={3} />;
  return (
    <div className={styles.form}>
      {data.wilderness_by_terrain[column]?.map((label, index) => {
        const names = data.wilderness_columns[label]?.names ?? [];
        return (
          <DataTable
            key={index}
            caption={label}
            rows={names.map((name, i) => ({ name, roll: i + 1 }))}
            rowKey={(row) => String(row.roll)}
            empty="No entries"
            columns={[
              { key: 'roll', header: 'Roll', numeric: true },
              { key: 'name', header: 'Name' },
            ]}
          />
        );
      })}
    </div>
  );
}

export function Wandering({
  terrain,
  rules,
  data,
  zone,
}: {
  terrain: string;
  rules: WildernessRules;
  data: RefereeData;
  zone?: EncounterTable | null;
}) {
  const [source, setSource] = useState(zone ? 'zone' : 'terrain');
  const [land, setLand] = useState(terrain);
  const [level, setLevel] = useState<number | null>(data.here?.level.number ?? 1);
  const { generate, pending, result, error, clear } =
    useGenerator<WanderingEncounterResponse>('wandering-encounter');
  const dungeon = useStandardEncounterTable(source === 'level' && level && level > 0 ? level : null);
  const table = source === 'zone' ? zone : dungeon.data;
  const title =
    source === 'terrain'
      ? terrainLabel(land)
      : table?.label || (source === 'zone' ? "This hex's zone" : 'Dungeon level');
  const body =
    source === 'zone'
      ? { encounter_table: zone }
      : source === 'level'
        ? { level_number: level }
        : { terrain: land };
  return (
    <div className={styles.form}>
      <Field label="Source">
        <Select
          value={source}
          onValueChange={(v) => {
            clear();
            setSource(v);
          }}
          options={[
            { value: 'terrain', label: 'Terrain' },
            { value: 'level', label: 'Dungeon level' },
            ...(zone ? [{ value: 'zone', label: "This hex's zone" }] : []),
          ]}
        />
      </Field>
      {source === 'terrain' && (
        <TerrainField
          rules={rules}
          value={land}
          onChange={(v) => {
            clear();
            setLand(v);
          }}
        />
      )}
      {source === 'level' && (
        <Field label="Dungeon level">
          <NumberInput
            min={1}
            value={level}
            onChange={(v) => {
              clear();
              setLevel(v);
            }}
          />
        </Field>
      )}
      <div className={styles.rowActions}>
        <Button
          icon="dice"
          loading={pending}
          variant="primary"
          disabled={source === 'level' && level == null}
          onClick={() => generate(body)}
        >
          Roll
        </Button>
        <Dialog
          title={'Wandering monsters · ' + title}
          trigger={
            <Button disabled={source !== 'terrain' && !table} variant="secondary">
              Show table
            </Button>
          }
        >
          <Tables
            table={table}
            column={source === 'terrain' ? rules.terrains[land as Terrain]?.column : null}
          />
        </Dialog>
      </div>
      {dungeon.error && <Banner tone="danger">{dungeon.error.detail}</Banner>}
      {error ? (
        <Banner tone="danger">{error}</Banner>
      ) : (
        result && (
          <div key={result.id} className={styles.result}>
            <ResultHeader
              title={tableName(result.value.row)}
              seed={result.value.seed}
              pending={pending}
              onAgain={() => void generate(body)}
              onRepeat={() => void generate({ ...body, seed: result.value.seed })}
            />
            <FollowUp row={result.value.row} data={data} />
          </div>
        )
      )}
    </div>
  );
}
