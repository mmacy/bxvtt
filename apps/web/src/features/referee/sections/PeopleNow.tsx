/**
 * The people of the adventure on the Now tab: who is for hire in town, who can join the party as a companion, and who
 * joins or leaves when the encounter ends. The Act tab's **Add a companion** shares the list of who can join.
 */
import type { RefereeState } from '@bxvtt/shared/protocol';
import {
  abilityLabel,
  capitalizeFirst,
  castName,
  classInSentence,
  classLevelLabel,
  commandInfo,
  itemCount,
  joinList,
  possessive,
  shareShort,
  wagePhrase,
  withArticle,
  type TextContext,
} from '@bxvtt/shared/text';
import { REFEREE_RING, partyFullReason, tokenClass, useCompany, useFocusRescue, useGame } from '@/app';
import { Badge, Button, Icon, SectionLabel, TokenPortrait, type BadgeTone } from '@/ui';
import {
  className,
  sheetClassName,
  type Applicant,
  type CharacterSheet,
  type CharacterSpec,
  type RetainerCandidate,
} from '../model/adventure';
import { carriedItems } from '../pickers';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import { castDisguise, usePlayersControlCompanions } from '../revealGuard';
import { useCommandReason } from '../useCommandReason';
import type { RefereeData } from '../useReferee';
import people from './People.module.css';
import styles from './sections.module.css';

/**
 * The adventure's character with their class, their level, and the class the players see. When players control
 * companions, they see the true class.
 */
function characterLine(character: CharacterSpec, playersControl: boolean): string {
  const line = classLevelLabel(character.level, className(character.class_id));
  const disguise = playersControl ? null : castDisguise(character);
  if (disguise === null) return line;
  return `${line}, seen as ${withArticle(classInSentence(disguise.shown))}`;
}

/**
 * The class of the token that the players will see once the character joins, so the token stays the same then. The line
 * about the character states the true class.
 */
function shownClass(character: CharacterSpec, playersControl: boolean): string {
  return playersControl ? character.class_id : (character.appears_as ?? character.class_id);
}

/** Someone who isn't in the party, with their class in the ring of a person whom no player orders. */
function StrangerToken({ name, classId }: { name: string; classId: string }) {
  const key = tokenClass(classId);
  return (
    <TokenPortrait
      name={name}
      {...(key === undefined ? {} : { characterClass: key })}
      color={REFEREE_RING}
      size={24}
      showInitials={false}
      decorative
    />
  );
}

type Held = NonNullable<RefereeState['held_commands']>[number];

/** Whether a held change will happen when the encounter ends. */
function stillApplies(state: RefereeState, command: Held): boolean {
  if (command.command_type === 'place_party') return true;
  const memberId = state.joined_characters?.[command.character_ref];
  if (command.command_type === 'join_party') return memberId === undefined;
  // Someone who joins when this encounter ends can leave then too.
  if (memberId === undefined) return isHeld(state, 'join_party', command.character_ref);
  return (state.party.companions ?? []).some((companion) => companion.member_id === memberId);
}

/** Whether a character already waits for the encounter to end, to join the party or to leave it. */
export function isHeld(state: RefereeState, type: Held['command_type'], characterRef: string): boolean {
  return (state.held_commands ?? []).some(
    (command) =>
      command.command_type !== 'place_party' &&
      command.command_type === type &&
      command.character_ref === characterRef,
  );
}

/** Who can still join the party: the adventure's characters who never have. bxapi lets each one join once. */
export function waitingCharacters(data: RefereeData): CharacterSpec[] {
  const joined = data.state?.joined_characters ?? {};
  return (data.adventure?.characters ?? []).filter((character) => !Object.hasOwn(joined, character.id));
}

export interface CastListProps {
  data: RefereeData;
  characters: readonly CharacterSpec[];
}

/**
 * The adventure's characters, each with a button that adds them to the party or a badge that says they joined. During
 * an encounter the button has them join when it ends, because bxapi adds nobody before that.
 */
