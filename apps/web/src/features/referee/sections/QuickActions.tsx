/**
 * Quick actions: the referee commands a referee reaches for during play, each as a small form with pickers.
 * Where a purpose-built form adds nothing, the action reuses the schema-driven `CommandForm`.
 */
import { HexField, hexError, TownField } from '../wilderness/Placement';
import { directionLabel, formatFeet, type TimeUnitName } from '@bxvtt/shared/text';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useLegalCommands, useParty, usePlayerView, useRefereePerson, type GameCommand } from '@/app';
import {
  Accordion,
  Button,
  Checkbox,
  Combobox,
  DiceRoll,
  type DieSides,
  Field,
  Icon,
  type IconName,
  NumberInput,
  RadioGroup,
  SectionLabel,
  SegmentedControl,
  Select,
  TextInput,
} from '@/ui';
import { areaAt, areaCenter, areaRef, findLevel, partyAreaRef, type AreaSpec } from '../model/adventure';
import { levelAndRoom } from '../model/levelNames';
import {
  dungeonNumberAppearing,
  MapPickButton,
  MonsterPicker,
  useAreaOptions,
  useFullMonsters,
} from '../pickers';
import { IdMark } from '../details';
import { useRefereeMembers } from '../members';
import { CommandOutcome, diceErrorOf, useRefereeCommand } from '../RefereeCommand';
import { useCommandReason } from '../useCommandReason';
import { CommandForm } from '../schema/CommandForm';
import { CarryingTreasureAction, carriesTreasureRuleApplies } from './CarryingTreasure';
import { ModeSwitch } from './formParts';
import { AdvanceTimeRollForm, AmountModeSwitch, GrantCoinsRollForm, type AmountMode } from './DiceAmounts';
import { GiveValuableAction } from './GiveValuable';
import { ConditionsAction, HitPointsAction } from './MemberChanges';
import { SchemasGate, useCommandSpecs } from '../schema/useFieldSpecs';
import type { RefereeData } from '../useReferee';
import { EndEncounterForm } from './EncounterNow';
import { ArrivalFollowUps } from './FollowUps';
import { PeopleGroup, personItem } from './People';
import { changesEndedStory, useGameEnded } from '../endedGuard';
import { NameComma, UnavailableMark } from '../UnavailableMark';
import styles from './sections.module.css';

function ItemsAction() {
  const [mode, setMode] = useState<'give' | 'take'>('give');
  return (
    <div className={styles.form}>
      <ModeSwitch
        label="Give or take"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'give', label: 'Give item' },
          { value: 'take', label: 'Take item' },
        ]}
      />
      <CommandForm key={mode} commandType={mode === 'give' ? 'grant_item' : 'remove_item'} />
    </div>
  );
}

function CoinsAction() {
  const [mode, setMode] = useState<'give' | 'take'>('give');
  // The amount's mode stays as set for the next grant.
  const [amount, setAmount] = useState<AmountMode>('fixed');
  // The receiver stays when the amount switches between fixed and roll, as the member does for damage and healing.
  const [receiver, setReceiver] = useState<string | null>(null);
  const specs = useCommandSpecs('grant_coins');
  return (
    <div className={styles.form}>
      <ModeSwitch
        label="Give or take"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'give', label: 'Give coins' },
          { value: 'take', label: 'Take coins' },
        ]}
      />
      {mode === 'give' && <AmountModeSwitch value={amount} onChange={setAmount} />}
      {mode === 'give' && amount === 'roll' ? (
        <SchemasGate state={specs}>
          {(loaded) => <GrantCoinsRollForm specs={loaded} member={receiver} onMemberChange={setReceiver} />}
        </SchemasGate>
      ) : (
        <CommandForm
          key={mode}
          commandType={mode === 'give' ? 'grant_coins' : 'remove_coins'}
          submitLabel={mode === 'take' ? 'Take coins' : undefined}
          hide={mode === 'give' ? ['coins_dice', 'denomination'] : undefined}
          startSet={mode === 'give' ? ['coins'] : undefined}
          initial={mode === 'give' && receiver !== null ? { character_id: receiver } : undefined}
          onValuesChange={
            mode === 'give'
              ? (values) => setReceiver(typeof values.character_id === 'string' ? values.character_id : null)
              : undefined
          }
        />
      )}
    </div>
  );
}

