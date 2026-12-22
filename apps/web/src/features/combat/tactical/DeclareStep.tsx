/**
 * The declare step of a battle on the grid: between rounds, one row for each member on the field. A member's owner
 * (and the referee) sets what the preview offers, and a field's value is stored as soon as it changes. Everyone
 * else reads a status.
 */
import type { TacticalDeclaration, TacticalDeclarationOption } from '@bxvtt/shared/bxapi';
import type { TacticalDeclarationBody } from '@bxvtt/shared/protocol';
import { battleMoveLabel, itemNoun, spellFormName } from '@bxvtt/shared/text';
import { useEffect, useRef, useState } from 'react';
import { Accordion, Badge, Button, Field, IconButton, Select, cx, type SelectOption } from '@/ui';
import { PersonToken, useIsReferee, useTextContext, type CompanyEntry } from '@/app';
import { useCombatPeople, type BattlePerson } from '../people';
import { refusalTexts } from '../model';
import { FULL_ROWS } from '../rowOrder';
import { useDeclareCommands, useMyCombatants, useTacticalSlice, useTacticalView } from './hooks';
import {
  declarationState,
  declarationSummary,
  hasSomethingToDeclare,
  isDeclared,
  partyOnField,
  roundToShow,
} from './model';
import { useTacticalUi } from './state';
import styles from './tactical.module.css';

const NONE = 'none';

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The body that stores a declaration as it stands, without the member's id. */
function bodyOf(declaration: TacticalDeclaration | undefined): TacticalDeclarationBody {
  if (!declaration) return {};
  return Object.fromEntries(
    Object.entries(declaration).filter(
      ([key, value]) => key !== 'character_id' && value != null && value !== false,
    ),
  );
}

/** The fields of one member's declaration, as the preview offers them. */
function DeclareFields({
  member,
  option,
  declaration,
  onChange,
  disabled,
}: {
  member: CompanyEntry;
  option: TacticalDeclarationOption;
  declaration: TacticalDeclaration | undefined;
  onChange: (body: TacticalDeclarationBody) => void;
  disabled: boolean;
}) {
  const ctx = useTextContext();
  const current = bodyOf(declaration);

  const cast: SelectOption[] = [
    { value: NONE, label: 'No spell' },
    ...option.spells.map((spell) => ({
      value: `spell:${spell.spell_id}:${spell.reversed ? 'reversed' : 'normal'}`,
      label: spellFormName(spell.spell_id, spell.reversed, ctx),
    })),
    ...option.scrolls.map((id) => ({ value: `scroll:${id}`, label: `Read ${itemNoun(id, ctx)}` })),
  ];
  const castValue = declaration?.item_id
    ? `scroll:${declaration.item_id}`
    : declaration?.spell_id
      ? `spell:${declaration.spell_id}:${declaration.reversed ? 'reversed' : 'normal'}`
      : NONE;
  const setCast = (value: string) => {
    const next: TacticalDeclarationBody = { ...current };
    delete next.spell_id;
    delete next.reversed;
    delete next.item_id;
    if (value.startsWith('spell:')) {
      const [, id, form] = value.split(':');
      next.spell_id = id;
      if (form === 'reversed') next.reversed = true;
    } else if (value.startsWith('scroll:')) {
      next.item_id = value.slice('scroll:'.length);
    }
    // A cast and a slow weapon can't go together, so a cast takes the weapon back.
    if (value !== NONE) delete next.weapon_id;
    onChange(next);
  };

  const weapons: SelectOption[] = [
    { value: NONE, label: 'Not this round' },
    ...option.slow_weapons.map((id) => ({ value: id, label: capital(itemNoun(id, ctx)) })),
  ];
  const setWeapon = (value: string) => {
    const next: TacticalDeclarationBody = { ...current };
    delete next.weapon_id;
    if (value !== NONE) next.weapon_id = value;
    onChange(next);
  };

  const moves: SelectOption[] = [
    { value: NONE, label: 'Stay' },
    ...option.moves.map((move) => ({ value: move, label: battleMoveLabel(move) })),
  ];
  const setMove = (value: string) => {
    const next: TacticalDeclarationBody = { ...current };
    delete next.move;
    if (value === 'fighting_withdrawal' || value === 'retreat') next.move = value;
    onChange(next);
  };

  const guards: SelectOption[] = [
    { value: NONE, label: 'No guard' },
    ...option.gaze_defenses.map((guard) => ({
      value: guard,
      label: guard === 'mirror' ? 'Use a mirror' : 'Avert eyes',
    })),
  ];
  const setGuard = (value: string) => {
    const next: TacticalDeclarationBody = { ...current };
    delete next.gaze_defense;
    if (value === 'avert_eyes' || value === 'mirror') next.gaze_defense = value;
    onChange(next);
  };

  return (
    <div className={styles.declareFields}>
      {(option.spells.length > 0 || option.scrolls.length > 0) && (
        <Field label="Cast">
          <Select
            size="sm"
            options={cast}
            value={castValue}
            onValueChange={setCast}
            disabled={disabled}
            aria-label={`Cast, ${member.name}`}
          />
        </Field>
      )}
      {option.slow_weapons.length > 0 && (
        <Field label="Slow weapon">
          <Select
            size="sm"
            options={weapons}
            value={declaration?.weapon_id ?? NONE}
            onValueChange={setWeapon}
            disabled={disabled}
            aria-label={`Slow weapon, ${member.name}`}
          />
        </Field>
      )}
      {option.moves.length > 0 && (
        <Field label="Movement in melee">
          <Select
            size="sm"
            options={moves}
            value={declaration?.move ?? NONE}
            onValueChange={setMove}
            disabled={disabled}
            aria-label={`Movement in melee, ${member.name}`}
          />
        </Field>
      )}
      {option.gaze_defenses.length > 0 && (
        <Accordion
          size="compact"
          items={[
            {
              value: 'gaze',
              title: 'Guard against a gaze',
              content: (
                <Select
                  size="sm"
                  options={guards}
                  value={declaration?.gaze_defense ?? NONE}
                  onValueChange={setGuard}
                  disabled={disabled}
                  aria-label={`Guard against a gaze, ${member.name}`}
                />
              ),
            },
          ]}
        />
      )}
    </div>
  );
}

