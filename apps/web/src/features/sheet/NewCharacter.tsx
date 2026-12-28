import type { Rejection } from '@bxvtt/shared/bxapi';
import { RECRUIT_COMMANDS, type Member } from '@bxvtt/shared/protocol';
import { abilityLabel, classLabel, describeRejectionsText, spellName } from '@bxvtt/shared/text';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import {
  recruitKey,
  useAlone,
  useAuthors,
  useAwayPeople,
  useCanSend,
  useMembers,
  useNoReferee,
  usePlayerView,
  useRuleTable,
  useSendCommand,
  useShownMode,
  useSpellCatalog,
  useStoryFeed,
  useTableUi,
  useTableUser,
  useTextContext,
  type SendResult,
} from '@/app';
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  isShown,
  RadioGroup,
  StatBox,
  StatusLine,
  Stepper,
  TextInput,
} from '@/ui';
import { storyLine } from '../feed';
import { AdjustStep } from '../wizard/AdjustStep';
import { characterNameProblem } from '../wizard/characterName';
import { adjustedScores, STEP_LABELS, type Adjustment, type Alignment } from '../wizard/draft';
import { AlignmentChoice, FirstSpells, LanguageChoice } from '../wizard/IdentityStep';
import { ABILITIES, headlineModifier, isAbilityTables, readScores } from '../wizard/tables';
import { tradeContinueBlock, tradeStatus, type LimitsState } from '../wizard/tradeControls';
import wizard from '../wizard/wizard.module.css';
import { useClassDetail } from './catalogs';
import { focusWhenSettled, memberRowButton } from './focusAfter';
import { hasNoLivingCharacter } from './joinGame';
import styles from './waiting.module.css';

const STEPS = [
  { id: 'roll', label: STEP_LABELS.roll },
  { id: 'class', label: STEP_LABELS.class },
];

const NO_TRADE: Adjustment = { lowered: {}, raised: {} };

/** What a person chose for one set of ability scores. A friend's roll replaces the scores, and these choices go with them. */
interface Choices {
  /** The scores that the choices are for, from [`recruitKey`][recruitKey]. */
  recruit: string | null;
  classId: string | null;
  adjustment: Adjustment;
  spells: string[];
  languages: string[];
  /** Whether the person pressed **Add to party** with something missing. */
  showErrors: boolean;
}

/** A command that failed, over the reason. */
interface Failure {
  /** The scores that were on screen. */
  recruit: string | null;
  /** What failed, or `null` when the detail says it all. */
  title: string | null;
  detail: string;
}

/** Whether the viewer plays nobody alive in a game that they share with friends. */
export function useNeedsCharacter(
  mySeats: readonly string[],
  party: Parameters<typeof hasNoLivingCharacter>[1],
): boolean {
  const alone = useAlone();
  return !alone && hasNoLivingCharacter(mySeats, party);
}

/** When a person with no character can add one, while the party is out of town. */
export const WHEN_TO_ADD = 'You can add a character only in town.';

/**
 * The card for a person with no character, at the top of the party panel: a button in town, and when to come back anywhere
 * else.
 *
 * @param mode - The mode the panel shows.
 * @param second - Whether a character of theirs who can come back is above the card. They then read nothing more, and the
 *   button isn't the main one.
 */
export function NoCharacterCard({ mode, second = false }: { mode: string; second?: boolean }) {
  return (
    <section className={styles.ownCard} aria-label="Your characters">
      {mode !== 'town' ? (
        <p className={styles.empty}>{WHEN_TO_ADD}</p>
      ) : (
        !second && <p className={styles.empty}>You have no living character in the party.</p>
      )}
      {mode === 'town' && <NewCharacter variant={second ? 'secondary' : 'primary'} />}
    </section>
  );
}

/** The game's reasons as one text, or `null` with none. */
function useReasonText(): (rejections: readonly Rejection[] | undefined, command: string) => string | null {
  const ctx = useTextContext();
  return (rejections, command) =>
    rejections === undefined || rejections.length === 0
      ? null
      : describeRejectionsText([...rejections], ctx, { command });
}

