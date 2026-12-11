/**
 * The declare step of a battle on the grid: between rounds, one row for each member on the field. A member's owner
 * (and the referee) sets what the preview offers, and a field's value is stored as soon as it changes. Everyone
 * else reads a status.
 */
import type { MemberView, TacticalDeclaration, TacticalDeclarationOption } from '@bxvtt/shared/bxapi';
import type { TacticalDeclarationBody } from '@bxvtt/shared/protocol';
import { battleMoveLabel, itemNoun, spellFormName } from '@bxvtt/shared/text';
import { Avatar, Accordion, Badge, Button, Field, IconButton, Select, type SelectOption } from '@/ui';
import { useTextContext } from '@/app';
import { useCombatPeople } from '../people';
import { refusalTexts } from '../model';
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
  member: MemberView;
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

/** One member's row. */
function DeclareRow({ member }: { member: MemberView }) {
  const { state, fresh } = useTacticalSlice();
  const mine = useMyCombatants();
  const people = useCombatPeople();
  const ctx = useTextContext();
  const declare = useDeclareCommands();
  const editing = useTacticalUi((s) => s.editing.includes(member.id));
  const setEditing = useTacticalUi((s) => s.setEditing);
  const isSelected = useTacticalUi((s) => s.selected === member.id);
  if (!state) return null;
  const option = state.options?.members.find((entry) => entry.character_id === member.id);
  const declaration = state.declarations[member.id];
  const status = declarationState(declaration);
  const something = hasSomethingToDeclare(option);
  // A member whose only choice is a guard against a gaze has nothing to decide, so the row shows the guard alone.
  const onlyGuard = !something && (option?.gaze_defenses.length ?? 0) > 0;
  const owner = people.ownerOf(member.id);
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
      {owner && <Avatar name={owner.name} color={owner.color} size="xs" decorative />}
      <strong className={styles.name}>{member.name}</strong>
    </div>
  );

  let status_: React.ReactNode;
  if (refusal) {
    status_ = <span className={styles.danger}>{`Won't work: ${refusal}`}</span>;
  } else if (!yours) {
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

  const showFields =
    yours &&
    option &&
    (status !== 'nothing' || editing || onlyGuard) &&
    (something || option.gaze_defenses.length > 0);
  return (
    <li className={styles.declareRow} aria-label={member.name}>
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

/** Every member on the field and what they declared. */
export function DeclareStep({ party }: { party: readonly MemberView[] }) {
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  if (view === null) return null;
  if (state?.unavailable)
    return (
      <p className={styles.hint}>The choices for round {roundToShow(view)} didn&apos;t load. Trying again.</p>
    );
  const onField = new Set(partyOnField(view));
  const members = party.filter((member) => onField.has(member.id));
  return (
    <ul className={styles.members} aria-label={`Declare round ${view.round + 1}`}>
      {members.map((member) => (
        <DeclareRow key={member.id} member={member} />
      ))}
    </ul>
  );
}