/**
 * One person's card, or with `short` one line: the token, the name, and the status. The line opens into the card, for a
 * guard against a gaze, or for a referee who declares for a player who is away. The card then takes the focus that the
 * line's button had.
 */
function DeclareRow({
  member,
  short = false,
  opened = false,
  onOpen,
}: {
  member: CompanyEntry;
  short?: boolean;
  opened?: boolean;
  onOpen?: () => void;
}) {
  const { state, fresh } = useTacticalSlice();
  const mine = useMyCombatants();
  const isReferee = useIsReferee();
  const ctx = useTextContext();
  const declare = useDeclareCommands();
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (opened) row.current?.querySelector<HTMLElement>('button')?.focus();
  }, [opened]);
  const editing = useTacticalUi((s) => s.editing.includes(member.id));
  const setEditing = useTacticalUi((s) => s.setEditing);
  const isSelected = useTacticalUi((s) => s.selected === member.id);
  if (!state) return null;
  const option = state.options?.members.find((entry) => entry.character_id === member.id);
  const declaration = state.declarations[member.id];
  const status = declarationState(declaration);
  const something = hasSomethingToDeclare(option);
  // A member whose only choice is a guard against a gaze has nothing to decide, so the row shows the guard alone.
  const onlyGuard = !something && !member.deserting && (option?.gaze_defenses.length ?? 0) > 0;
  const refusal = refusalTexts(state.refusals, ctx).byMember[member.id]?.[0];
  const yours = mine.includes(member.id);
  const waiting = declare.pending || !fresh;

  const store = async (body: TacticalDeclarationBody) => {
    // Clearing every field returns a declared member to undecided, and a member who hasn't decided stays so.
    if (!isDeclared(body)) {
      if (status === 'declared') await declare.clear(member.id);
      return;
    }
    await declare.store(member.id, body);
  };
  const nothing = async () => {
    setEditing(member.id, false);
    await declare.store(member.id, {});
  };

  const header = (
    <div className={styles.declareHead}>
      <PersonToken id={member.id} person={member} size={24} />
      <strong className={cx(styles.name, short && styles.shortName)}>{member.name}</strong>
      {member.deserting && <Badge tone="danger">Deserting</Badge>}
    </div>
  );

  let status_: React.ReactNode;
  if (member.companion !== null && !yours) {
    // Only a referee with the lens on sees what the companion can declare and what they declared. Everyone else sees
    // whether the referee has. A declaration that the game refuses waits for the referee to change it.
    status_ = isReferee ? (
      <span className={styles.hint}>Turn on the referee lens to declare for {member.name}.</span>
    ) : state.declared.includes(member.id) && !refusal ? (
      <Badge>Declared</Badge>
    ) : (
      <Badge appearance="outline">Waiting for the referee</Badge>
    );
  } else if (refusal) {
    status_ = <span className={styles.danger}>{`Won't work: ${refusal}`}</span>;
  } else if (!yours || short) {
    // Another person's member whose only choice is a guard shows the name alone until a guard is stored: "Nothing to
    // declare" is false, because the owner can still guard, and the starter needs nothing from that player.
    status_ =
      !something && status === 'undecided' ? (
        onlyGuard ? null : (
          <Badge appearance="outline">Nothing to declare</Badge>
        )
      ) : status === 'undecided' ? (
        <Badge appearance="outline">Not decided yet</Badge>
      ) : status === 'nothing' ? (
        <Badge>Nothing this round</Badge>
      ) : (
        <Badge>{declarationSummary(declaration, ctx)}</Badge>
      );
  }

  if (short)
    return (
      <li className={styles.declareShort} aria-label={member.name}>
        {header}
        {status_}
        {yours && (something || onlyGuard) && onOpen && (
          <IconButton
            icon="chevron-down"
            size="sm"
            label={`Declare for ${member.name}`}
            className={styles.declareOpen}
            onClick={onOpen}
          />
        )}
      </li>
    );

  // A deserter in melee declares only the retreat, and has nothing to declare anywhere else.
  if (member.deserting)
    return (
      <li ref={row} className={styles.declareRow} aria-label={member.name}>
        {header}
        {status_}
        {yours &&
          (status === 'declared' ? (
            <div className={styles.declareHead}>
              <Badge>{declarationSummary(declaration, ctx)}</Badge>
              <IconButton
                icon="close"
                label={`Clear ${member.name}'s declaration`}
                size="sm"
                disabled={waiting}
                onClick={() => void declare.clear(member.id)}
              />
            </div>
          ) : option?.moves.includes('retreat') ? (
            <Button
              size="sm"
              variant="secondary"
              icon="footprints"
              disabled={waiting}
              onClick={() => void store({ move: 'retreat' })}
            >
              Retreat
            </Button>
          ) : (
            <Badge appearance="outline">Nothing to declare</Badge>
          ))}
      </li>
    );

  const showFields =
    yours &&
    option &&
    (status !== 'nothing' || editing || onlyGuard) &&
    (something || option.gaze_defenses.length > 0);
  return (
    <li ref={row} className={styles.declareRow} aria-label={member.name}>
      {header}
      {status_}
      {yours && !something && !onlyGuard && status === 'undecided' && (
        <Badge appearance="outline">Nothing to declare</Badge>
      )}
      {yours && something && status === 'nothing' && !editing && (
        <div className={styles.declareHead}>
          <Badge>Nothing this round</Badge>
          <Button size="sm" variant="ghost" onClick={() => setEditing(member.id, true)}>
            Change
          </Button>
        </div>
      )}
      {showFields && option && (
        <DeclareFields
          member={member}
          option={option}
          declaration={declaration}
          disabled={waiting}
          onChange={(body) => void store(body)}
        />
      )}
      {yours && status === 'declared' && (
        <div className={styles.declareHead}>
          <IconButton
            icon="close"
            label={`Clear ${member.name}'s declaration`}
            size="sm"
            disabled={waiting}
            onClick={() => void declare.clear(member.id)}
          />
        </div>
      )}
      {yours && something && status === 'undecided' && (
        <Button
          size="sm"
          variant="secondary"
          shortcut={isSelected ? 'N' : undefined}
          disabled={waiting}
          onClick={() => void nothing()}
        >
          Nothing this round
        </Button>
      )}
    </li>
  );
}