function MembersAction() {
  const [mode, setMode] = useState<'add' | 'remove'>('add');
  return (
    <div className={styles.form}>
      <ModeSwitch
        label="Add or remove"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'add', label: 'Add member' },
          { value: 'remove', label: 'Remove member' },
        ]}
      />
      <CommandForm key={mode} commandType={mode === 'add' ? 'add_member' : 'remove_member'} />
    </div>
  );
}

const EVERYONE = '__everyone__';

/** Experience for one member or for every living member, one `award_xp` each. */
function AwardXpAction() {
  const party = useRefereeMembers();
  const [who, setWho] = useState<string | null>(EVERYONE);
  const [amount, setAmount] = useState<number | null>(100);
  const { runAll, busy, outcome, clear } = useRefereeCommand();
  const [error, setError] = useState<string | null>(null);
  const targets =
    who === EVERYONE ? party.filter((m) => m.current_hp > 0).map((m) => m.id) : who ? [who] : [];
  const nobodyStanding = who === EVERYONE && !party.some((m) => m.current_hp > 0);
  const submit = () => {
    if (amount === null || amount < 0) return setError('Enter an amount of 0 or more.');
    if (targets.length === 0) return setError('Choose who receives it.');
    setError(null);
    void runAll(targets.map((id) => ({ command_type: 'award_xp', character_id: id, amount })));
  };
  return (
    <div className={styles.form}>
      <Field
        label="Receiver"
        // A retainer or a companion keeps only their share of an award, so the hint would be wrong for them.
        hint={
          party.some((m) => targets.includes(m.id) && m.sharesAwards)
            ? undefined
            : 'Each member gets the full amount, before the prime requisite adjustment.'
        }
      >
        <Select
          options={[
            { value: EVERYONE, label: 'Every living member' },
            ...party.map((m) => ({ value: m.id, label: m.name })),
          ]}
          value={who ?? undefined}
          onValueChange={setWho}
        />
      </Field>
      <Field label="Experience points" error={error ?? undefined}>
        <NumberInput value={amount} min={0} step={25} onChange={setAmount} />
      </Field>
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={nobodyStanding}
          disabledReason={nobodyStanding ? 'No one in the party is alive.' : null}
          onClick={submit}
        >
          Award XP
        </Button>
      </div>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

const DISTANCES = [10, 30, 60, 90, 120];

function CountField({
  mode,
  onModeChange,
  fixed,
  onFixedChange,
  dice,
  onDiceChange,
  error,
  refusal,
  what,
}: {
  mode: 'fixed' | 'dice';
  onModeChange: (mode: 'fixed' | 'dice') => void;
  fixed: number | null;
  onFixedChange: (value: number | null) => void;
  dice: string;
  onDiceChange: (value: string) => void;
  error?: string;
  /** What bxapi says is wrong with the dice. It arrives while focus is on the button, so it's announced. */
  refusal: string | null;
  what: string;
}) {
  return (
    <Field
      label={`How many ${what}`}
      error={error ?? refusal}
      announceError={error === undefined && refusal !== null}
      aside={
        <SegmentedControl
          size="sm"
          aria-label="Count by"
          value={mode}
          onValueChange={(next) => onModeChange(next as 'fixed' | 'dice')}
          options={[
            { value: 'fixed', label: 'Exactly' },
            { value: 'dice', label: 'Roll' },
          ]}
        />
      }
    >
      {mode === 'fixed' ? (
        <NumberInput value={fixed} min={1} onChange={onFixedChange} />
      ) : (
        <TextInput value={dice} onChange={(e) => onDiceChange(e.target.value)} />
      )}
    </Field>
  );
}

function DistanceField({
  value,
  onChange,
  error,
  what,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  error?: string;
  /** What the form spawns, in the plural: `monsters` or `adventurers`. */
  what: 'monsters' | 'adventurers';
}) {
  const outdoors = usePlayerView()?.location.kind === 'wilderness';
  return (
    <Field
      label="Distance in feet"
      hint={
        outdoors
          ? undefined
          : `The ${what} start closer when the room or the party's line of sight is shorter.`
      }
      error={error}
    >
      <div className={styles.rowActions}>
        <NumberInput value={value} min={0} step={10} onChange={onChange} width={104} />
        {DISTANCES.map((d) => (
          <Button
            key={d}
            size="sm"
            variant="ghost"
            aria-pressed={value === d}
            aria-label={formatFeet(d)}
            onClick={() => onChange(d)}
          >
            {formatFeet(d, 'short')}
          </Button>
        ))}
      </div>
    </Field>
  );
}

/** What an empty dice count says. */
const EMPTY_COUNT = 'Enter a dice expression, such as 2d4.';

/** Spawns monsters, by which, how many, and how far. Also used from the generators. */
export function SpawnMonstersForm({
  data,
  initialMonster = null,
  initialCount = 1,
  initialDice,
}: {
  data: RefereeData;
  initialMonster?: string | null;
  initialCount?: number;
  initialDice?: string;
}) {
  const outdoors = data.place?.kind === 'wilderness';
  const [monster, setMonster] = useState<string | null>(initialMonster);
  const [mode, setMode] = useState<'fixed' | 'dice'>(initialDice ? 'dice' : 'fixed');
  const [fixed, setFixed] = useState<number | null>(initialCount);
  const [dice, setDice] = useState(initialDice ?? '1d6');
  const [distance, setDistance] = useState<number | null>(30);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const full = useFullMonsters();
  const { run, busy, outcome, clear } = useRefereeCommand();
  const refusal = diceErrorOf(outcome, 'count_dice');
  /** Forgets what was wrong with the dice, once the referee changes what decides it. */
  const forget = () => {
    if (refusal !== null) clear();
  };
  const { available, reason } = useCommandReason('spawn_monsters');
  // A newly chosen monster rolls its dungeon number appearing by default, as its entry prints it.
  const chooseMonster = (id: string | null) => {
    setMonster(id);
    forget();
    if (outdoors) return;
    const appearing = dungeonNumberAppearing(full?.find((m) => m.id === id));
    if (appearing && /d/i.test(appearing)) {
      setMode('dice');
      setDice(appearing);
    }
  };
  const submit = () => {
    const next: Record<string, string> = {};
    if (!monster) next.monster = outdoors ? 'No monster chosen.' : 'Choose a monster.';
    if (mode === 'fixed' && (fixed === null || fixed < 1)) next.count = 'Enter 1 or more.';
    if (mode === 'dice' && dice.trim() === '') next.count = EMPTY_COUNT;
    if (distance === null || distance < 0) next.distance = 'Enter 0 or more.';
    setErrors(next);
    if (Object.keys(next).length > 0 || !monster || distance === null) return;
    const command: GameCommand = {
      command_type: 'spawn_monsters',
      template_id: monster,
      distance_feet: distance,
    };
    if (mode === 'fixed') command.count_fixed = fixed;
    else command.count_dice = dice.trim();
    void run(command);
  };
  return (
    <div className={styles.form}>
      <Field label="Monster" error={errors.monster}>
        <MonsterPicker
          value={monster}
          onChange={chooseMonster}
          adventure={data.adventure}
          invalid={Boolean(errors.monster)}
        />
      </Field>
      <CountField
        what="monsters"
        mode={mode}
        onModeChange={(next) => {
          setMode(next);
          forget();
        }}
        fixed={fixed}
        onFixedChange={setFixed}
        dice={dice}
        onDiceChange={(next) => {
          setDice(next);
          forget();
        }}
        refusal={refusal}
        error={errors.count}
      />
      <DistanceField what="monsters" value={distance} onChange={setDistance} error={errors.distance} />
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!available}
          disabledReason={reason}
          onClick={submit}
        >
          {outdoors ? 'Add monsters' : 'Spawn'}
        </Button>
        {available && !outdoors && (
          <span className={styles.secondary}>Joins the active encounter, or starts a new one.</span>
        )}
      </div>
      <CommandOutcome outcome={refusal === null ? outcome : null} onDismiss={clear} />
    </div>
  );
}

function SpawnNpcPartyForm() {
  const [kind, setKind] = useState('basic');
  const [mode, setMode] = useState<'fixed' | 'dice'>('dice');
  const [fixed, setFixed] = useState<number | null>(4);
  const [dice, setDice] = useState('1d4+3');
  const [distance, setDistance] = useState<number | null>(60);
  const { run, busy, outcome, clear } = useRefereeCommand();
  const refusal = diceErrorOf(outcome, 'count_dice');
  /** Forgets what was wrong with the dice, once the referee changes what decides it. */
  const forget = () => {
    if (refusal !== null) clear();
  };
  const { available, reason } = useCommandReason('spawn_npc_party');
  const [emptyDice, setEmptyDice] = useState(false);
  // The count only has to be entered when the referee chose "Exactly". A dice count is checked when it's sent.
  const missing =
    mode === 'fixed' && fixed === null
      ? 'Enter how many adventurers to add.'
      : distance === null
        ? 'Enter how far away the adventurers appear.'
        : null;
  const submit = () => {
    if (distance === null) return;
    const noDice = mode === 'dice' && dice.trim() === '';
    setEmptyDice(noDice);
    if (noDice) return;
    const command: GameCommand = {
      command_type: 'spawn_npc_party',
      party_kind: kind,
      distance_feet: distance,
    };
    if (mode === 'fixed') command.count_fixed = fixed;
    else command.count_dice = dice.trim();
    void run(command);
  };
  return (
    <div className={styles.form}>
      <RadioGroup
        aria-label="Party kind"
        orientation="horizontal"
        value={kind}
        onValueChange={(next) => {
          setKind(next);
          forget();
        }}
        options={[
          { value: 'basic', label: 'Basic' },
          { value: 'expert', label: 'Expert' },
        ]}
      />
      <CountField
        what="adventurers"
        mode={mode}
        onModeChange={(next) => {
          setMode(next);
          forget();
        }}
        fixed={fixed}
        onFixedChange={setFixed}
        dice={dice}
        onDiceChange={(next) => {
          setDice(next);
          forget();
        }}
        error={mode === 'dice' && emptyDice ? EMPTY_COUNT : undefined}
        refusal={refusal}
      />
      <DistanceField what="adventurers" value={distance} onChange={setDistance} />
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!available || missing !== null}
          disabledReason={reason ?? missing}
          onClick={submit}
        >
          Spawn party
        </Button>
      </div>
      <CommandOutcome outcome={refusal === null ? outcome : null} onDismiss={clear} />
    </div>
  );
}