/**
 * **Add a character** in the town of a game with no referee, which opens {@link NewCharacterOverlay}.
 *
 * @param variant - `primary` where the button is the panel's main one, for a person with no character.
 */
export function NewCharacter({ variant = 'ghost' }: { variant?: 'primary' | 'secondary' | 'ghost' }) {
  const view = usePlayerView();
  const setOpen = useTableUi((s) => s.setNewCharacterOpen);
  const permission = useCanSend('roll_recruit');
  const reason = useReasonText();
  // Scores that wait can still be given a class, so a refused roll disables the button only when none do.
  const blocked =
    permission.reason ??
    (view?.town_recruit ? null : reason(view?.town_roll_recruit_rejections, 'roll_recruit'));
  return (
    <div data-new-character="">
      <Button
        size="sm"
        variant={variant}
        icon="plus"
        disabled={blocked !== null}
        disabledReason={blocked}
        onClick={() => setOpen(true)}
      >
        Add a character
      </Button>
    </div>
  );
}

/** Where focus goes when the dialog closes after the button that opened it has gone, as when the window's width changed. */
const OPENER: RefObject<HTMLElement | null> = {
  get current() {
    const button = document.querySelector<HTMLElement>('[data-new-character] button');
    return isShown(button) ? button : document.querySelector<HTMLElement>('main');
  },
};

/**
 * The dialog that adds a character, in two steps: `roll_recruit` rolls ability scores, and `enrol_recruit` makes them a
 * party member. The shell renders it, so it stays with what the person entered when the party column becomes a drawer. It
 * closes when the party leaves town.
 *
 * The game holds one set of scores for the whole party, so everyone who opens the dialog sees the same scores, after a
 * reload too. A new roll replaces them, and with them whatever a friend had chosen for the old ones. Focus moves to the new
 * member's name after an add.
 */
export function NewCharacterOverlay() {
  const open = useTableUi((s) => s.newCharacterOpen);
  const setOpen = useTableUi((s) => s.setNewCharacterOpen);
  const noReferee = useNoReferee();
  const inTown = useShownMode() === 'town' && noReferee;
  useEffect(() => {
    if (!inTown) setOpen(false);
  }, [inTown, setOpen]);
  return open && inTown ? <NewCharacterDialog onClose={() => setOpen(false)} /> : null;
}

/**
 * What a friend did to the scores while the dialog is open, or `null`. The dialog covers the line beside the actions, which
 * says it too, and the friend's act clears what the viewer chose.
 */
function useFriendsRecruit(): {
  person: { name: string; color?: string };
  /** The person's name, for a sentence that doesn't say it. */
  label: string;
  text: string;
} | null {
  const { entries } = useStoryFeed();
  const [opened] = useState(() => entries.at(-1)?.seq ?? 0);
  const me = useTableUser()?.id ?? null;
  const authorOf = useAuthors();
  const ctx = useTextContext();
  const act = entries.findLast(
    (entry) => entry.kind === 'game' && RECRUIT_COMMANDS.has(entry.command_type ?? ''),
  );
  if (act?.kind !== 'game' || act.seq <= opened || act.user_id === me) return null;
  const person = authorOf(act.user_id);
  if (person === null) return null;
  // The line that says whose the scores are tells of a roll.
  if (act.command_type === 'roll_recruit') return null;
  const text = storyLine(act, ctx);
  return text === null ? null : { person, label: person.name, text };
}

/**
 * The friend whose scores wait, or `null` when they are the viewer's or anyone's: the friend who rolled them is away or
 * has left the game, or the story that the page has doesn't have the roll. The game can arrive before the story's entry
 * for it, and a restored save has older scores than the newest roll, so the entry is the one with these dice. The game
 * takes the commands from anyone, so this is an agreement among the people at the game and no rule.
 *
 * @param key - What tells the scores that wait from others, or `null` when none do.
 */