/**
 * Everyone on the field and what they declared, the people whose orders this person gives first. In a large party
 * everyone else has one line, and so has each of the person's own people whose only choice is a guard against a gaze.
 * Their own people with nothing to declare aren't listed then.
 */
export function DeclareStep({ fighters }: { fighters: readonly BattlePerson[] }) {
  const view = useTacticalView();
  const people = useCombatPeople();
  const [opened, setOpened] = useState<readonly string[]>([]);
  const { state } = useTacticalSlice();
  if (view === null) return null;
  if (state?.unavailable)
    return (
      <p className={styles.hint}>The choices for round {roundToShow(view)} didn&apos;t load. Trying again.</p>
    );
  const onField = new Set(partyOnField(view));
  const members = fighters.map(({ person }) => person).filter((person) => onField.has(person.id));
  const large = members.length > FULL_ROWS;
  const own = members.filter((person) => people.isOwn(person.id));
  const others = members.filter((person) => !people.isOwn(person.id));
  const optionOf = (person: CompanyEntry) =>
    state?.options?.members.find((entry) => entry.character_id === person.id);
  const declares = (person: CompanyEntry) =>
    state?.declarations[person.id] !== undefined || hasSomethingToDeclare(optionOf(person));
  const guards = (person: CompanyEntry) =>
    !person.deserting && (optionOf(person)?.gaze_defenses.length ?? 0) > 0;
  const row = (member: CompanyEntry, full: boolean) => {
    const open = opened.includes(member.id);
    return (
      <DeclareRow
        key={member.id}
        member={member}
        short={!full && !open}
        opened={open}
        onOpen={() => setOpened([...opened, member.id])}
      />
    );
  };
  return (
    <ul className={styles.members} aria-label={`Declare round ${view.round + 1}`}>
      {own
        .filter((person) => !large || declares(person) || guards(person))
        .map((member) => row(member, !large || declares(member)))}
      {others.map((member) => row(member, !large))}
    </ul>
  );
}