const FACINGS = ['north', 'east', 'south', 'west'] as const;

/** A picked cell in words: `The Pan Halls, Guardroom`, or `Level 2, unkeyed square`. */
function pickedPlace(
  data: RefereeData,
  cell: { dungeon_id: string; level_number: number; x: number; y: number },
): string {
  const level = data.adventure ? findLevel(data.adventure, cell.dungeon_id, cell.level_number) : null;
  const area = level ? areaAt(level, cell.x, cell.y) : null;
  return levelAndRoom(
    data.names,
    { dungeonId: cell.dungeon_id, levelNumber: cell.level_number },
    area ? area.name : null,
  );
}

/** Moves the party to town, to an area of the key, or to a cell picked on the map. */
function PlacePartyForm({ data }: { data: RefereeData }) {
  const [where, setWhere] = useState<'area' | 'cell' | 'town' | 'hex'>('area');
  const [hex, setHex] = useState('');
  const [town, setTown] = useState('');
  const [area, setArea] = useState<string | null>(null);
  const [cell, setCell] = useState<{ dungeon_id: string; level_number: number; x: number; y: number } | null>(
    null,
  );
  const [facing, setFacing] = useState<string>('north');
  const [error, setError] = useState<string | null>(null);
  const areas = useAreaOptions(data.adventure, data.names);
  const { run, busy, outcome, clear } = useRefereeCommand();
  const { available, reason } = useCommandReason('place_party');
  const view = usePlayerView();
  // A fallen party can't end its expedition, and one that has ended can't end again.
  const canEnd = view?.expedition_open === true && !view.party_fallen;
  const [ends, setEnds] = useState(false);
  // The choice is about the expedition it was made in, and the result of an arrival in town about that stay.
  const [couldEnd, setCouldEnd] = useState(canEnd);
  const inTown = view?.location.kind === 'town';
  const [wasInTown, setWasInTown] = useState(inTown);
  const [placed, setPlaced] = useState<{
    dungeonId: string;
    levelNumber: number;
    area: AreaSpec;
    wasInside: boolean;
  } | null>(null);
  if (couldEnd !== canEnd) {
    setCouldEnd(canEnd);
    setEnds(false);
  }
  if (wasInTown !== inTown) {
    setWasInTown(inTown);
    if (!inTown && where === 'town') clear();
  }
  const submit = async () => {
    setPlaced(null);
    if (where === 'hex') {
      const problem = hexError(hex);
      if (problem) return setError(problem);
      await run({ command_type: 'place_party', location: { kind: 'wilderness' }, hex });
      return;
    }
    if (where === 'town') {
      const townId = town || data.adventure?.placement?.town;
      const ok = await run({
        command_type: 'place_party',
        location: { kind: 'town', ...(townId ? { town_id: townId } : {}) },
        ...(canEnd && ends ? { ends_expedition: true } : {}),
      });
      if (ok) setEnds(false);
      return;
    }
    let target = cell;
    if (where === 'area') {
      // Two levels can each have an area with the same ID, so the whole choice finds the area.
      const [dungeonId = '', levelNumber, areaId] = (area ?? '').split(':');
      const on = data.adventure && findLevel(data.adventure, dungeonId, Number(levelNumber));
      const found = on?.areas.find((a) => a.id === areaId);
      if (!found) return setError('Choose an area.');
      const [x, y] = areaCenter(found);
      target = { dungeon_id: dungeonId, level_number: Number(levelNumber), x, y };
    }
    if (!target) return setError('Pick a cell on the map.');
    setError(null);
    const before = partyAreaRef(data.adventure, data.state);
    const ok = await run({
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: target.dungeon_id,
        level_number: target.level_number,
        position: [target.x, target.y],
        facing,
      },
    });
    const level = data.adventure ? findLevel(data.adventure, target.dungeon_id, target.level_number) : null;
    const landed = level ? areaAt(level, target.x, target.y) : null;
    if (ok && landed)
      setPlaced({
        dungeonId: target.dungeon_id,
        levelNumber: target.level_number,
        area: landed,
        wasInside: before === areaRef(target.dungeon_id, target.level_number, landed.id),
      });
  };
  return (
    <div className={styles.form}>
      <SegmentedControl
        aria-label="Where to"
        value={where}
        onValueChange={(next) => {
          setWhere(next as typeof where);
          setError(null);
          setEnds(false);
          setPlaced(null);
          clear();
        }}
        options={[
          { value: 'area', label: 'Area' },
          { value: 'cell', label: 'Cell' },
          { value: 'town', label: 'Town' },
          ...(data.adventure?.setting ? [{ value: 'hex', label: 'Hex' }] : []),
        ]}
      />
      {where === 'area' && (
        <Field
          label="Area"
          hint="The party lands on the cell nearest the middle of the area."
          error={error ?? undefined}
        >
          <Combobox options={areas} value={area} onChange={setArea} placeholder="Search areas" />
        </Field>
      )}
      {where === 'cell' && (
        <div className={styles.form}>
          <div className={styles.rowActions}>
            <MapPickButton
              kind="cell"
              prompt="Pick the cell to place the party on. Click it, or use the arrow keys and press Enter."
              onPick={(t) => setCell(t)}
            />
            {cell && (
              <span className={styles.secondary}>
                {pickedPlace(data, cell)}
                <IdMark className={styles.idMark}>
                  {' · '}cell {cell.x}, {cell.y}
                </IdMark>
              </span>
            )}
          </div>
          {error && !cell && <p className={styles.secondaryLine}>{error}</p>}
        </div>
      )}
      {where === 'hex' && (
        <HexField
          value={hex}
          error={error ?? undefined}
          onChange={(at) => {
            setError(null);
            clear();
            setHex(at);
          }}
        />
      )}
      {where === 'town' && <TownField adventure={data.adventure} value={town} onChange={setTown} />}
      {where === 'town' && canEnd && (
        <Checkbox label="End the expedition" checked={ends} onCheckedChange={setEnds} />
      )}
      {(where === 'area' || where === 'cell') && (
        <Field label="Facing">
          <Select
            options={FACINGS.map((f) => ({ value: f, label: directionLabel(f) }))}
            value={facing}
            onValueChange={setFacing}
          />
        </Field>
      )}
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!available}
          disabledReason={reason}
          onClick={() => void submit()}
        >
          Place party
        </Button>
      </div>
      {(where === 'area' || where === 'cell') && (
        <p className={styles.secondaryLine}>
          The room's triggers fire and its quests start, finish, or fail as if the party walked in. Its
          monsters and trap wait until the party moves inside the room.
        </p>
      )}
      <CommandOutcome outcome={outcome} onDismiss={clear} />
      {placed && (
        <ArrivalFollowUps
          data={data}
          dungeonId={placed.dungeonId}
          levelNumber={placed.levelNumber}
          area={placed.area}
          wasInside={placed.wasInside}
        />
      )}
    </div>
  );
}

