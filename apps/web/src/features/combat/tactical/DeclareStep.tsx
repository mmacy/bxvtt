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
import { useIsReferee, useTextContext, type CompanyEntry } from '@/app';
import { mightNotHappen } from '../confusion';
import { isConfused, type BattlePerson } from '../people';
import { refusalTexts } from '../model';
import { FULL_ROWS } from '../rowOrder';
import {
  useDeclareCommands,
  useMyCombatants,
  useShownPeople,
  useTacticalSlice,
  useTacticalView,
} from './hooks';
import { MemberBadge, MemberLine } from './MemberLine';
import {
  declarationState,
  declarationSummary,
  hasSomethingToDeclare,
  isDeclared,
  memberStatus,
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

/** Whether a guard against a gaze is all that the person can declare. */
function guardsOnly(option: TacticalDeclarationOption | undefined, person: CompanyEntry): boolean {
  return !hasSomethingToDeclare(option) && !person.deserting && (option?.gaze_defenses.length ?? 0) > 0;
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
 * One person's card, or with `short` one line: the token, the name, the status, and the hit points. The line opens into
 * the card, for a guard against a gaze, or for a referee who declares for a player who is away. The card then takes the
 * focus that the line's button had, and the same button closes it again.
 *
 * @param props.onClose - Closes the card again. A card that shows without anyone opening it has none.
 * @param props.chevrons - Whether a line in the list has the button that opens it, so the other lines keep its space.
 */
function DeclareRow({
  fighter,
  short = false,
  opened = false,
  onOpen,
  onClose,
  chevrons = false,
}: {
  fighter: BattlePerson;
  short?: boolean;
  opened?: boolean;
  onOpen: () => void;
  onClose?: () => void;
  chevrons?: boolean;
}) {
  const member = fighter.person;
  const view = useTacticalView();
  const { state, fresh } = useTacticalSlice();
  const mine = useMyCombatants();
  const isReferee = useIsReferee();
  const ctx = useTextContext();
  const declare = useDeclareCommands();
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!opened) return;
    const buttons = [...(row.current?.querySelectorAll('button') ?? [])];
    buttons.find((button) => button.closest('[data-member-line]') === null)?.focus();
  }, [opened]);
  const editing = useTacticalUi((s) => s.editing.includes(member.id));
  const setEditing = useTacticalUi((s) => s.setEditing);
  const isSelected = useTacticalUi((s) => s.selected === member.id);
  if (!state || view === null) return null;
  const place = memberStatus(view, member.id);
  const noChevron = chevrons && (
    <span className={styles.chevronSpace} data-chevron-space="" aria-hidden="true" />
  );
  // Someone who fell, left, or waits to enter has nothing to do with this round's declarations.
  if (member.dead || place !== null)
    return (
      <li className={styles.declareShort} aria-label={member.name}>
        <MemberLine fighter={fighter} status={place}>
          <MemberBadge person={member} status={place} />
          {noChevron}
        </MemberLine>
      </li>
    );
  const option = state.options?.members.find((entry) => entry.character_id === member.id);
  const declaration = state.declarations[member.id];
  const status = declarationState(declaration);
  const something = hasSomethingToDeclare(option);
  // A member whose only choice is a guard against a gaze has nothing to decide, so the row shows the guard alone.
  const onlyGuard = guardsOnly(option, member);
  const refusal = refusalTexts(state.refusals, ctx).byMember[member.id]?.[0];
  const yours = mine.includes(member.id);
  const waiting = declare.pending || !fresh;
  // What a confused member declares might not happen, so nothing asks for it: the row has no decision to make.
  const confused = isConfused(member);

  const store = async (body: TacticalDeclarationBody) => {
    // Clearing every field returns a declared member to undecided, and a member who hasn't decided stays so.
    if (!isDeclared(body)) {
      if (status !== 'declared') return;
      if (confused) onOpen();
      await declare.clear(member.id);
      return;
    }
    await declare.store(member.id, body);
  };
  const clear = () => {
    // Without the declaration, a confused member's card would close under the person who uses it.
    if (confused) onOpen();
    void declare.clear(member.id);
  };
  const nothing = async () => {
    setEditing(member.id, false);
    await declare.store(member.id, {});
  };

  // The line and the open card hold the same button in the same place, so it keeps the focus when it closes the card.
  const toggle =
    short && yours && (something || onlyGuard) ? (
      <IconButton
        icon="chevron-down"
        size="sm"
        label={`Declare for ${member.name}`}
        aria-expanded={false}
        className={styles.memberSheet}
        onClick={onOpen}
      />
    ) : !short && onClose ? (
      <IconButton
        icon="chevron-up"
        size="sm"
        label={`Close ${member.name}'s choices`}
        aria-expanded
        className={styles.memberSheet}
        onClick={onClose}
      />
    ) : null;
  const header = (beside: React.ReactNode = null) => (
    <MemberLine
      fighter={fighter}
      status={confused ? 'confused' : null}
      className={cx(!short && styles.declareLine)}
    >
      {member.deserting && <Badge tone="danger">Deserting</Badge>}
      {confused && <Badge tone="warning">Confused</Badge>}
      {beside}
      {toggle ?? (short && noChevron)}
    </MemberLine>
  );

  const mightNot = confused && yours && something && (
    <p className={styles.hint}>{mightNotHappen(member.name)}</p>
  );

  let status_: React.ReactNode;
  if (member.companion !== null && !yours) {
    // Only a referee with the lens on sees what the companion can declare and what they declared. Everyone else sees
    // whether the referee has. Starting the round doesn't wait for the referee, so nothing says that it does. A
    // declaration that the game refuses doesn't count.
    status_ =
      isReferee && !confused ? (
        <span className={styles.hint}>Turn on the referee lens to declare for {member.name}.</span>
      ) : state.declared.includes(member.id) && !refusal ? (
        <Badge>Declared</Badge>
      ) : null;
  } else if (refusal) {
    status_ = <span className={styles.danger}>{`Won't work: ${refusal}`}</span>;
  } else if (confused && status !== 'declared') {
    status_ = null;
  } else if (!yours || short) {
    // Another person's member whose only choice is a guard shows the name alone until a guard is stored: "Nothing to
    // declare" is false, because the owner can still guard, and the starter needs nothing from that player.
    status_ =
      !something && status === 'undecided' ? (
        onlyGuard || member.deserting ? null : (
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
        {header(status_)}
      </li>
    );

  // A deserter in melee declares only the retreat, and has nothing to declare anywhere else.
  if (member.deserting)
    return (
      <li ref={row} className={styles.declareRow} aria-label={member.name}>
        {header()}
        {mightNot}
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
                onClick={clear}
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
    (status !== 'nothing' || editing || onlyGuard || confused) &&
    (something || option.gaze_defenses.length > 0);
  return (
    <li ref={row} className={styles.declareRow} aria-label={member.name}>
      {header()}
      {mightNot}
      {status_}
      {yours && !confused && !something && !onlyGuard && status === 'undecided' && (
        <Badge appearance="outline">Nothing to declare</Badge>
      )}
      {yours && !confused && something && status === 'nothing' && !editing && (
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
            onClick={clear}
          />
        </div>
      )}
      {yours && !confused && something && status === 'undecided' && (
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
 * The whole party and what they declared, the people whose orders this person gives first, and whoever isn't on the
 * field last. In a large party everyone else has one line, and so has each of the person's own people who has nothing to
 * declare but a guard against a gaze. In a party of any size, a deserter who can't retreat has one line, and so has a
 * confused member until someone declares for them.
 */
export function DeclareStep({ fighters }: { fighters: readonly BattlePerson[] }) {
  const view = useTacticalView();
  const people = useShownPeople();
  const mine = useMyCombatants();
  const [opened, setOpened] = useState<readonly string[]>([]);
  const { state } = useTacticalSlice();
  if (view === null) return null;
  if (state?.unavailable)
    return (
      <p className={styles.hint}>The choices for round {roundToShow(view)} didn&apos;t load. Trying again.</p>
    );
  const onField = new Set(partyOnField(view));
  const members = fighters.filter(({ person }) => onField.has(person.id));
  const away = fighters.filter(({ person }) => !onField.has(person.id));
  const large = members.length > FULL_ROWS;
  const own = members.filter(({ person }) => people.isOwn(person.id));
  const others = members.filter(({ person }) => !people.isOwn(person.id));
  const optionOf = (person: CompanyEntry) =>
    state?.options?.members.find((entry) => entry.character_id === person.id);
  const declares = (person: CompanyEntry) =>
    state?.declarations[person.id] !== undefined || hasSomethingToDeclare(optionOf(person));
  const layoutOf = (person: CompanyEntry) => {
    const confused = isConfused(person);
    const card =
      confused && !person.deserting
        ? // The declaration has no room on one line beside the name and Confused, so everyone sees the card.
          isDeclared(state?.declarations[person.id])
        : people.isOwn(person.id) && declares(person);
    const line = !card && (large || person.deserting || confused);
    const open = opened.includes(person.id);
    const option = optionOf(person);
    return {
      open,
      short: line && !open,
      // The person opens the line into the card and closes it again, when the card has something to choose.
      opens:
        line && mine.includes(person.id) && (hasSomethingToDeclare(option) || guardsOnly(option, person)),
    };
  };
  const chevrons = members.some(({ person }) => !person.dead && layoutOf(person).opens);
  const row = (fighter: BattlePerson) => {
    const { id } = fighter.person;
    const { open, short, opens } = layoutOf(fighter.person);
    return (
      <DeclareRow
        key={id}
        fighter={fighter}
        short={short}
        opened={open}
        onOpen={() => setOpened((ids) => (ids.includes(id) ? ids : [...ids, id]))}
        onClose={open && opens ? () => setOpened((ids) => ids.filter((entry) => entry !== id)) : undefined}
        chevrons={chevrons}
      />
    );
  };
  return (
    <ul className={styles.members} aria-label={`Declare round ${view.round + 1}`}>
      {[...own, ...others, ...away].map(row)}
    </ul>
  );
}
