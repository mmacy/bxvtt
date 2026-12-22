/**
 * The Act tab's "Retainers and companions": one item for each person who isn't a player character, with what only the
 * referee knows about them. The referee works by person here, not by command.
 */
import { capitalizeFirst, classLevelLabel, commandInfo, formatCopper, termsPhrase } from '@bxvtt/shared/text';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  kindPhrase,
  PersonToken,
  RevealClassDialog,
  revealSentence,
  useCompany,
  useDisguise,
  useFocusRescue,
  useRefereePerson,
  useTableUi,
  type CompanyEntry,
  type GameCommand,
} from '@/app';
import {
  Accordion,
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Icon,
  NumberInput,
  SectionLabel,
  Select,
  Switch,
  type AccordionItem,
  type IconName,
  type SelectOption,
} from '@/ui';
import { sheetClassName, type CharacterSheet, type RetainerRecord } from '../model/adventure';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import { integerLimits, SchemasGate, useCommandSpecs, type FieldSpecs } from '../schema/useFieldSpecs';
import { NameComma, UnavailableMark } from '../UnavailableMark';
import { useCommandReason } from '../useCommandReason';
import type { RefereeData } from '../useReferee';
import { LabelledChoice } from './formParts';
import { CastList, isHeld, modifierText, waitingCharacters } from './PeopleNow';
import { TermsForm } from './TermsForm';
import people from './People.module.css';
import styles from './sections.module.css';

const PERSON = 'person:';

/** The value of a person's item in the Act tab's accordions. */
export function personItem(memberId: string): string {
  return `${PERSON}${memberId}`;
}

/** How many frames a request waits for the person's item, and how many the item must keep focus for. */
const WAIT_FRAMES = 300;
const HOLD_FRAMES = 4;

/** Whether an open dialog, such as the sheet that is still closing, sits between the reader and an element. */
function behindDialog(element: HTMLElement): boolean {
  return Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).some(
    (dialog) => !dialog.contains(element),
  );
}

/**
 * Moves focus to the item of the person whom another screen asked the panel to open. The item appears once the panel
 * shows the Act tab, and a dialog that closes gives focus back a moment later, so this looks on each frame until the
 * item has kept the focus.
 */