const TIME_STEPS: ReadonlyArray<{ label: string; n: number; unit: TimeUnitName }> = [
  { label: '1 round', n: 1, unit: 'round' },
  { label: '1 turn', n: 1, unit: 'turn' },
  { label: '1 hour', n: 6, unit: 'turn' },
  { label: '8 hours', n: 48, unit: 'turn' },
  { label: '1 day', n: 1, unit: 'day' },
];

function AdvanceTimeForm() {
  const { run, busy, outcome, clear } = useRefereeCommand();
  // The amount's mode stays as set for the next advance.
  const [amount, setAmount] = useState<AmountMode>('fixed');
  const specs = useCommandSpecs('advance_time');
  return (
    <div className={styles.form}>
      <div className={styles.rowActions} role="group" aria-label="Advance the clock by">
        {TIME_STEPS.map((step) => (
          <Button
            key={step.label}
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => run({ command_type: 'advance_time', n: step.n, unit: step.unit })}
          >
            {step.label}
          </Button>
        ))}
      </div>
      <p className={styles.secondaryLine}>
        Effects expire, light sources burn down, and daily rations are consumed. Advancing time skips
        wandering monster checks and doesn't count as rest.
      </p>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
      <details className={styles.details}>
        <summary>Custom amount</summary>
        <div className={styles.form}>
          <AmountModeSwitch value={amount} onChange={setAmount} />
          {amount === 'roll' ? (
            <SchemasGate state={specs}>{(loaded) => <AdvanceTimeRollForm specs={loaded} />}</SchemasGate>
          ) : (
            <CommandForm commandType="advance_time" hide={['n_dice']} startSet={['n']} />
          )}
        </div>
      </details>
    </div>
  );
}

