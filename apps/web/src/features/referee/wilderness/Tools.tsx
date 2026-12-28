import type { EvasionChance, MarchResponse, operations, Terrain, WildernessRules } from '@bxvtt/shared/bxapi';
import { formatFeet, SECONDS_PER_ROUND } from '@bxvtt/shared/text';
import { useState } from 'react';
import { getApi, useApiAction, useRulesEntry, type ProblemMessage } from '@/app';
import { marchTime } from '@/hexmap';
import { columnAndRow } from '@/hexmap/geometry';
import { Banner, Button, Checkbox, Dialog, Field, NumberInput, Select, Skeleton } from '@/ui';
import { ResultHeader, useGenerator } from '../sections/Generators';
import styles from '../sections/sections.module.css';
import type { RefereeData } from '../useReferee';
import { TerrainField } from './TerrainField';
import { Wandering } from './Wandering';

type Roll = operations['roll_wilderness']['responses'][200]['content']['application/json'];
type Kind = Roll['kind'];
const kinds: Record<Kind, string> = {
  losing_direction: 'Losing direction',
  foraging: 'Foraging',
  encounter_hour: 'Encounter check hour',
  encounter_check: 'Encounter check',
  encounter_distance: 'Encounter distance',
  evasion: 'Evasion',
  catch_up: 'Catching up',
  flight_direction: 'Direction of flight',
};

function rolled(result: Roll) {
  const line = (text: string) =>
    'roll' in result && result.roll != null ? `Roll ${result.roll} · ${text}` : text;
  switch (result.kind) {
    case 'losing_direction':
      return line(result.turn === -1 ? 'Left' : result.turn === 1 ? 'Right' : 'Straight ahead');
    case 'foraging':
      return line(
        result.fed === 0
          ? 'No food'
          : result.fed === 1
            ? 'Food for 1 person'
            : `Food for ${result.fed} people`,
      );
    case 'encounter_hour':
      return String(result.hour).padStart(2, '0') + ':00';
    case 'encounter_check':
      return line(result.encounter ? 'Encounter' : 'No encounter');
    case 'encounter_distance':
      return formatFeet(result.feet);
    case 'evasion':
      return line(result.escaped ? 'Escaped' : 'Pursued');
    case 'catch_up':
      return line(result.caught ? 'Caught' : 'Not caught');
    case 'flight_direction':
      return `Roll ${result.roll}`;
  }
}

function Numeric({
  label,
  unit,
  value,
  onChange,
  max,
}: {
  label: string;
  unit?: string;
  value: number | null;
  onChange: (value: number | null) => void;
  max?: number;
}) {
  return (
    <Field label={label} aside={unit}>
      <NumberInput value={value} onChange={onChange} min={0} max={max} />
    </Field>
  );
}

interface ToolProps {
  rules: WildernessRules;
  terrain: string;
}

function marchRefusal({ code, detail }: ProblemMessage): string {
  if (code !== 'content_invalid') return detail;
  // bxapi names the field only in the detail of a refused march.
  if (detail.startsWith('rounds ')) return 'The party would leave this hex before the march ends.';
  if (detail.startsWith('crossed ')) return 'The party has already crossed this hex.';
  if (detail.startsWith('rate ')) return "The slowest member can't move.";
  return "The party can't march across this terrain.";
}

function Planner({
  rules,
  terrain,
  rate,
  setRate,
}: ToolProps & { rate: number | null; setRate: (rate: number | null) => void }) {
  const [land, setLand] = useState(terrain);
  const [road, setRoad] = useState(false);
  const [crossed, setCrossed] = useState<number | null>(0);
  const [hours, setHours] = useState<number | null>(null);
  const { run, pending } = useApiAction();
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const calculate = async () => {
    if (rate === null || crossed === null) return;
    const rounds = hours === null ? undefined : (hours * 3600) / SECONDS_PER_ROUND;
    const response = await run(
      () =>
        getApi().rules<MarchResponse>('wilderness/march', {
          terrain: land,
          rate,
          road: String(road),
          crossed: Math.round((crossed * rules.hex_parts) / 100),
          rounds,
        }),
      { display: 'inline' },
    );
    if (!response.ok) {
      setResult('');
      setError(marchRefusal(response.problem));
      return;
    }
    setError('');
    const { rounds_to_leave, crossed_after } = response.value;
    setResult(
      `${marchTime(rounds_to_leave)} to leave the hex.` +
        (rounds !== undefined && crossed_after != null
          ? ` ${Math.round((100 * crossed_after) / rules.hex_parts)}% crossed after ${marchTime(rounds)}.`
          : ''),
    );
  };
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        void calculate();
      }}
    >
      <TerrainField rules={rules} value={land} onChange={setLand} />
      <Numeric label="Slowest member's rate" unit="feet" value={rate} onChange={setRate} />
      <Checkbox label="On a road" checked={road} onCheckedChange={setRoad} />
      <Numeric label="Already crossed" unit="%" value={crossed} onChange={setCrossed} max={100} />
      <Numeric label="Marching for" unit="hours" value={hours} onChange={setHours} />
      <Button type="submit" variant="primary" loading={pending} disabled={rate === null || crossed === null}>
        Calculate
      </Button>
      {result && <p role="status">{result}</p>}
      {error && <Banner tone="danger">{error}</Banner>}
    </form>
  );
}