function useFocusRequestedPerson(): void {
  const request = useRefereePerson((s) => s.request);
  const done = useRefereePerson((s) => s.done);
  useEffect(() => {
    if (request === null) return;
    let frame = 0;
    let waited = 0;
    let held = 0;
    const attempt = () => {
      const trigger = Array.from(document.querySelectorAll<HTMLElement>('[data-person]'))
        .find((element) => element.dataset['person'] === request.memberId)
        ?.closest('button');
      const visible =
        trigger !== null &&
        trigger !== undefined &&
        (typeof trigger.checkVisibility !== 'function' || trigger.checkVisibility());
      if (trigger && visible && !behindDialog(trigger)) {
        if (document.activeElement === trigger) {
          held += 1;
        } else {
          held = 0;
          trigger.scrollIntoView({ block: 'start' });
          trigger.focus({ preventScroll: true });
        }
      }
      waited += 1;
      if (held >= HOLD_FRAMES || waited >= WAIT_FRAMES) done();
      else frame = requestAnimationFrame(attempt);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [request, done]);
}

/** A retainer's or a companion's name as the title of their item, with their token. */
function PersonTitle({ person }: { person: CompanyEntry }) {
  return (
    <span className={styles.actionTitle} data-person={person.id}>
      <span className={people.titleToken}>
        <PersonToken id={person.id} person={person} size={24} />
      </span>
      <span>
        {person.name}
        <NameComma />
      </span>
    </span>
  );
}

/** What stands at the end of a person's item: that they desert, their loyalty, or that they are a companion. */
function personMeta(person: CompanyEntry, retainer: RetainerRecord | undefined) {
  if (retainer === undefined) return capitalizeFirst(kindPhrase(person) ?? '');
  if (retainer.deserting)
    return (
      <Badge tone="danger" icon="footprints">
        Deserting
      </Badge>
    );
  return `Loyalty ${retainer.loyalty}`;
}

function xpShare(percent: number): string {
  return percent === 0 ? 'None' : `${percent}% of each award`;
}

/** What a retainer works for, and for whom. */
function RetainerFacts({ person, retainer }: { person: CompanyEntry; retainer: RetainerRecord }) {
  return (
    <dl className={people.facts}>
      <dt>Employer</dt>
      <dd>{person.employer}</dd>
      <dt>Pay</dt>
      <dd>{capitalizeFirst(termsPhrase(retainer.wage_cp_per_day, retainer.treasure_share_pct))}</dd>
      {(retainer.owed_cp ?? 0) > 0 && (
        <>
          <dt>Owed</dt>
          <dd>{formatCopper(retainer.owed_cp ?? 0)}</dd>
        </>
      )}
      <dt>Experience</dt>
      <dd>{xpShare(retainer.xp_share_pct)}</dd>
    </dl>
  );
}

/** What the players don't see of a companion. When a player gives the orders, the sheet has the class and hit points. */
function CompanionFacts({
  person,
  sheet,
  share,
}: {
  person: CompanyEntry;
  sheet: CharacterSheet | undefined;
  share: number | undefined;
}) {
  const disguise = useDisguise(person.id);
  return (
    <dl className={people.facts}>
      {person.member === null && sheet !== undefined && (
        <>
          <dt>Class</dt>
          <dd>{classLevelLabel(sheet.level, sheetClassName(sheet))}</dd>
          {disguise !== null && (
            <>
              <dt>Players see</dt>
              <dd>{disguise.shown}</dd>
            </>
          )}
          <dt>Hit points</dt>
          <dd>
            {sheet.current_hp} of {sheet.max_hp}
          </dd>
        </>
      )}
      {share !== undefined && (
        <>
          <dt>Experience</dt>
          <dd>{xpShare(share)}</dd>
        </>
      )}
    </dl>
  );
}

/**
 * The commands of the group. They share one sender, because a command can take a person's item away or turn it into
 * another kind, and what the command did must still show: under the control that sent it, or above the items once the
 * person has left.
 */
interface Sender {
  /** `quiet` shows only a refusal, for a command whose result the item itself then says. */
  send: (memberId: string, place: Place, command: GameCommand, quiet?: boolean) => Promise<boolean>;
  busy: (memberId: string, place: Place) => boolean;
  /** What the last command did, when it came from one of these places in the person's item. */
  outcome: (memberId: string, places: readonly Place[]) => ReactNode;
}

type Place = 'check' | 'orders' | 'terms' | 'person';

interface PersonProps {
  person: CompanyEntry;
  sender: Sender;
  /** Takes focus when a dialog closes and the person's item has gone. */
  group: RefObject<HTMLElement | null>;
}

function CheckLoyalty({
  specs,
  person,
  sender,
}: {
  specs: FieldSpecs | undefined;
  person: CompanyEntry;
  sender: Sender;
}) {
  const [modifier, setModifier] = useState<number | null>(0);
  const { available, reason } = useCommandReason('check_loyalty');
  const hintId = useId();
  return (
    <div className={people.check}>
      <div className={people.line}>
        <Field label="Modifier">
          <NumberInput
            value={modifier}
            {...integerLimits(specs?.get('modifier'))}
            width={4}
            aria-describedby={hintId}
            onChange={setModifier}
          />
        </Field>
        <Button
          variant="secondary"
          icon="dice"
          loading={sender.busy(person.id, 'check')}
          disabled={!available}
          disabledReason={reason}
          onClick={() =>
            void sender.send(person.id, 'check', {
              command_type: 'check_loyalty',
              member_id: person.id,
              modifier: modifier ?? 0,
            })
          }
        >
          {commandInfo('check_loyalty').button}
        </Button>
      </div>
      <p id={hintId} className={people.hint}>
        A positive number helps them pass. If they fail, they desert.
      </p>
      {sender.outcome(person.id, ['check'])}
    </div>
  );
}

function CommandButton({
  command,
  icon,
  label,
  loading = false,
  onClick,
}: {
  command: string;
  icon: IconName;
  label?: string;
  loading?: boolean;
  onClick: () => void;
}) {
  const { available, reason } = useCommandReason(command);
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={icon}
      loading={loading}
      disabled={!available}
      disabledReason={reason}
      onClick={onClick}
    >
      {label ?? commandInfo(command).button}
    </Button>
  );
}

/** Asks before a retainer or a companion becomes a player character. For a disguised companion it says what that shows. */
function MakePlayerCharacter({
  person,
  sender,
  group,
  owed = 0,
}: PersonProps & { /** What the party owes a retainer, in copper pieces. */ owed?: number }) {
  const [asking, setAsking] = useState(false);
  const disguise = useDisguise(person.id);
  const { employer } = person;
  return (
    <>
      <CommandButton command="make_player_character" icon="user" onClick={() => setAsking(true)} />
      {asking && (
        <ConfirmDialog
          open
          onOpenChange={setAsking}
          title={`Make ${person.name} a player character?`}
          description={
            employer === null
              ? 'From now on, they get a full share of experience, and you can assign them a player under Seats.'
              : owed > 0
                ? `They stop working for ${employer}, and the party no longer owes them ${formatCopper(owed)}.`
                : `They stop working for ${employer}.`
          }
          confirmLabel={commandInfo('make_player_character').button}
          tone={disguise === null ? 'primary' : 'danger'}
          returnFocus={group}
          onConfirm={async () => {
            await sender.send(person.id, 'person', {
              command_type: 'make_player_character',
              member_id: person.id,
            });
          }}
        >
          {disguise === null ? undefined : (
            <p className={styles.prose}>{revealSentence(person.name, disguise)}</p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

/** A button that opens the terms form in place, and takes focus back when the form closes. */
function useTermsForm(): {
  editing: boolean;
  open: () => void;
  close: () => void;
  /** Goes on the button's row, whose first button opened the form. */
  opener: (element: HTMLElement | null) => void;
} {
  const [editing, setEditing] = useState(false);
  const returning = useRef(false);
  const opener = useCallback((element: HTMLElement | null) => {
    if (element === null || !returning.current) return;
    returning.current = false;
    element.querySelector<HTMLElement>('[data-terms] button, button[data-terms]')?.focus();
  }, []);
  return {
    editing,
    open: () => setEditing(true),
    close: () => {
      returning.current = true;
      setEditing(false);
    },
    opener,
  };
}

function RetainerBody({
  person,
  retainer,
  sender,
  group,
  inEncounter,
}: PersonProps & { retainer: RetainerRecord; inEncounter: boolean }) {
  const { editing, open, close, opener } = useTermsForm();
  const specs = useCommandSpecs('check_loyalty');
  const deserting = retainer.deserting ?? false;
  const controlled = retainer.controller_id !== null;
  if (editing)
    return (
      <div className={styles.form}>
        <TermsForm
          memberId={person.id}
          record={retainer}
          inEncounter={inEncounter}
          busy={sender.busy(person.id, 'terms')}
          onSend={(command) =>
            void sender.send(person.id, 'terms', command).then((ok) => {
              if (ok) close();
            })
          }
          onCancel={close}
        />
        {sender.outcome(person.id, ['terms'])}
      </div>
    );
  return (
    <div className={styles.form}>
      <RetainerFacts person={person} retainer={retainer} />
      {!person.dead && !deserting && (
        <SchemasGate state={specs}>
          {(loaded) => <CheckLoyalty specs={loaded.check_loyalty} person={person} sender={sender} />}
        </SchemasGate>
      )}
      <div className={styles.rowActions} ref={opener}>
        <span data-terms="">
          <CommandButton command="set_retainer" icon="edit" onClick={open} />
        </span>
        {/* A deserter takes no orders, and Set terms ends the desertion. */}
        {!deserting && (
          <CommandButton
            command={controlled ? 'revoke_control' : 'grant_control'}
            icon={controlled ? 'referee' : 'user'}
            loading={sender.busy(person.id, 'orders')}
            onClick={() =>
              void sender.send(
                person.id,
                'orders',
                controlled
                  ? { command_type: 'revoke_control', member_id: person.id }
                  : {
                      command_type: 'grant_control',
                      member_id: person.id,
                      character_id: retainer.employer_id,
                    },
              )
            }
          />
        )}
        <MakePlayerCharacter person={person} sender={sender} group={group} owed={retainer.owed_cp ?? 0} />
      </div>
      {/* A failed check leaves its result here too, once the check has gone. */}
      {sender.outcome(person.id, ['terms', 'orders', 'person', ...(deserting ? (['check'] as const) : [])])}
    </div>
  );
}

const REFEREE = 'referee';

/**
 * Runs once a `Select` has closed and has focus again. The Enter that chose the option would otherwise go on to press
 * the button that a dialog focuses, and the dialog would give focus back to an option that has gone. The list gives
 * focus back in a timeout that starts after this one, so this waits for two.
 */
function afterChoice(run: () => void): void {
  setTimeout(() => setTimeout(run));
}

/** The player characters who can give a companion their orders, the living first, each with their player. */
function useOrderOptions(): SelectOption[] {
  const company = useCompany();
  const characters = company.filter((person) => person.kind === 'player_character');
  const option = (person: CompanyEntry): SelectOption => ({
    value: person.id,
    label: person.dead ? `${person.name}, dead` : person.name,
    description: person.orderedBy?.name ?? 'Empty seat',
  });
  return [
    { value: REFEREE, label: 'The referee' },
    ...characters.filter((person) => !person.dead).map(option),
    ...characters.filter((person) => person.dead).map(option),
  ];
}

function CompanionBody({
  person,
  sender,
  group,
  data,
  inEncounter,
}: PersonProps & { data: RefereeData; inEncounter: boolean }) {
  const { editing, open, close, opener } = useTermsForm();
  const { state } = data;
  const record = state?.party.companions?.find((entry) => entry.member_id === person.id);
  const controller = record?.controller_id ?? null;
  const options = useOrderOptions();
  const orders = useCommandReason(controller === null ? 'grant_control' : 'revoke_control');
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const disguise = useDisguise(person.id);
  // A command that would show the players the true class, which waits for the referee to agree.
  const [reveal, setReveal] = useState<{ place: Place; command: GameCommand } | null>(null);
  const ask = (place: Place, command: GameCommand) => {
    if (disguise !== null) setReveal({ place, command });
    else void sendNow(place, command);
  };
  const sendNow = async (place: Place, command: GameCommand) => {
    const ok = await sender.send(person.id, place, command);
    if (ok && place === 'terms') close();
  };
  const dialog = reveal !== null && (
    <RevealClassDialog
      memberId={person.id}
      open
      onOpenChange={(next) => {
        if (!next) setReveal(null);
      }}
      onConfirm={() => sendNow(reveal.place, reveal.command)}
      returnFocus={group}
    />
  );

  if (editing)
    return (
      <div className={styles.form}>
        <TermsForm
          memberId={person.id}
          record={null}
          inEncounter={inEncounter}
          busy={sender.busy(person.id, 'terms')}
          onSend={(command) => ask('terms', command)}
          onCancel={close}
        />
        {sender.outcome(person.id, ['terms'])}
        {dialog}
      </div>
    );
  return (
    <div className={styles.form}>
      <CompanionFacts
        person={person}
        sheet={state?.party.members.find((member) => member.id === person.id)}
        share={record?.xp_share_pct}
      />
      <Field label="Takes orders from">
        <Select
          options={options}
          value={controller ?? REFEREE}
          loading={sender.busy(person.id, 'orders')}
          disabled={!orders.available}
          disabledReason={orders.reason}
          onValueChange={(next) => {
            if (next === (controller ?? REFEREE)) return;
            if (next === REFEREE)
              void sendNow('orders', { command_type: 'revoke_control', member_id: person.id });
            else
              afterChoice(() =>
                ask('orders', { command_type: 'grant_control', member_id: person.id, character_id: next }),
              );
          }}
        />
      </Field>
      {sender.outcome(person.id, ['orders'])}
      <div className={styles.rowActions} ref={opener}>
        <Button size="sm" variant="ghost" icon="book" onClick={() => openSheet(person.id)}>
          Open sheet
        </Button>
        <span data-terms="">
          <CommandButton command="set_retainer" icon="coins" label="Make a retainer" onClick={open} />
        </span>
        <MakePlayerCharacter person={person} sender={sender} group={group} />
        <RemoveCompanion person={person} sender={sender} group={group} data={data} />
      </div>
      {sender.outcome(person.id, ['terms', 'person', 'check'])}
      {dialog}
    </div>
  );
}

/** Asks before a companion leaves the party for good. During an encounter they leave when it ends. */
function RemoveCompanion({ person, sender, group, data }: PersonProps & { data: RefereeData }) {
  const [asking, setAsking] = useState(false);
  const hold = useCommandReason('hold_until_encounter_ends');
  const { state } = data;
  // The command takes the adventure's own ID for the character.
  const characterRef = Object.entries(state?.joined_characters ?? {}).find(([, id]) => id === person.id)?.[0];
  if (state === null || characterRef === undefined) return null;
  if (isHeld(state, 'leave_party', characterRef))
    return (
      <p className={styles.secondaryLine}>{person.name} will leave the party when the encounter ends.</p>
    );
  const later = hold.available;
  const label = later ? 'Leave after encounter' : commandInfo('leave_party').button;
  const command = { command_type: 'leave_party', character_ref: characterRef };
  return (
    <>
      <CommandButton
        command={later ? 'hold_until_encounter_ends' : 'leave_party'}
        icon="footprints"
        label={label}
        onClick={() => setAsking(true)}
      />
      {asking && (
        <ConfirmDialog
          open
          onOpenChange={setAsking}
          title={`Remove ${person.name} from the party?`}
          description="They can't join again. They take their own gear, and coins, treasure, and magic items stay with the party."
          confirmLabel={label}
          tone="danger"
          returnFocus={group}
          onConfirm={async () => {
            await sender.send(
              person.id,
              'person',
              later ? { command_type: 'hold_until_encounter_ends', command } : command,
              // The line that takes the button's place says that they will leave.
              later,
            );
          }}
        />
      )}
    </>
  );
}

/** What makes the party's hiring rolls harder: each living player character's reputation, and the town's ill will. */
function ReputationForm({ specs, data }: { specs: FieldSpecs | undefined; data: RefereeData }) {
  const company = useCompany();
  const { run, outcome, clear } = useRefereeCommand();
  const { min = 0, max = 0 } = integerLimits(specs?.get('reputation'));
  const choices = Array.from({ length: max - min + 1 }, (_, index) => max - index);
  const hiring = data.state?.hiring;
  const characters = company.filter((person) => person.kind === 'player_character' && !person.dead);
  return (
    <div className={styles.form}>
      {characters.map((person) => (
        <LabelledChoice
          key={person.id}
          label={`${person.name}'s reputation`}
          value={String(hiring?.reputation?.[person.id] ?? 0)}
          onChange={(value) =>
            void run({ command_type: 'set_reputation', character_id: person.id, reputation: Number(value) })
          }
          options={choices.map((value) => ({ value: String(value), label: modifierText(value) }))}
        />
      ))}
      <Switch
        label="Ill will"
        description="Every hiring roll in town takes a penalty."
        labelPosition="start"
        checked={hiring?.ill_will ?? false}
        onCheckedChange={(checked) => void run({ command_type: 'set_hiring_ill_will', ill_will: checked })}
      />
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

function Reputation({ data }: { data: RefereeData }) {
  const state = useCommandSpecs('set_reputation');
  return (
    <SchemasGate state={state}>
      {(specs) => <ReputationForm specs={specs.set_reputation} data={data} />}
    </SchemasGate>
  );
}

function ActionTitle({
  icon,
  available,
  children,
}: {
  icon: IconName;
  available: boolean;
  children: ReactNode;
}) {
  return (
    <span className={styles.actionTitle}>
      <Icon name={icon} size={16} className={available ? styles.actionIcon : styles.actionIconOff} />
      <span>
        {children}
        {!available && <NameComma />}
      </span>
    </span>
  );
}

export interface PeopleGroupProps {
  data: RefereeData;
  /** The open item of the Act tab, which every group shares. */
  open: string;
  onOpenChange: (value: string) => void;
}

/**
 * The group: the retainers and companions in marching order, then adding a companion, and then the reputation and ill
 * will that hiring rolls count.
 */
export function PeopleGroup({ data, open, onOpenChange }: PeopleGroupProps) {
  const company = useCompany();
  useFocusRequestedPerson();
  const { run, busy, outcome, clear } = useRefereeCommand();
  const [sent, setSent] = useState<{ memberId: string; place: Place } | null>(null);
  const group = useRef<HTMLElement | null>(null);
  const rescue = useFocusRescue();
  const section = useCallback(
    (element: HTMLElement | null) => {
      group.current = element;
      rescue(element);
    },
    [rescue],
  );
  const join = useCommandReason('join_party');
  const hold = useCommandReason('hold_until_encounter_ends');
  const reputation = useCommandReason('set_reputation');
  const { state, adventure } = data;
  if (state === null) return null;

  const sender: Sender = {
    send: async (memberId, place, command, quiet = false) => {
      if (busy) return false;
      setSent({ memberId, place });
      clear();
      const ok = await run(command);
      if (ok && quiet) clear();
      return ok;
    },
    busy: (memberId, place) => busy && sent?.memberId === memberId && sent.place === place,
    outcome: (memberId, places) =>
      sent !== null && sent.memberId === memberId && places.includes(sent.place) ? (
        <CommandOutcome outcome={outcome} onDismiss={clear} />
      ) : null,
  };
  const inEncounter = state.encounter !== null;
  const hired = company.filter((person) => person.kind !== 'player_character');
  const items = hired.map((person): AccordionItem => {
    const retainer = state.party.retainers?.find((record) => record.member_id === person.id);
    const value = personItem(person.id);
    const props = { person, sender, group, inEncounter };
    return {
      value,
      title: <PersonTitle person={person} />,
      meta: personMeta(person, retainer),
      content:
        open !== value ? null : retainer !== undefined ? (
          <RetainerBody {...props} retainer={retainer} />
        ) : (
          <CompanionBody {...props} data={data} />
        ),
    };
  });
  if ((adventure?.characters ?? []).length > 0) {
    const waiting = waitingCharacters(data);
    const available = join.available || hold.available;
    items.push({
      value: 'add-companion',
      title: (
        <ActionTitle icon="plus" available={available}>
          {commandInfo('join_party').label}
        </ActionTitle>
      ),
      meta: available ? undefined : <UnavailableMark />,
      content:
        open !== 'add-companion' ? null : (
          <>
            {waiting.length === 0 && (
              <p className={styles.secondaryLine}>Everyone who can join has joined.</p>
            )}
            <CastList data={data} characters={waiting} />
          </>
        ),
    });
  }
  items.push({
    value: 'reputation',
    title: (
      <ActionTitle icon="flag" available={reputation.available}>
        Reputation and ill will
      </ActionTitle>
    ),
    meta: reputation.available ? undefined : <UnavailableMark />,
    content: open !== 'reputation' ? null : <Reputation data={data} />,
  });
  return (
    <section ref={section} tabIndex={-1} aria-label="Retainers and companions" className={people.group}>
      <SectionLabel level={3}>Retainers and companions</SectionLabel>
      {/* What happened to someone who has left has no item to show under. */}
      {sent !== null && !hired.some((person) => person.id === sent.memberId) && (
        <CommandOutcome outcome={outcome} onDismiss={clear} />
      )}
      <Accordion type="single" value={open} onValueChange={onOpenChange} items={items} />
    </section>
  );
}