const DIE_SIDES: readonly DieSides[] = [4, 6, 8, 10, 12, 20, 100];

function parseDice(expression: string): { count: number; sides: DieSides } | null {
  const match = /^(\d*)d(\d+)/i.exec(expression.trim());
  if (!match) return null;
  const sides = Number(match[2]);
  if (!DIE_SIDES.includes(sides as DieSides)) return null;
  return { count: match[1] ? Number(match[1]) : 1, sides: sides as DieSides };
}

/** Rolls dice through the session, so the roll is seeded, logged, and replayed. */
function RollDiceForm() {
  const [expression, setExpression] = useState('1d20');
  const { run, busy, outcome, clear } = useRefereeCommand();
  const rolled =
    outcome?.status === 'accepted' ? outcome.events.find((e) => e.event_type === 'dice_rolled') : undefined;
  const roll =
    rolled && rolled.event_type === 'dice_rolled'
      ? { expression: rolled.expression, total: rolled.total, rolls: rolled.rolls }
      : null;
  const refusal = diceErrorOf(outcome, 'expression');
  const parsed = roll ? parseDice(roll.expression) : null;
  const roll1 = (text: string) => void run({ command_type: 'roll_dice', expression: text });
  return (
    <div className={styles.form}>
      <div className={styles.rowActions} role="group" aria-label="Roll one die">
        {DIE_SIDES.map((sides) => (
          <Button key={sides} size="sm" variant="ghost" disabled={busy} onClick={() => roll1(`1d${sides}`)}>
            d{sides}
          </Button>
        ))}
      </div>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (expression.trim()) roll1(expression.trim());
        }}
      >
        <Field label="Dice" error={refusal} announceError>
          <TextInput
            value={expression}
            onChange={(e) => {
              setExpression(e.target.value);
              if (refusal !== null) clear();
            }}
          />
        </Field>
        <div className={styles.rowActions}>
          <Button type="submit" variant="primary" size="sm" loading={busy}>
            Roll
          </Button>
        </div>
      </form>
      <p className={styles.secondaryLine}>
        Enter dice notation such as 3d6, 2d4+1, or 1d6x10. Only referees see this roll in the log.
      </p>
      {roll && outcome && (
        <div className={styles.rollResult} key={outcome.id}>
          {parsed && roll.rolls.length === parsed.count && parsed.count <= 12 ? (
            <DiceRoll
              dice={roll.rolls.map((value) => ({ sides: parsed.sides, value }))}
              total={roll.total}
              label={`Rolled ${roll.expression}`}
            />
          ) : (
            <span className={styles.bigNumber}>{roll.total}</span>
          )}
          <span className={styles.secondary}>
            {roll.expression}: {roll.rolls.join(', ')}, total {roll.total}.
          </span>
        </div>
      )}
      {!roll && refusal === null && <CommandOutcome outcome={outcome} onDismiss={clear} />}
    </div>
  );
}