function useRoller(key: string | null): Member | null {
  const { entries } = useStoryFeed();
  const members = useMembers();
  const away = useAwayPeople();
  const me = useTableUser()?.id ?? null;
  if (key === null) return null;
  const roll = entries.findLast(
    (entry) =>
      entry.kind === 'game' &&
      entry.events.some((event) => event.event_type === 'recruit_rolled' && recruitKey(event) === key),
  );
  if (roll === undefined || roll.user_id === null || roll.user_id === me) return null;
  if (away.some((person) => person.user_id === roll.user_id)) return null;
  return members.find((member) => member.user_id === roll.user_id) ?? null;
}

/** Whether the game refused because the party or the adventure takes nobody else. */
function isAboutRoom(result: SendResult): boolean {
  if (result.status === 'refused')
    return result.rejections.some(({ code }) => code === 'town.recruit.party_full' || code === 'party.full');
  return result.status === 'error' && result.problem.code === 'party_invalid';
}

function NewCharacterDialog({ onClose }: { onClose: () => void }) {
  const view = usePlayerView();
  const ctx = useTextContext();
  const reason = useReasonText();
  const { send, pending, pendingType } = useSendCommand();
  const mayRoll = useCanSend('roll_recruit');
  const mayEnrol = useCanSend('enrol_recruit');
  const abilityTable = useRuleTable('abilities');
  const tables = isAbilityTables(abilityTable.data) ? abilityTable.data : null;
  const spellCatalog = useSpellCatalog().data;
  const classHeading = useId();
  const tradeHeading = useId();
  const dayLine = useId();
  const scoresGroup = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const classPart = useRef<HTMLElement>(null);
  const alignmentPart = useRef<HTMLDivElement>(null);
  const spellPart = useRef<HTMLDivElement>(null);
  const friendsAct = useFriendsRecruit();

  const recruit = view?.town_recruit ?? null;
  const key = recruitKey(recruit);
  const roller = useRoller(key);
  // The scores that the open question would replace. It goes when they do, and when they become anyone's.
  const [replacing, setReplacing] = useState<string | null>(null);
  if (replacing !== null && (roller === null || replacing !== key)) setReplacing(null);
  const rollerLine = roller === null ? null : `${roller.name} rolled these scores.`;
  const news = roller === null || rollerLine === null ? friendsAct : { person: roller, text: rollerLine };
  const scores = readScores(recruit?.ability_rolls.scores);
  const [name, setName] = useState('');
  const [alignment, setAlignment] = useState<Alignment | null>(null);
  const [stored, setStored] = useState<Choices | null>(null);
  const [failed, setFailed] = useState<Failure | null>(null);

  const choices: Choices =
    stored !== null && stored.recruit === key
      ? stored
      : { recruit: key, classId: null, adjustment: NO_TRADE, spells: [], languages: [], showErrors: false };
  const choose = (changes: Partial<Choices>) => setStored({ ...choices, ...changes });
  const failure = failed !== null && failed.recruit === key ? failed : null;

  const refusals = view?.town_enrol_recruit_rejections ?? {};
  const reasons = (recruit?.classes ?? []).map((entry) => ({
    id: entry.class_id,
    reason: reason(refusals[entry.class_id], 'enrol_recruit'),
  }));
  const [first] = reasons;
  const everyClass =
    first !== undefined && first.reason !== null && reasons.every((entry) => entry.reason === first.reason)
      ? first.reason
      : null;
  const chosen =
    recruit?.classes.find(
      (entry) =>
        entry.class_id === choices.classId &&
        reasons.find((other) => other.id === entry.class_id)?.reason === null,
    ) ?? null;
  const classEntry = useClassDetail(chosen?.class_id ?? null);

  // The engine states the limits of a trade and has no check of one before the character joins, so the step shows no verdict.
  const limits: LimitsState =
    chosen === null ? { status: 'loading' } : { status: 'ready', limits: chosen.adjustment };
  const trade = tradeContinueBlock(tradeStatus(limits, choices.adjustment, 'failed'));
  const intelligence = scores === null ? null : adjustedScores(scores, choices.adjustment).int;
  const extraLanguages =
    intelligence === null ? 0 : (recruit?.extra_languages_by_int[String(intelligence)] ?? 0);

  const nameProblem = characterNameProblem(name);
  const rollBlock = mayRoll.reason ?? reason(view?.town_roll_recruit_rejections, 'roll_recruit');
  const addBlock =
    mayEnrol.reason ?? rollerLine ?? everyClass ?? (chosen === null ? null : (trade?.reason ?? null));

  /** Shows why a command failed. After a friend's roll the scores differ, and the friend's line says so instead. */
  const fail = (title: string, result: SendResult) => {
    if (result.status === 'accepted') return;
    const detail = result.status === 'error' ? result.problem.detail : result.message;
    // That there is no room says it all, so nothing stands above it.
    if (detail !== null) setFailed({ recruit: key, title: isAboutRoom(result) ? null : title, detail });
  };

  const roll = async () => {
    setFailed(null);
    const result = await send({ command_type: 'roll_recruit' }, { display: 'inline' });
    if (result.status !== 'accepted') return fail("Couldn't roll ability scores", result);
    scoresGroup.current?.focus();
  };

  const add = async () => {
    setFailed(null);
    const spellsMissing = chosen !== null && choices.spells.length !== chosen.starting_spell_count;
    if (nameProblem !== null || chosen === null || alignment === null || spellsMissing) {
      choose({ showErrors: true });
      // The part that misses something can be out of sight, so focus goes to the first one.
      if (nameProblem !== null) nameInput.current?.focus();
      else {
        const part = chosen === null ? classPart : alignment === null ? alignmentPart : spellPart;
        part.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
      }
      return;
    }
    const { adjustment } = choices;
    const traded = Object.keys(adjustment.lowered).length + Object.keys(adjustment.raised).length > 0;
    const result = await send(
      {
        command_type: 'enrol_recruit',
        name: name.trim(),
        class_id: chosen.class_id,
        alignment,
        adjustment: traded ? adjustment : null,
        starting_spell_ids: choices.spells,
        extra_languages: choices.languages,
      },
      { display: 'inline' },
    );
    if (result.status !== 'accepted') return fail(`Couldn't add ${name.trim()}`, result);
    const joined = result.result.events.find((event) => event.event_type === 'member_added');
    onClose();
    if (joined !== undefined && 'character_id' in joined) {
      const memberId = joined.character_id;
      focusWhenSettled(() => memberRowButton(memberId));
    }
  };

  const footer = (
    <>
      <p id={dayLine} className={styles.rollDay}>
        Each roll takes a day.
      </p>
      {recruit === null ? (
        <Button
          variant="primary"
          icon="dice"
          loading={pendingType === 'roll_recruit'}
          disabled={rollBlock !== null}
          disabledReason={rollBlock}
          aria-describedby={dayLine}
          onClick={() => void roll()}
        >
          Roll ability scores
        </Button>
      ) : (
        <Button
          variant="secondary"
          icon="dice"
          loading={pendingType === 'roll_recruit'}
          disabled={rollBlock !== null || pending}
          disabledReason={rollBlock}
          aria-describedby={dayLine}
          onClick={() => (roller === null ? void roll() : setReplacing(key))}
        >
          Roll again
        </Button>
      )}
      {recruit !== null && (
        <Button
          variant="primary"
          loading={pendingType === 'enrol_recruit'}
          disabled={addBlock !== null || pending}
          disabledReason={addBlock}
          onClick={() => void add()}
        >
          Add to party
        </Button>
      )}
    </>
  );

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      title="Add a character"
      description="A new character arrives with coin and no gear."
      size="lg"
      footer={footer}
      dismissOnOutsideClick={false}
      returnFocus={OPENER}
    >
      <div className={wizard.stepBody}>
        <div>
          <Stepper steps={STEPS} current={recruit === null ? 0 : 1} aria-label="Add a character" />
          <StatusLine
            className={styles.news}
            person={news?.person}
            label={news === friendsAct ? friendsAct?.label : undefined}
            announce="status"
          >
            {news?.text}
          </StatusLine>
        </div>
        {roller !== null && (
          <ConfirmDialog
            open={replacing !== null}
            onOpenChange={(next) => setReplacing(next ? key : null)}
            title={`Replace ${roller.name}'s scores?`}
            confirmLabel="Roll again"
            onConfirm={roll}
          />
        )}
        {failure !== null && (
          <Banner tone="warning" title={failure.title ?? undefined}>
            {failure.detail}
          </Banner>
        )}
        {recruit !== null && scores !== null && (
          <>
            <div
              ref={scoresGroup}
              tabIndex={-1}
              role="group"
              aria-label="Ability scores"
              className={wizard.reviewAbilities}
            >
              {ABILITIES.map((ability) => (
                <StatBox
                  key={ability}
                  abbreviation={abilityLabel(ability, 'short')}
                  name={abilityLabel(ability)}
                  score={scores[ability]}
                  modifier={tables ? headlineModifier(tables, ability, scores[ability]) : undefined}
                  prime={classEntry.data?.prime_requisites.includes(ability) ?? false}
                />
              ))}
            </div>
            <Field label="Name" required error={choices.showErrors ? (nameProblem ?? undefined) : undefined}>
              <TextInput
                ref={nameInput}
                value={name}
                maxLength={100}
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <div className={wizard.identityGrid}>
              <section ref={classPart} className={wizard.fieldset} aria-labelledby={classHeading}>
                <h3 id={classHeading} className={wizard.subTitle}>
                  Class
                </h3>
                <RadioGroup
                  aria-labelledby={classHeading}
                  value={chosen?.class_id ?? ''}
                  onValueChange={(classId) =>
                    choose({ classId, adjustment: NO_TRADE, spells: [], languages: [] })
                  }
                  options={reasons.map((entry) => ({
                    value: entry.id,
                    label: classLabel(entry.id),
                    disabled: entry.reason !== null,
                    ...(entry.reason !== null && everyClass === null ? { description: entry.reason } : {}),
                  }))}
                />
                {choices.showErrors && chosen === null && (
                  <p className={wizard.fieldError}>Choose a class.</p>
                )}
              </section>
              <div ref={alignmentPart}>
                <AlignmentChoice
                  alignment={alignment}
                  onAlignment={setAlignment}
                  showErrors={choices.showErrors}
                />
              </div>
            </div>
            {chosen?.adjustment.can_trade === true && (
              <section className={wizard.fieldset} aria-labelledby={tradeHeading}>
                <h3 id={tradeHeading} className={wizard.subTitle}>
                  {STEP_LABELS.adjust}
                </h3>
                <AdjustStep
                  scores={scores}
                  adjustment={choices.adjustment}
                  onChange={(adjustment) => choose({ adjustment, languages: [] })}
                  detail={classEntry.data}
                  detailFailed={classEntry.failed}
                  tables={tables}
                  check={{ status: 'failed' }}
                  limits={limits}
                  onRetry={() => undefined}
                  classId={chosen.class_id}
                />
              </section>
            )}
            {chosen !== null && chosen.starting_spell_count > 0 && (
              <div ref={spellPart}>
                <FirstSpells
                  bookSize={chosen.starting_spell_count}
                  offered={chosen.starting_spell_ids.map(
                    (id) =>
                      spellCatalog?.find((spell) => spell.id === id) ?? { id, name: spellName(id, ctx) },
                  )}
                  spells={choices.spells}
                  onSpells={(spells) => choose({ spells })}
                  showErrors={choices.showErrors}
                />
              </div>
            )}
            {chosen !== null && extraLanguages > 0 && (classEntry.data !== null || classEntry.failed) && (
              <LanguageChoice
                detail={classEntry.data}
                extraLanguages={extraLanguages}
                choosable={chosen.extra_language_ids.map((id) => ({
                  id,
                  name: recruit.language_names[id] ?? id,
                }))}
                languages={choices.languages}
                onLanguages={(languages) => choose({ languages })}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