export function CastList({ data, characters }: CastListProps) {
  const company = useCompany();
  const game = useGame();
  const { run, busy, outcome, clear } = useRefereeCommand();
  const join = useCommandReason('join_party');
  const hold = useCommandReason('hold_until_encounter_ends');
  const rescue = useFocusRescue();
  const playersControl = usePlayersControlCompanions();
  const { state, ctx } = data;
  if (state === null) return null;
  const later = hold.available;
  // bxapi refuses a full party's newcomer now and later. `join` counts that already, and `hold` doesn't.
  const full = game === null ? null : partyFullReason(game);
  const add = (characterRef: string) => {
    const command = { command_type: 'join_party', character_ref: characterRef };
    if (!later) return void run(command);
    // The character's own line says that they wait, so the result would say it twice.
    void run({ command_type: 'hold_until_encounter_ends', command }).then((ok) => {
      if (ok) clear();
    });
  };
  return (
    <div className={styles.form} ref={rescue}>
      <ul className={people.people}>
        {characters.map((character) => {
          const memberId = state.joined_characters?.[character.id];
          const held = memberId === undefined && isHeld(state, 'join_party', character.id);
          const verb = later ? 'Join after encounter' : commandInfo('join_party').button;
          return (
            <li key={character.id} className={people.person}>
              <StrangerToken name={character.name} classId={shownClass(character, playersControl)} />
              <span className={people.name}>{character.name}</span>
              {memberId !== undefined ? (
                <Badge tone="neutral">
                  {company.some((person) => person.id === memberId) ? 'In the party' : 'Has left'}
                </Badge>
              ) : held ? (
                <span />
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${verb}: ${character.name}`}
                  loading={busy}
                  disabled={later ? full !== null : !join.available}
                  disabledReason={later ? full : join.reason}
                  onClick={() => add(character.id)}
                >
                  {verb}
                </Button>
              )}
              <span className={people.about}>
                {characterLine(character, playersControl)}
                {held && (
                  <span className={people.waiting}>
                    {castName(character.id, ctx)} will join the party when the encounter ends.
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

/**
 * The adventure's characters in town, or in a dungeon those who haven't joined. Someone who joins when the encounter ends
 * is on the list of what waits for that, so they aren't here too.
 */
export function Companions({ data, waitingOnly = false }: { data: RefereeData; waitingOnly?: boolean }) {
  const { state } = data;
  const characters = waitingOnly
    ? waitingCharacters(data).filter(({ id }) => state === null || !isHeld(state, 'join_party', id))
    : (data.adventure?.characters ?? []);
  if (characters.length === 0) return null;
  return (
    <section aria-label="Companions" className={styles.form}>
      <SectionLabel level={3}>Companions</SectionLabel>
      <CastList data={data} characters={characters} />
    </section>
  );
}

/**
 * What waits for the encounter to end, each arrival or departure once. bxapi keeps a change that it will drop because
 * the referee has overtaken it: a companion leaves only while they are a companion, and a character joins only once.
 */
export function HeldChanges({
  state,
  adventure,
  ctx,
}: {
  state: RefereeState;
  adventure: RefereeData['adventure'];
  ctx: TextContext;
}) {
  const playersControl = usePlayersControlCompanions();
  const held = new Map(
    (state.held_commands ?? [])
      .filter((command) => stillApplies(state, command))
      .map((command) => [
        command.command_type === 'place_party'
          ? command.command_type
          : `${command.command_type}:${command.character_ref}`,
        command,
      ]),
  );
  if (held.size === 0) return null;
  return (
    <section aria-label="When the encounter ends" className={styles.group}>
      <SectionLabel level={4}>When the encounter ends</SectionLabel>
      <ul className={people.held}>
        {[...held].map(([key, command]) => {
          if (command.command_type === 'place_party')
            return (
              <li key={key}>
                <span>The party goes to town.</span>
              </li>
            );
          const name = castName(command.character_ref, ctx);
          const character = adventure?.characters?.find((entry) => entry.id === command.character_ref);
          return (
            <li key={key}>
              {character !== undefined && (
                <StrangerToken name={name} classId={shownClass(character, playersControl)} />
              )}
              <span>
                {name} {command.command_type === 'join_party' ? 'joins the party.' : 'leaves the party.'}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** `Level 1 Fighter, 1 gp a day, half share`. A wage or a share the adventure leaves out is left out here. */
function hireLine(
  level: number,
  name: string,
  wage: number | null | undefined,
  share: number | null | undefined,
): string {
  return [
    classLevelLabel(level, name),
    ...(wage === null || wage === undefined ? [] : [wagePhrase(wage)]),
    ...(share === null || share === undefined ? [] : [shareShort(share)]),
  ].join(', ');
}

/** Everything a person carries, each kind once: `A sword, 6 torches, and leather armour`. */
function gearPhrase(sheet: CharacterSheet, ctx: TextContext): string {
  const items = carriedItems(sheet, ctx).map((item) =>
    item.kind === 'item' ? itemCount(item.id, item.quantity, ctx) : item.label,
  );
  return items.length === 0 ? 'None' : capitalizeFirst(joinList(items));
}

const SCORES = ['str', 'int', 'wis', 'dex', 'con', 'cha'] as const;

/** Ability scores in the order of a character sheet: `STR 13, INT 9`. */
export function scoresPhrase(scores: Readonly<Record<string, number>>): string {
  return SCORES.flatMap((ability) =>
    scores[ability] === undefined ? [] : [`${abilityLabel(ability, 'short')} ${scores[ability]}`],
  ).join(', ');
}

/** What the players don't know about someone for hire, and whose offers they turned down. */
function ApplicantDetails({ applicant, ctx }: { applicant: Applicant; ctx: TextContext }) {
  const company = useCompany();
  const { character } = applicant;
  const refused = (applicant.refused ?? []).flatMap((id) => {
    const name = company.find((person) => person.id === id)?.name;
    return name === undefined ? [] : [name];
  });
  return (
    <div className={people.applicant}>
      <dl className={people.facts}>
        <dt>Ability scores</dt>
        <dd>{scoresPhrase(character.scores)}</dd>
        <dt>Hit points</dt>
        <dd>{character.max_hp}</dd>
        <dt>Gear</dt>
        <dd>{gearPhrase(character, ctx)}</dd>
      </dl>
      {refused.length > 0 && (
        <p className={styles.prose}>
          {refused.length === 1
            ? `They refused an offer from ${refused[0] ?? ''}.`
            : `They refused offers from ${joinList(refused)}.`}
        </p>
      )}
    </div>
  );
}

function HireHead({
  name,
  classId,
  line,
  state,
  tone,
  opens = false,
}: {
  name: string;
  classId: string;
  line: string;
  state: string;
  tone: BadgeTone;
  opens?: boolean;
}) {
  return (
    <>
      <StrangerToken name={name} classId={classId} />
      <span className={people.name}>
        {name}
        {opens && <Icon name="chevron-right" size={14} className={people.chevron} />}
      </span>
      <Badge tone={tone}>{state}</Badge>
      <span className={people.about}>{line}</span>
    </>
  );
}

/** Someone for hire whom the party found, whose row opens to what the players don't know. */
function ApplicantRow({ applicant, ctx }: { applicant: Applicant; ctx: TextContext }) {
  const { character } = applicant;
  return (
    <li>
      <details className={people.opens}>
        <summary className={people.person}>
          <HireHead
            name={character.name}
            classId={character.class_id}
            line={hireLine(
              character.level,
              sheetClassName(character),
              applicant.wage_cp_per_day,
              applicant.treasure_share_pct,
            )}
            state="Found"
            tone="accent"
            opens
          />
        </summary>
        <ApplicantDetails applicant={applicant} ctx={ctx} />
      </details>
    </li>
  );
}

/** Someone the adventure offers for hire who isn't looking for work now. */
function CandidateRow({ candidate, gone }: { candidate: RetainerCandidate; gone: boolean }) {
  // Nothing in bxapi's state ties a hired retainer to the candidate, who also counts as departed, so the name does.
  const hired = useCompany().some((person) => person.name === candidate.name);
  return (
    <li className={people.person}>
      <HireHead
        name={candidate.name}
        classId={candidate.class_id}
        line={hireLine(
          candidate.level,
          className(candidate.class_id),
          candidate.wage_cp_per_day,
          candidate.treasure_share_pct,
        )}
        state={!gone ? 'Not found' : hired ? 'In the party' : 'Gone'}
        tone="neutral"
      />
    </li>
  );
}

/**
 * The people for hire in the town: those the adventure names, then those whom a search rolled, and what makes hiring
 * harder. Nothing shows when the town has nobody.
 */
export function PeopleForHire({ data }: { data: RefereeData }) {
  const company = useCompany();
  const { state, adventure, ctx } = data;
  if (state === null || adventure === null) return null;
  const applicants = state.hiring?.applicants ?? [];
  const departed = state.hiring?.departed_candidates ?? [];
  const reputation = state.hiring?.reputation ?? {};
  const illWill = state.hiring?.ill_will ?? false;
  const candidates = adventure.town.retainers?.candidates ?? [];
  const rolled = applicants.filter((entry) => !candidates.some((c) => c.id === entry.candidate_id));
  if (candidates.length === 0 && rolled.length === 0) return null;
  const known = company.filter((person) => !person.dead && reputation[person.id] !== undefined);
  return (
    <section aria-label="People for hire" className={styles.form}>
      <SectionLabel level={3}>People for hire</SectionLabel>
      <ul className={people.people}>
        {candidates.map((candidate) => {
          const applicant = applicants.find((entry) => entry.candidate_id === candidate.id);
          return applicant !== undefined ? (
            <ApplicantRow key={candidate.id} applicant={applicant} ctx={ctx} />
          ) : (
            <CandidateRow key={candidate.id} candidate={candidate} gone={departed.includes(candidate.id)} />
          );
        })}
        {rolled.map((applicant) => (
          <ApplicantRow key={applicant.id} applicant={applicant} ctx={ctx} />
        ))}
      </ul>
      {(known.length > 0 || illWill) && (
        <div className={styles.group}>
          {known.map((person) => (
            <p key={person.id} className={styles.prose}>
              {possessive(person.name)} reputation is {modifierText(reputation[person.id] ?? 0)}.
            </p>
          ))}
          {illWill && (
            <p className={styles.prose}>People in {ctx.townName ?? 'town'} bear the party ill will.</p>
          )}
        </div>
      )}
    </section>
  );
}

/** A modifier with a minus sign as wide as a digit: `−1`, or `0`. */
export function modifierText(value: number): string {
  return value < 0 ? `\u2212${Math.abs(value)}` : String(value);
}