interface ActionDef {
  value: string;
  label: string;
  icon: IconName;
  /** The commands the action sends. It is available when any of them is legal now. */
  commands: readonly string[];
  /**
   * Whether the action's form has no button of its own that says why the action is unavailable, so the opened
   * action says it in a line above the form.
   */
  bare?: boolean;
  render: () => ReactNode;
}

/** Says why an action isn't available now, from the first of its commands. */
function UnavailableNote({ commands }: { commands: readonly string[] }) {
  const { reason } = useCommandReason(commands[0] ?? '');
  return reason === null ? null : <p className={styles.secondaryLine}>{reason}</p>;
}

/** The quick actions, grouped, with the encounter's ending first while one is open. */
export function QuickActions({ data }: { data: RefereeData }) {
  const legal = useLegalCommands();
  const legalSet = useMemo(() => new Set(legal.map((c) => c.command_type)), [legal]);
  // A request to open a retainer or a companion opens their item. One made before the Act tab mounted is still pending.
  const personRequest = useRefereePerson((s) => s.request);
  const [open, setOpen] = useState<string>(personRequest === null ? '' : personItem(personRequest.memberId));
  const [seenRequest, setSeenRequest] = useState(personRequest);
  if (personRequest !== seenRequest) {
    setSeenRequest(personRequest);
    if (personRequest !== null) setOpen(personItem(personRequest.memberId));
  }
  const inEncounter = data.state?.encounter !== null && data.state?.encounter !== undefined;
  const ended = useGameEnded();
  const party = useParty();
  // The judgment moves a member's rate only under basic encumbrance, so the action is absent elsewhere.
  const carryingRuleApplies = carriesTreasureRuleApplies(party);

  const groups: Array<{ title: string; actions: ActionDef[] }> = [
    {
      title: 'Monsters',
      actions: [
        {
          value: 'end',
          label: 'End encounter',
          icon: 'flag',
          commands: ['end_encounter'],
          render: () => <EndEncounterForm />,
        },
        {
          value: 'spawn',
          label: data.place?.kind === 'wilderness' ? 'Add monsters' : 'Spawn monsters',
          icon: 'skull',
          commands: ['spawn_monsters'],
          render: () => <SpawnMonstersForm data={data} />,
        },
        {
          value: 'npcs',
          label: 'Spawn an NPC party',
          icon: 'users',
          commands: ['spawn_npc_party'],
          render: () => <SpawnNpcPartyForm />,
        },
      ],
    },
    {
      title: 'Party',
      actions: [
        {
          value: 'items',
          label: 'Give or take an item',
          icon: 'chest',
          commands: ['grant_item', 'remove_item'],
          render: () => <ItemsAction />,
        },
        {
          value: 'valuable',
          label: 'Give a gem or jewellery',
          icon: 'gem',
          commands: ['grant_valuable'],
          render: () => <GiveValuableAction />,
        },
        {
          value: 'coins',
          label: 'Give or take coins',
          icon: 'coins',
          commands: ['grant_coins', 'remove_coins'],
          render: () => <CoinsAction />,
        },
        {
          value: 'hitpoints',
          label: 'Damage or heal a member',
          // The kit has no wound icon, so the heart stands for hit points.
          icon: 'heart',
          commands: ['damage_member', 'heal_member'],
          render: () => <HitPointsAction />,
        },
        {
          value: 'conditions',
          label: 'Set or clear a condition',
          icon: 'spell',
          commands: ['set_member_condition', 'clear_member_condition'],
          render: () => <ConditionsAction />,
        },
        ...(carryingRuleApplies
          ? [
              {
                value: 'carrying',
                label: 'Carrying treasure',
                icon: 'gem' as const,
                commands: ['set_carrying_treasure'],
                bare: true,
                render: () => <CarryingTreasureAction />,
              },
            ]
          : []),
        {
          value: 'xp',
          label: 'Award experience',
          icon: 'plus',
          commands: ['award_xp'],
          bare: true,
          render: () => <AwardXpAction />,
        },
        {
          value: 'identify',
          label: 'Identify an item',
          icon: 'spell',
          commands: ['identify_item'],
          render: () => <CommandForm commandType="identify_item" />,
        },
        {
          value: 'members',
          label: 'Add or remove a member',
          icon: 'user',
          commands: ['add_member', 'remove_member'],
          render: () => <MembersAction />,
        },
      ],
    },
    {
      title: 'Places and time',
      actions: [
        {
          value: 'place',
          label: 'Place the party',
          icon: 'map',
          commands: ['place_party'],
          render: () => <PlacePartyForm data={data} />,
        },
        {
          value: 'door',
          label: 'Change a door',
          icon: 'door',
          commands: ['set_door_state'],
          render: () => <CommandForm commandType="set_door_state" />,
        },
        {
          value: 'time',
          label: 'Advance time',
          icon: 'hourglass',
          commands: ['advance_time'],
          bare: true,
          render: () => <AdvanceTimeForm />,
        },
      ],
    },
    {
      title: 'Dice and records',
      actions: [
        {
          value: 'dice',
          label: 'Roll dice',
          icon: 'dice',
          commands: ['roll_dice'],
          bare: true,
          render: () => <RollDiceForm />,
        },
        {
          value: 'journal',
          label: 'Add a journal entry',
          icon: 'journal',
          commands: ['add_journal_entry'],
          render: () => <CommandForm commandType="add_journal_entry" resetOnAccept />,
        },
        {
          value: 'note',
          label: 'Record a note',
          icon: 'edit',
          commands: ['record_note'],
          render: () => <CommandForm commandType="record_note" resetOnAccept />,
        },
      ],
    },
  ];
  if (!inEncounter) {
    const monsters = groups.shift();
    if (monsters) groups.splice(1, 0, monsters);
  }
  const people = <PeopleGroup data={data} open={open} onOpenChange={setOpen} />;

  return (
    <div className={styles.section}>
      {inEncounter && data.place?.kind === 'wilderness' && data.state?.ruleset.combat_mode === 'tactical' && (
        <Battlefield data={data} available={legalSet.has('set_battlefield')} />
      )}
      {!inEncounter && people}
      {groups.map((group, index) => (
        <Fragment key={group.title}>
          <section aria-label={group.title}>
            <SectionLabel level={3}>{group.title}</SectionLabel>
            <Accordion
              type="single"
              value={open}
              onValueChange={setOpen}
              items={group.actions.map((action) => {
                const available = action.commands.some((c) => legalSet.has(c));
                return {
                  value: action.value,
                  title: (
                    <span className={styles.actionTitle}>
                      <Icon
                        name={action.icon}
                        size={16}
                        className={available ? styles.actionIcon : styles.actionIconOff}
                      />
                      <span>
                        {action.label}
                        {(!available || action.commands.every((c) => changesEndedStory(c, ended))) && (
                          <NameComma />
                        )}
                      </span>
                    </span>
                  ),
                  meta: !available ? (
                    <UnavailableMark />
                  ) : action.commands.every((c) => changesEndedStory(c, ended)) ? (
                    <UnavailableMark>Game over</UnavailableMark>
                  ) : undefined,
                  content:
                    open === action.value ? (
                      <>
                        {action.bare && !available && <UnavailableNote commands={action.commands} />}
                        {action.render()}
                      </>
                    ) : null,
                };
              })}
            />
          </section>
          {/* During an encounter, ending it comes first. */}
          {inEncounter && index === 0 && people}
        </Fragment>
      ))}
    </div>
  );
}

function Battlefield({ data, available }: { data: RefereeData; available: boolean }) {
  const stored = data.state?.encounter?.supplied_field;
  const [open, setOpen] = useState(false);
  const { reason } = useCommandReason('set_battlefield');
  return (
    <section aria-label="Battlefield" className={styles.form}>
      <div className={styles.rowHead}>
        <SectionLabel level={3}>Battlefield</SectionLabel>
        <span>
          {stored ? `${stored.battlefield.width} by ${stored.battlefield.height} squares` : 'Open ground'}
        </span>
        <Button
          size="sm"
          variant="secondary"
          aria-label="Set the battlefield"
          aria-expanded={open}
          disabled={!available}
          disabledReason={reason}
          onClick={() => setOpen(!open)}
        >
          Set
        </Button>
      </div>
      {open && (
        <CommandForm
          commandType="set_battlefield"
          initial={stored ?? undefined}
          onAccepted={() => setOpen(false)}
        />
      )}
    </section>
  );
}