function Rolls({ rules, terrain }: ToolProps) {
  const [kind, setKind] = useState<Kind>('losing_direction');
  const [land, setLand] = useState(terrain);
  const [chance, setChance] = useState<number | null>(null);
  const [surprise, setSurprise] = useState(false);
  const [fleeing, setFleeing] = useState<number | null>(null);
  const [pursuers, setPursuers] = useState<number | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [pursuit, setPursuit] = useState<number | null>(null);
  const [startled, setStartled] = useState(false);
  const [caught, setCaught] = useState(false);
  const { run, pending } = useApiAction();
  const [failure, setFailure] = useState('');
  const roll = useGenerator<Roll>('wilderness-roll');
  const rates = kind === 'evasion' || kind === 'catch_up';
  const ready =
    (!rates || (rate != null && pursuit != null)) &&
    (kind !== 'evasion' || (fleeing != null && pursuers != null)) &&
    (kind !== 'encounter_check' || chance != null);
  const submit = async () => {
    setFailure('');
    if (kind === 'evasion') {
      if (fleeing == null || pursuers == null || rate == null || pursuit == null) return;
      const response = await run(
        () =>
          getApi().rules<EvasionChance>('wilderness/evasion', {
            terrain: land,
            fleeing,
            pursuers,
            fleeing_rate: rate,
            pursuit_rate: pursuit,
            fleeing_surprised: String(startled),
            pursuers_surprised: String(caught),
          }),
        { display: 'inline' },
      );
      if (!response.ok) return setFailure(response.problem.engineDetail ?? response.problem.detail);
      return roll.generate({ kind, chance: response.value.chance });
    }
    const body = {
      losing_direction: { terrain: land },
      encounter_check: { chance_in_six: chance },
      encounter_distance: { surprised: surprise },
      catch_up: { fleeing_rate: rate, pursuit_rate: pursuit },
      encounter_hour: {},
      foraging: {},
      flight_direction: {},
    };
    await roll.generate({ kind, ...body[kind] });
  };
  const generated = roll.result;
  const result = generated?.value;
  return (
    <div className={styles.form}>
      <Field label="Kind">
        <Select
          value={kind}
          options={Object.entries(kinds).map(([value, label]) => ({ value, label }))}
          onValueChange={(v) => {
            setKind(v as Kind);
            setFailure('');
            roll.clear();
          }}
        />
      </Field>
      {(kind === 'losing_direction' || kind === 'evasion') && (
        <TerrainField rules={rules} value={land} onChange={setLand} />
      )}
      {kind === 'encounter_check' && <Numeric label="Chances in six" value={chance} onChange={setChance} />}
      {kind === 'encounter_distance' && (
        <Checkbox label="Surprise" checked={surprise} onCheckedChange={setSurprise} />
      )}
      {kind === 'evasion' && (
        <>
          <Numeric label="Number fleeing" value={fleeing} onChange={setFleeing} />
          <Numeric label="Number of pursuers" value={pursuers} onChange={setPursuers} />
        </>
      )}
      {rates && (
        <>
          <Numeric label="Fleeing rate" unit="feet" value={rate} onChange={setRate} />
          <Numeric label="Pursuit rate" unit="feet" value={pursuit} onChange={setPursuit} />
        </>
      )}
      {kind === 'evasion' && (
        <>
          <Checkbox label="Fleeing side surprised" checked={startled} onCheckedChange={setStartled} />
          <Checkbox label="Pursuers surprised" checked={caught} onCheckedChange={setCaught} />
        </>
      )}
      <Button
        variant="primary"
        icon="dice"
        disabled={!ready}
        loading={roll.pending || pending}
        onClick={submit}
      >
        Roll
      </Button>
      {failure || roll.error ? (
        <Banner tone="danger">{failure || roll.error}</Banner>
      ) : (
        result && (
          <div className={styles.result} role="status">
            <ResultHeader
              title={rolled(result)}
              seed={result.seed}
              pending={roll.pending}
              onAgain={() => void roll.generate(generated.body)}
              onRepeat={() => void roll.generate({ ...generated.body, seed: result.seed })}
            />
          </div>
        )
      )}
    </div>
  );
}

function Tools({
  data,
  tool,
  rate,
  setRate,
}: {
  data: RefereeData;
  tool: string;
  rate: number | null;
  setRate: (value: number | null) => void;
}) {
  const { data: rules, error } = useRulesEntry<WildernessRules>('wilderness');
  if (error) return <Banner tone="danger">{error.detail}</Banner>;
  if (!rules) return <Skeleton lines={3} />;
  const region = data.adventure?.setting?.region;
  const at = data.state?.journey?.at;
  const [x, y] = at ? columnAndRow(at) : [0, 0];
  const sign = region?.rows[y - 1]?.[x - 1];
  const terrain =
    (sign && region?.legend[sign]) ||
    Object.keys(rules.terrains).find((key) => rules.terrains[key as Terrain]?.column != null) ||
    '';
  const zone = region?.zones?.find((z) => at && z.hexes.includes(at))?.table;
  if (tool === 'March planner')
    return <Planner rules={rules} terrain={terrain} rate={rate} setRate={setRate} />;
  if (tool === 'Wilderness roll') return <Rolls rules={rules} terrain={terrain} />;
  return <Wandering rules={rules} terrain={terrain} data={data} zone={zone} />;
}

export function WildernessTools({ data }: { data: RefereeData }) {
  const [rate, setRate] = useState<number | null>(null);
  return (
    <div className={styles.form}>
      {['March planner', 'Wilderness roll', 'Wandering monsters'].map((tool) => (
        <div className={styles.monsterHead} key={tool}>
          <span className={styles.rowTitle}>{tool}</span>
          <Dialog
            title={tool}
            trigger={
              <Button variant="secondary" size="sm" aria-label={'Open ' + tool.toLowerCase()}>
                Open
              </Button>
            }
          >
            <Tools data={data} tool={tool} rate={rate} setRate={setRate} />
          </Dialog>
        </div>
      ))}
    </div>
  );
}
