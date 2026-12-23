import type { AbilityTables } from '@bxvtt/shared/bxapi';
import { isProblem } from '@bxvtt/shared/client';
import type {
  AbilityRoll,
  AdjustmentLimits,
  CharacterRequest,
  StartingRollRequest,
  StartingRolls,
  StartingRollsStatus,
  StoredCharacter,
} from '@bxvtt/shared/protocol';
import { alignmentLabel, classLabel, emptyContext, resolveItemNoun } from '@bxvtt/shared/text';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  displayStringIssue,
  displayStringProblem,
  getApi,
  LicenseLink,
  useClassCatalog,
  useCurrentUser,
  useEquipmentCatalog,
  useLanguageCatalog,
  useRuleTable,
  useSpellCatalog,
  useTableDetail,
} from '@/app';
import { Banner, Button, ConfirmDialog, Dialog, Stepper, type StepperStep } from '@/ui';
import { RuleLinksContext } from '../sheet/RuleLink';
import { AdjustStep, type CheckState, type TradeCheckState } from './AdjustStep';
import { explainAdjustCheck } from './adjustCheck';
import { ClassStep } from './ClassStep';
import {
  STEP_IDS,
  adjustedScores,
  draftKey,
  emptyDraft,
  loadDraft,
  reconcileDraft,
  requestFromDraft,
  rollBelongsTo,
  saveDraft,
  startingRollRequest,
  type StepId,
  type WizardDraft,
} from './draft';
import { IdentityStep } from './IdentityStep';
import { applyKit, classMagic, describeKit, kitLabel, type Random } from '@bxvtt/shared/creation';
import { OutfitStep, cartCost, type GoldState } from './OutfitStep';
import { ReviewStep } from './ReviewStep';
import { rollEverything } from './rollEverything';
import {
  NO_REROLLS_IN_GAME,
  RollStep,
  offersNewScores,
  rerollOffer,
  type AbilityScoreMethod,
} from './RollStep';
import {
  ROLL_USED_PROBLEM,
  checkChoices,
  checkProblem,
  explainCreationError,
  explainInvalid,
  fetchRoll,
  type WizardProblem,
} from './server';
import { StartingRollsStep } from './StartingRollsStep';
import { extraLanguageCount, headlineModifier, readScores, spellSlotsAt } from './tables';
import {
  fitTrade,
  tradeContinueBlock,
  tradeContinueLabel,
  tradeNeedsCheck,
  tradeStatus,
  type TradeStatus,
} from './tradeControls';
import { useAdjustmentLimits } from './useAdjustmentLimits';
import styles from './wizard.module.css';
import { useClassDetail, useFullCatalog } from '../sheet/catalogs';

export interface CharacterWizardProps {
  /** Whether the wizard is open. */
  open: boolean;
  /** Closes the wizard without creating a character. */
  onClose: () => void;
  /**
   * Called once bxapi has stored the new character (`POST /api/characters`), just before the wizard calls
   * `onClose`. The lobby adds the character to the party.
   */
  onCreated: (character: StoredCharacter) => void;
  /**
   * The source of Roll everything's random choices (the class, the alignment, and an arcane caster's first
   * spells), as `Math.random` works. A test passes its own to repeat a run. It defaults to `Math.random`.
   */
  random?: Random;
}

const STEP_LABELS: Record<StepId, string> = {
  roll: 'Roll abilities',
  class: 'Choose a class',
  adjust: 'Adjust scores',
  identity: 'Alignment and languages',
  hp_gold: 'Hit points and gold',
  outfit: 'Outfit',
  review: 'Review',
};

/**
 * What each step asks of the player. The roll, alignment and languages, and hit point steps say it by the table's
 * rules or the class instead.
 */
const STEP_DESCRIPTIONS: Record<StepId, string> = {
  roll: 'Roll 3d6 in order for each ability score.',
  class: 'Choose from the classes your ability scores qualify for.',
  adjust: 'Trade points into a prime requisite, or keep your rolled scores.',
  identity: 'Choose an alignment and languages.',
  hp_gold: 'Roll your hit points, then your starting gold.',
  outfit: 'Spend your starting gold on weapons, armour, and gear.',
  review: 'Name your character, then create it.',
};

/** The step description of the roll step under 4d6 drop lowest. */
const ROLL_4D6_DESCRIPTION = 'Roll 4d6 in order for each ability score, and keep the highest three.';

/** The step description of the alignment and languages step for an arcane caster, by the size of the spell book. */
const IDENTITY_SPELL_DESCRIPTION = 'Choose an alignment, languages, and your first spell.';
const IDENTITY_SPELLS_DESCRIPTION = 'Choose an alignment, languages, and your first spells.';

/** The step description of the hit points and gold step under maximum hit points. */
const HP_MAX_DESCRIPTION = 'Take the maximum hit points, then roll your starting gold.';

/** The steps that show the rolled hit points or gold, so the wizard reads the dice from the server for them. */
const DICE_STEPS: readonly StepId[] = ['hp_gold', 'outfit', 'review'];

/** What the server recorded about the draft's ability roll, or why the wizard couldn't read it. */
type Recorded = { rollId: string; status: StartingRollsStatus } | { rollId: string; failure: string };

/** A draft without its ability roll, for a roll the server says is used or gone. The identity stays. */
function withoutRoll(draft: WizardDraft): WizardDraft {
  return { ...emptyDraft(), name: draft.name, alignment: draft.alignment };
}

/** A draft that holds a roll the server answered, with only the identity kept from before. */
function withRoll(draft: WizardDraft, roll: AbilityRoll): WizardDraft {
  return { ...emptyDraft(), name: draft.name, alignment: draft.alignment, roll, step: 'roll' };
}

/**
 * The refusal for a stored roll from before ability rolls belonged to a table.
 *
 * @param inGame - Whether the table is a game with no referee.
 */
function rollBeforeTables(inGame: boolean): WizardProblem {
  return {
    step: 'roll',
    tone: 'info',
    title: 'Your earlier ability scores no longer count',
    sentences: [`This ${inGame ? 'game' : 'table'} now sets the rules for new characters.`],
  };
}

/**
 * The draft the wizard opens with at a table, and the news about it. A stored roll the table can't continue,
 * because it was made before rolls belonged to a table, gives way to new scores.
 *
 * @param userId - The user.
 * @param tableId - The table.
 * @param inGame - Whether the table is a game with no referee.
 */
function openingDraft(
  userId: string | null,
  tableId: string,
  inGame: boolean,
): { draft: WizardDraft | null; problem: WizardProblem | null } {
  const stored = loadDraft(userId, tableId);
  if (stored?.roll && !rollBelongsTo(stored.roll, tableId)) {
    return { draft: withoutRoll(stored), problem: rollBeforeTables(inGame) };
  }
  return { draft: stored, problem: null };
}

/** What the name field says when the server refuses a name the wizard let through. */
const NAME_REFUSED = "This name won't work. Try another.";

/**
 * Why the character's name can't be used, worded for the name field, or `null` when it can. The shared check's
 * own sentences say "character" for a letter, which reads as the adventurer here.
 *
 * @param name - The name as the player typed it.
 */
export function characterNameProblem(name: string): string | null {
  switch (displayStringIssue(name, 100)) {
    case 'empty':
      return 'Enter a name.';
    case 'invisible':
      return 'Remove tabs and other invisible marks from the name.';
    case 'too_long':
      return displayStringProblem(name, 100);
    case null:
      return null;
  }
}

/**
 * The creates in flight, by the storage key of the unfinished character they store. The player can close the wizard
 * while the server stores the character and open it again before the answer. The new wizard then holds the same
 * character, so it waits for that answer instead of offering Create character a second time.
 */
const pendingCreates = new Map<string, { rollId: string; stored: Promise<boolean> }>();

/** Debounce for the live checks, in milliseconds. The server allows 60 checks a minute per user. */
const CHECK_DELAY_MS = 600;

function isAbilityTables(value: unknown): value is AbilityTables {
  return typeof value === 'object' && value !== null && 'strength' in value && 'intelligence' in value;
}

function stepIndex(step: StepId): number {
  return STEP_IDS.indexOf(step);
}

/** What the footer's Continue button reads to decide whether the player can go on. */
export interface ContinueFacts {
  /** Whether the character is for a game with no referee. */
  inGame?: boolean;
  step: StepId;
  /** Whether the player has rolled ability scores. */
  rolled: boolean;
  /** The classes the roll qualifies for, from the server's roll. */
  eligible: readonly string[];
  /** Whether the dice of a fresh roll are still landing. */
  revealing: boolean;
  /** How the roll step lets the player get new ability scores now, from [`rerollOffer`][rerollOffer]. */
  newScores: 'roll_again' | 'start_again' | 'none';
  classId: string | null;
  adjust: TradeStatus;
  /** Whether the starting gold is rolled. */
  goldRolled: boolean;
  gold: GoldState;
  cart: CheckState['status'];
}

/**
 * Why the player can't continue from the step, or `null` when they can. The reason is `null` while the wizard
 * waits for the server or for the dice, so the button waits without one.
 */
export function continueBlock(facts: ContinueFacts): { reason: string | null } | null {
  const wait = { reason: null };
  switch (facts.step) {
    case 'roll':
      if (!facts.rolled) return wait;
      if (facts.revealing) return wait;
      if (facts.eligible.length === 0)
        return {
          reason:
            facts.newScores === 'start_again'
              ? "These ability scores don't qualify for any class. Start again."
              : facts.newScores === 'roll_again'
                ? "These ability scores don't qualify for any class. Roll again."
                : facts.inGame
                  ? "These ability scores don't qualify for any class. Start a new character."
                  : "These ability scores don't qualify for any class. Ask the referee to allow another reroll.",
        };
      return null;
    case 'class':
      if (facts.classId === null || !facts.eligible.includes(facts.classId))
        return { reason: 'Choose a class first.' };
      return null;
    case 'adjust':
      return tradeContinueBlock(facts.adjust);
    case 'hp_gold':
      return facts.goldRolled ? null : wait;
    case 'outfit':
      if (facts.gold.status === 'loading') return wait;
      if (facts.gold.status === 'unknown') return { reason: facts.gold.message };
      if (facts.cart === 'checking') return wait;
      if (facts.cart === 'invalid') return { reason: 'Change your cart as the note under it says.' };
      return null;
    default:
      return null;
  }
}

/** The character wizard: rolls abilities, picks a class and gear, and stores a character for the user. */
export function CharacterWizard({ open, onClose, onCreated, random }: CharacterWizardProps) {
  return open ? <WizardDialog onClose={onClose} onCreated={onCreated} random={random} /> : null;
}

function WizardDialog({ onClose, onCreated, random }: Omit<CharacterWizardProps, 'open'>) {
  const user = useCurrentUser();
  const userId = user?.id ?? null;
  // Ability rolls belong to a table, so the wizard rolls at the open table, under its rules.
  const table = useTableDetail();
  const tableId = table?.id ?? '';
  const inGame = table?.kind === 'no_referee';
  const [opening] = useState(() => openingDraft(userId, tableId, inGame));
  const [draft, setDraft] = useState<WizardDraft>(() => opening.draft ?? emptyDraft());
  const [freshRollId, setFreshRollId] = useState<string | null>(null);
  const [revealedRollId, setRevealedRollId] = useState<string | null>(null);
  const [rolling, setRolling] = useState(false);
  // Whether Roll everything is running, which leaves the page's other controls unavailable.
  const [everything, setEverything] = useState(false);
  // A create the player started in an earlier wizard for this character, which this wizard waits for.
  const [earlierCreate] = useState(() => {
    const pending = pendingCreates.get(draftKey(userId, tableId));
    return pending !== undefined && pending.rollId === opening.draft?.roll?.id ? pending : null;
  });
  const [busy, setBusy] = useState(earlierCreate !== null);
  const [problem, setProblem] = useState<WizardProblem | null>(opening.problem);
  const [showErrors, setShowErrors] = useState(false);
  // The name's problem shows after the player selects Create character, until the name is valid.
  const [showNameError, setShowNameError] = useState(false);
  // Whether the server refused the name on create. The field says so until the player changes the name.
  const [refusedName, setRefusedName] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [kitNote, setKitNote] = useState<string | null>(null);
  // What the server recorded about the draft's roll: its starting rolls, and the class the hit points fixed.
  const [recorded, setRecorded] = useState<Recorded | null>(null);
  // The roll and reroll limit the wizard last read the roll's `rerolls_left` under.
  const [readRoll, setReadRoll] = useState<string | null>(null);

  const classes = useClassCatalog();
  // A class with no levels, such as the normal human, is for people the party meets, not for a player's character.
  const adventuring = useMemo(
    () => classes.data?.filter((summary) => summary.max_level > 0) ?? null,
    [classes.data],
  );
  const abilityTable = useRuleTable('abilities');
  const tables = isAbilityTables(abilityTable.data) ? abilityTable.data : null;
  const classEntry = useClassDetail(draft.classId ? draft.classId : null);
  const detail = classEntry.data;
  const equipment = useEquipmentCatalog();
  const fullClasses = useFullCatalog('classes');
  const spellCatalog = useSpellCatalog();
  const languageCatalog = useLanguageCatalog();

  const scores = useMemo(() => readScores(draft.roll?.scores), [draft.roll]);
  const adjusted = useMemo(() => (scores ? adjustedScores(scores, draft.adjustment) : null), [scores, draft]);
  const magic = classMagic(detail);
  const bookSize = magic?.kind === 'arcane' ? (spellSlotsAt(detail, 1)[0] ?? 0) : 0;
  const extraLanguages = tables && adjusted ? extraLanguageCount(tables, adjusted.int) : 0;
  // Keep the draft in this browser, so closing the dialog by accident loses nothing.
  // After the character is stored, the draft stays cleared while the dialog closes.
  const finished = useRef(false);
  useEffect(() => {
    if (!finished.current) saveDraft(userId, tableId, draft);
  }, [draft, userId, tableId]);
  // The player can close the wizard while the server stores the character. The answer then must not close a
  // wizard the player opened since.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // When the earlier create stores the character, the earlier wizard has already reported it, so this one only
  // closes. When it fails, the player carries on here.
  useEffect(() => {
    if (earlierCreate === null) return;
    void earlierCreate.stored.then((created) => {
      if (!mounted.current) return;
      setBusy(false);
      if (created) {
        finished.current = true;
        saveDraft(userId, tableId, null);
        onClose();
      }
    });
  }, [earlierCreate, userId, tableId, onClose]);

  const update = useCallback((change: Partial<WizardDraft>) => setDraft((d) => ({ ...d, ...change })), []);

  // A wizard that opens on the review step without a name starts on the name field. The dialog focuses it, because
  // the field isn't in the page yet when the wizard's first effects run.
  const [opensOnName] = useState(() => draft.step === 'review' && draft.name.trim() === '');
  const nameNow = useRef(draft.name);
  useEffect(() => {
    nameNow.current = draft.name;
  });
  // Every step change, whether the player's or the wizard's own after a refusal, shows the new step from its top,
  // so a banner above the step is in view. Focus moves to the step heading, or to the empty name field on the
  // review step.
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const wizardTop = useRef<HTMLDivElement>(null);
  const shownStep = useRef(draft.step);
  useEffect(() => {
    if (shownStep.current === draft.step) return;
    shownStep.current = draft.step;
    wizardTop.current?.scrollIntoView?.({ block: 'start' });
    if (draft.step === 'review' && nameNow.current.trim() === '' && nameInput.current) {
      nameInput.current.focus({ preventScroll: true });
    } else {
      stepHeading.current?.focus({ preventScroll: true });
    }
  }, [draft.step]);

  const rollId = draft.roll?.id ?? null;
  const currentRollId = useRef(rollId);
  // The table counts the rolls and bxapi judges a sub-par roll, so whether the player can roll new scores comes
  // from their answers: rerolls left, no limit, or a sub-par roll the table lets the player discard.
  const offer = draft.roll === null ? null : rerollOffer(draft.roll);
  const canStartOver = offer !== null && offersNewScores(offer);
  const rerollLimit = table?.settings.ability_score_rerolls;
  const rerollLimitNow = useRef(rerollLimit);
  useEffect(() => {
    currentRollId.current = rollId;
    rerollLimitNow.current = rerollLimit;
  });
  // The step heading takes focus after a new roll, because the button that rolled may leave the screen.
  const focusHeading = useRef(false);
  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    stepHeading.current?.focus();
  });

  /**
   * Takes a roll the server answered as the draft's roll, keeping only the identity.
   *
   * @param roll - The roll.
   * @param fresh - Whether the player rolled it just now, so it has no starting rolls yet.
   * @param play - Whether to play its dice. Roll everything doesn't, because the player isn't watching each roll.
   */
  const takeRoll = useCallback((roll: AbilityRoll, fresh: boolean, play = fresh) => {
    setFreshRollId(play ? roll.id : null);
    if (fresh) {
      // A new roll has no starting rolls yet, so the wizard needn't ask.
      setRecorded({
        rollId: roll.id,
        status: { used: false, class_id: null, rules: roll.rules, gold_rolled: false },
      });
    }
    // The server's answer states the rerolls left under the limit now, so the wizard needn't read the roll again
    // until the referee changes the limit.
    setReadRoll(`${roll.id}:${String(rerollLimitNow.current)}`);
    setDraft((d) => withRoll(d, roll));
  }, []);

  /**
   * Gets the player back to the newest open roll the server named in a refusal, or says why it can't. The server
   * counts only the newest roll, so the wizard never continues an older one.
   */
  const recoverRoll = useCallback(
    async (newest: string | null, refusal: 'rerolls_used' | 'superseded') => {
      let roll: AbilityRoll | null = null;
      if (newest !== null) {
        try {
          roll = await fetchRoll(getApi(), newest);
        } catch {
          roll = null;
        }
      }
      if (roll !== null) {
        if (roll.id === currentRollId.current) {
          const fetched = roll;
          setDraft((d) => (d.roll?.id === fetched.id ? { ...d, roll: fetched, step: 'roll' } : d));
        } else {
          takeRoll(roll, false);
        }
      } else if (refusal === 'superseded') {
        setDraft(withoutRoll);
      } else {
        setDraft((d) => ({ ...d, step: 'roll' }));
      }
      setShowErrors(false);
      setProblem(
        refusal === 'rerolls_used'
          ? {
              step: 'roll',
              title: "You've used all your rerolls",
              sentences: [
                roll !== null
                  ? 'These are the ability scores you rolled last.'
                  : inGame
                    ? NO_REROLLS_IN_GAME
                    : 'Ask the referee to allow another reroll.',
              ],
            }
          : {
              step: 'roll',
              tone: 'info',
              title: 'You rolled newer ability scores',
              sentences: [
                roll !== null
                  ? 'Only your newest ability scores count, so they replace the ones you had here.'
                  : 'Only your newest ability scores count. Continue in the window where you rolled them.',
              ],
            },
      );
    },
    [takeRoll, inGame],
  );

  /**
   * Handles a refusal that ends the draft's roll: a newer roll, no rerolls left, or a roll that made a character
   * or was closed by one. Returns whether it handled the error.
   */
  const handleRollRefusal = useCallback(
    (error: unknown): boolean => {
      if (isProblem(error, 'ability_roll_superseded')) {
        void recoverRoll(error.problem.roll_id ?? null, 'superseded');
        return true;
      }
      if (isProblem(error, 'ability_rerolls_used')) {
        void recoverRoll(error.problem.roll_id ?? null, 'rerolls_used');
        return true;
      }
      if (isProblem(error, 'ability_roll_used')) {
        setDraft(withoutRoll);
        setShowErrors(false);
        setProblem(ROLL_USED_PROBLEM);
        return true;
      }
      return false;
    },
    [recoverRoll],
  );

  // A wizard that opens without a roll, such as in another browser, picks up the player's newest open roll at the
  // table. Only that roll can make a character, and the table may allow no more.
  // Until the server answers, Roll ability scores waits, so a click can't spend a reroll the player already used.
  const [lookForCurrent] = useState(opening.draft?.roll == null);
  const [lookedForCurrent, setLookedForCurrent] = useState(!lookForCurrent);
  useEffect(() => {
    if (!lookForCurrent || tableId === '') return;
    let cancelled = false;
    getApi()
      .getCurrentAbilityRoll(tableId)
      .then(
        (roll) => {
          if (cancelled || roll === null || currentRollId.current !== null) return;
          takeRoll(roll, false);
          // Scores the player didn't see this wizard roll would look like a roll made for them.
          setProblem({
            step: 'roll',
            tone: 'info',
            title: 'Your latest ability scores',
            sentences: [],
          });
        },
        () => {
          // The server can't say: the player rolls as usual.
        },
      )
      .finally(() => {
        if (!cancelled) setLookedForCurrent(true);
      });
    return () => {
      cancelled = true;
    };
  }, [lookForCurrent, tableId, takeRoll]);

  // The server keeps which starting rolls the player made from the ability roll, and the class the hit points
  // fixed. The wizard reads that record when it opens, so a reload never offers a roll again.
  const status =
    recorded !== null && recorded.rollId === rollId && 'status' in recorded ? recorded.status : null;
  const statusFailure =
    recorded !== null && recorded.rollId === rollId && 'failure' in recorded ? recorded.failure : null;
  const statusFor = rollId !== null && recorded?.rollId !== rollId ? rollId : null;
  useEffect(() => {
    if (statusFor === null) return;
    let cancelled = false;
    getApi()
      .getStartingRolls(statusFor)
      .then(
        (value) => {
          if (cancelled) return;
          setRecorded({ rollId: statusFor, status: value });
          if (value.used) {
            setDraft(withoutRoll);
            setProblem(ROLL_USED_PROBLEM);
            return;
          }
          // The record on the server wins over the draft in this browser.
          setDraft((d) => (d.roll?.id === statusFor ? reconcileDraft(d, value) : d));
        },
        (error: unknown) => {
          if (cancelled) return;
          if (handleRollRefusal(error)) return;
          const explained = explainCreationError(error);
          if (explained.step === 'roll') {
            // The server has no such roll for this user anymore, so the draft starts again from new scores.
            setDraft(withoutRoll);
            setProblem(explained);
            return;
          }
          setRecorded({ rollId: statusFor, failure: `${explained.title}. ${explained.sentences.join(' ')}` });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [statusFor, handleRollRefusal]);
  const hitPointsRolled = status !== null && status.class_id !== null;

  // A restored roll is read again from the server, which states the rerolls the table allows now and fills in
  // dice a damaged draft lost. The roll step shows placeholders until the dice arrive. The wizard reads it again
  // when the referee changes the reroll limit, so the reroll row follows the table.
  const readKey = rollId === null ? null : `${rollId}:${String(rerollLimit)}`;
  const readFor = readKey !== null && readKey !== readRoll ? rollId : null;
  useEffect(() => {
    if (readFor === null || readKey === null) return;
    let cancelled = false;
    fetchRoll(getApi(), readFor).then(
      (fetched) => {
        if (cancelled) return;
        setReadRoll(readKey);
        setDraft((d) => (d.roll?.id === readFor ? { ...d, roll: fetched } : d));
      },
      (error: unknown) => {
        if (cancelled) return;
        const explained = explainCreationError(error);
        if (explained.step === 'roll') {
          // The server has no such roll for this user anymore, so the draft starts again from new scores.
          setDraft((d) => (d.roll?.id === readFor ? withoutRoll(d) : d));
          setProblem(explained);
        }
        // Any other failure, such as being offline, keeps the draft and the placeholders.
      },
    );
    return () => {
      cancelled = true;
    };
  }, [readFor, readKey]);

  // The dice of the rolls already made. The server returns the same dice every time it's asked.
  const [dice, setDice] = useState<{ rollId: string; rolls: StartingRolls } | null>(null);
  const rolls = dice !== null && dice.rollId === rollId ? dice.rolls : null;
  const [diceAttempt, setDiceAttempt] = useState(0);
  const diceJson =
    rollId !== null &&
    status !== null &&
    hitPointsRolled &&
    DICE_STEPS.includes(draft.step) &&
    (rolls === null || (status.gold_rolled && rolls.gold_roll === null))
      ? JSON.stringify({ rollId, body: startingRollRequest(draft, status) })
      : null;
  const [diceFailure, setDiceFailure] = useState<{ key: string; message: string } | null>(null);
  useEffect(() => {
    if (diceJson === null) return;
    let cancelled = false;
    const { rollId: id, body } = JSON.parse(diceJson) as { rollId: string; body: StartingRollRequest };
    getApi()
      .rollHitPoints(id, body)
      .then(
        (value) => {
          if (!cancelled) setDice({ rollId: id, rolls: value });
        },
        (error: unknown) => {
          if (cancelled) return;
          if (handleRollRefusal(error)) return;
          const explained = explainCreationError(error);
          setDiceFailure({ key: diceJson, message: `${explained.title}. ${explained.sentences.join(' ')}` });
          // A choice that stops the roll, such as a missing first spell, is fixed on its own step.
          if (explained.step !== null && explained.step !== 'review') {
            setProblem(explained);
            setShowErrors(false);
            setDraft((d) => ({ ...d, step: explained.step ?? d.step }));
          }
        },
      );
    return () => {
      cancelled = true;
    };
  }, [diceJson, diceAttempt, handleRollRefusal]);
  const diceError = diceFailure !== null && diceFailure.key === diceJson ? diceFailure.message : null;

  // The rolls the player made while this dialog was open play their dice. Restored rolls land at once.
  const [played, setPlayed] = useState<{ rollId: string; hitPoints: boolean; gold: boolean } | null>(null);
  const [startingRoll, setStartingRoll] = useState<'hit_points' | 'gold' | null>(null);

  const go = useCallback(
    (step: StepId) => {
      setShowErrors(false);
      setPlayed(null);
      update({ step });
    },
    [update],
  );

  // A draft saved by an earlier version of the step can hold a trade the limits can't produce. It starts over.
  const fitToLimits = useCallback((loaded: AdjustmentLimits, forRoll: string, forClass: string) => {
    setDraft((d) => {
      const rolled = readScores(d.roll?.scores);
      if (rolled === null || d.roll?.id !== forRoll || d.classId !== forClass) return d;
      const fitted = fitTrade(loaded, rolled, d.adjustment);
      return fitted === d.adjustment ? d : { ...d, adjustment: fitted, languages: [] };
    });
  }, []);
  // bxapi's limits on the trade depend only on the roll and the class, so the step reads them once for each pair.
  const limits = useAdjustmentLimits(
    rollId,
    draft.classId,
    draft.step === 'adjust',
    handleRollRefusal,
    fitToLimits,
  );

  // Step 3: check the trade live, once it's balanced or the limits can't say. Each answer is stored with the
  // request it answers, so a stale answer shows as "checking" until the current request's answer arrives. The key
  // also has the limits' status and the Try again count, so a check that got no answer runs again after either.
  const [checkRound, setCheckRound] = useState(0);
  const adjustRequest =
    draft.step === 'adjust' && draft.roll && draft.classId && tradeNeedsCheck(limits.state, draft.adjustment)
      ? JSON.stringify(requestFromDraft(draft, { withoutOutfit: true, placeholderIdentity: true }))
      : null;
  const adjustJson = adjustRequest === null ? null : `${limits.state.status}#${checkRound}#${adjustRequest}`;
  const [adjustResult, setAdjustResult] = useState<{ key: string; state: TradeCheckState } | null>(null);
  useEffect(() => {
    if (adjustJson === null || adjustRequest === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const settle = (state: TradeCheckState) => {
        if (!cancelled) setAdjustResult({ key: adjustJson, state });
      };
      checkChoices(getApi(), JSON.parse(adjustRequest) as CharacterRequest).then(
        (result) => {
          if (!result.valid && result.problem) {
            const explained = explainInvalid(result.problem);
            if (explained.step !== null && stepIndex(explained.step) <= stepIndex('adjust')) {
              settle(
                explainAdjustCheck(result.problem, (JSON.parse(adjustRequest) as CharacterRequest).class_id),
              );
              return;
            }
          }
          settle({ status: 'ok' });
        },
        (error: unknown) => {
          if (handleRollRefusal(error)) return;
          // No answer is no refusal: the step shows no verdict, and Continue checks again.
          settle({ status: 'failed' });
        },
      );
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [adjustJson, adjustRequest, handleRollRefusal]);
  const adjustCheck: TradeCheckState =
    adjustJson === null
      ? { status: 'idle' }
      : adjustResult?.key === adjustJson
        ? adjustResult.state
        : { status: 'checking' };
  const adjustStatus = tradeStatus(limits.state, draft.adjustment, adjustCheck.status);

  // The outfit step spends the rolled gold.
  const gold: GoldState = rolls?.gold_roll
    ? { status: 'known', gp: rolls.gold_roll.total }
    : status !== null && !status.gold_rolled
      ? {
          status: 'unknown',
          message: 'Roll your starting gold on the hit points and gold step before you shop.',
        }
      : diceError !== null
        ? { status: 'unknown', message: diceError }
        : { status: 'loading' };
  const goldLeft = gold.status === 'known' ? gold.gp - cartCost(draft.cart, equipment.data) : null;

  // The outfit step checks the cart live, once the gold is rolled.
  const cartJson =
    draft.step === 'outfit' && draft.cart.length > 0 && gold.status === 'known'
      ? JSON.stringify(requestFromDraft(draft, { placeholderName: true }))
      : null;
  const [cartResult, setCartResult] = useState<{ key: string; state: CheckState } | null>(null);
  // Items the wizard put on by itself. When the server says the class can't use one, it comes off again.
  const [autoEquipped, setAutoEquipped] = useState<readonly string[]>([]);
  useEffect(() => {
    if (cartJson === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const settle = (state: CheckState) => {
        if (!cancelled) setCartResult({ key: cartJson, state });
      };
      checkChoices(getApi(), JSON.parse(cartJson) as CharacterRequest).then(
        (result) => {
          const refused = result.problem?.rejections?.[0];
          const named = refused?.params.item;
          // A refusal such as "magic-users can't wear armour" names no item, so it falls on the latest item the
          // wizard put on by itself.
          const item =
            typeof named === 'string'
              ? named
              : [...autoEquipped]
                  .reverse()
                  .find((id) => (JSON.parse(cartJson) as CharacterRequest).equip_item_ids?.includes(id));
          if (!cancelled && refused?.code.startsWith('items.equip.') && item && autoEquipped.includes(item)) {
            const sentence = result.problem ? explainInvalid(result.problem).sentences.join(' ') : '';
            setAutoEquipped((ids) => ids.filter((id) => id !== item));
            setDraft((d) => ({ ...d, equip: d.equip.filter((id) => id !== item) }));
            const noun = resolveItemNoun(item, emptyContext()).one;
            setKitNote(`${sentence} Moved the ${noun} to your pack.`);
            return;
          }
          settle(
            !result.valid && result.problem
              ? { status: 'invalid', sentences: explainInvalid(result.problem).sentences }
              : { status: 'ok' },
          );
        },
        (error: unknown) => {
          if (handleRollRefusal(error)) return;
          settle({ status: 'invalid', sentences: explainCreationError(error).sentences });
        },
      );
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cartJson, autoEquipped, handleRollRefusal]);
  const cartCheck: CheckState =
    cartJson === null
      ? { status: 'idle' }
      : cartResult?.key === cartJson
        ? cartResult.state
        : { status: 'checking' };

  const roll = async () => {
    setRolling(true);
    setProblem(null);
    try {
      takeRoll(await getApi().rollAbilities(tableId), true);
      focusHeading.current = true;
    } catch (error) {
      if (!handleRollRefusal(error)) setProblem({ ...explainCreationError(error), step: 'roll' });
    } finally {
      setRolling(false);
    }
  };

  /** Rolls the hit points or the starting gold on the server, which fixes the class. */
  const rollStarting = async (which: 'hit_points' | 'gold') => {
    if (rollId === null || status === null) return;
    setStartingRoll(which);
    setProblem(null);
    try {
      const body = startingRollRequest(draft, status);
      const api = getApi();
      const value =
        which === 'hit_points'
          ? await api.rollHitPoints(rollId, body)
          : await api.rollStartingGold(rollId, body);
      setDice({ rollId, rolls: value });
      setRecorded({
        rollId,
        status: {
          ...status,
          class_id: value.class_id,
          rules: value.rules,
          gold_rolled: value.gold_roll !== null,
        },
      });
      setPlayed((p) => ({
        rollId,
        hitPoints: which === 'hit_points' || (p !== null && p.rollId === rollId && p.hitPoints),
        gold: which === 'gold',
      }));
    } catch (error) {
      if (handleRollRefusal(error)) return;
      const explained = explainCreationError(error);
      if (isProblem(error, 'ability_roll_locked')) {
        // Another tab rolled these hit points first. Read the record again, and say so on this step.
        setProblem({ ...explained, step: null });
        setRecorded(null);
        return;
      }
      setProblem(explained);
      if (explained.step !== null && explained.step !== draft.step) go(explained.step);
    } finally {
      setStartingRoll(null);
    }
  };

  /** Asks the server about the choices so far, and blocks when a choice up to `upTo` breaks a rule. */
  const check = async (body: ReturnType<typeof requestFromDraft>, upTo: StepId): Promise<boolean> => {
    setBusy(true);
    try {
      const explained = await checkProblem(getApi(), body, upTo);
      if (explained === null) return true;
      setProblem(explained);
      if (explained.step !== null && explained.step !== draft.step) go(explained.step);
      return false;
    } catch (error) {
      if (handleRollRefusal(error)) return false;
      const explained = explainCreationError(error);
      setProblem(explained);
      if (explained.step !== null && explained.step !== draft.step) go(explained.step);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const finish = (character: StoredCharacter) => {
    finished.current = true;
    saveDraft(userId, tableId, null);
    onCreated(character);
    if (mounted.current) onClose();
  };

  const create = async () => {
    // The name is the last choice, so the wizard checks it here and sends the player to the field.
    if (displayStringIssue(draft.name, 100) !== null) {
      setShowNameError(true);
      nameInput.current?.focus();
      return;
    }
    const name = draft.name.trim();
    setBusy(true);
    setProblem(null);
    const key = draftKey(userId, tableId);
    let settle: (created: boolean) => void = () => {};
    const pending = {
      rollId: draft.roll?.id ?? '',
      stored: new Promise<boolean>((resolve) => (settle = resolve)),
    };
    pendingCreates.set(key, pending);
    let created = false;
    try {
      const body = requestFromDraft(draft);
      // Checking first keeps a refused choice out of the create route, so the browser logs no error for it.
      const result = await checkChoices(getApi(), body);
      if (!result.valid && result.problem) {
        const explained = explainInvalid(result.problem, emptyContext(), name);
        setProblem(explained);
        if (explained.step !== null && explained.step !== 'review') go(explained.step);
        return;
      }
      const character = await getApi().createCharacter(body);
      created = true;
      finish(character);
    } catch (error) {
      if (handleRollRefusal(error)) return;
      // The server refuses only the name this way. The field says so, and nothing else repeats it.
      if (isProblem(error, 'validation_error')) {
        setRefusedName(true);
        nameInput.current?.focus();
        return;
      }
      const explained = explainCreationError(error, { name });
      setProblem(explained);
      if (explained.step !== null && explained.step !== 'review') go(explained.step);
    } finally {
      if (pendingCreates.get(key) === pending) pendingCreates.delete(key);
      settle(created);
      setBusy(false);
    }
  };

  const next = async () => {
    setProblem(null);
    switch (draft.step) {
      case 'roll':
        go('class');
        return;
      case 'class':
        go('adjust');
        return;
      case 'adjust':
        if (
          await check(requestFromDraft(draft, { withoutOutfit: true, placeholderIdentity: true }), 'adjust')
        )
          go('identity');
        return;
      case 'identity': {
        setShowErrors(true);
        if (draft.alignment === null) return;
        if (magic?.kind === 'arcane' && draft.spells.length !== bookSize) return;
        if (await check(requestFromDraft(draft, { withoutOutfit: true, placeholderName: true }), 'identity'))
          go('hp_gold');
        return;
      }
      case 'hp_gold':
        go('outfit');
        return;
      case 'outfit':
        if (await check(requestFromDraft(draft, { placeholderName: true }), 'outfit')) go('review');
        return;
      case 'review':
        await create();
        return;
    }
  };

  const back = () => {
    setProblem(null);
    const index = stepIndex(draft.step);
    const previous = STEP_IDS[index - 1];
    if (previous) go(previous);
  };

  const startOver = () => {
    saveDraft(userId, tableId, null);
    setDraft(emptyDraft());
    setProblem(null);
    setShowNameError(false);
    setRefusedName(false);
    setFreshRollId(null);
  };

  const applyClassKit = () => {
    const kit = kitLabel(draft.classId);
    if (!draft.classId || !equipment.data || kit === null) return;
    const result = applyKit(draft.classId, equipment.data, gold.status === 'known' ? gold.gp : null);
    update({ cart: result.cart, equip: result.equip });
    setKitNote(describeKit(kit, result, equipment.data));
  };

  // Roll everything needs the class entries, the equipment prices, and the spell list, and it must not spend a
  // reroll before the wizard knows the player has none rolled already.
  const everythingReady =
    lookedForCurrent && fullClasses.items !== null && equipment.data !== null && spellCatalog.data !== null;
  const catalogFailure = [equipment.error, spellCatalog.error].find((failure) => failure !== null) ?? null;
  const everythingUnavailable =
    catalogFailure !== null
      ? `${catalogFailure.title}. ${catalogFailure.detail}`
      : fullClasses.failed
        ? "Couldn't load the classes."
        : null;

  /**
   * Drives the steps for the player: rolls, picks, shops, and stops on the review step where they name the
   * character. A failure stops on the step that failed, with everything before it kept.
   */
  const rollEverythingNow = async () => {
    if (fullClasses.items === null || equipment.data === null || spellCatalog.data === null) return;
    setEverything(true);
    setProblem(null);
    setShowErrors(false);
    const api = getApi();
    try {
      const result = await rollEverything({
        api,
        tableId,
        random: random ?? (() => Math.random()),
        classes: fullClasses.byId,
        equipment: equipment.data,
        spells: spellCatalog.data,
        onRoll: (roll) => takeRoll(roll, true, false),
        onChoices: update,
        onStartingRolls: (id, value) => {
          setDice({ rollId: id, rolls: value });
          setRecorded({
            rollId: id,
            status: {
              used: false,
              class_id: value.class_id,
              rules: value.rules,
              gold_rolled: value.gold_roll !== null,
            },
          });
        },
        cancelled: () => !mounted.current,
      });
      if (!mounted.current) return;
      switch (result.status) {
        case 'done':
          if (result.kit !== null && equipment.data) {
            setKitNote(describeKit(result.kit.label, result.kit, equipment.data));
          }
          go('review');
          return;
        case 'refused':
          setProblem(result.problem);
          if (result.problem.step !== null) go(result.problem.step);
          return;
        case 'failed': {
          if (handleRollRefusal(result.error)) return;
          const explained = explainCreationError(result.error);
          if (result.step === 'roll') {
            setProblem({ ...explained, step: 'roll' });
            return;
          }
          setProblem(explained);
          go(explained.step ?? result.step);
          return;
        }
        case 'no_class':
        case 'cancelled':
          return;
      }
    } finally {
      if (mounted.current) setEverything(false);
    }
  };

  const eligible = (draft.roll?.eligible_class_ids ?? []).filter(
    (id) => adventuring?.some((summary) => summary.id === id) ?? true,
  );
  const block = continueBlock({
    inGame,
    step: draft.step,
    rolled: draft.roll !== null,
    eligible,
    revealing: draft.roll !== null && draft.roll.id === freshRollId && revealedRollId !== draft.roll.id,
    newScores:
      offer?.kind === 'sub_par'
        ? 'start_again'
        : offer !== null && offersNewScores(offer)
          ? 'roll_again'
          : 'none',
    classId: draft.classId,
    adjust: adjustStatus,
    goldRolled: rolls?.gold_roll != null,
    gold,
    cart: cartCheck.status,
  });
  const canContinue = block === null;

  const past = (id: StepId) => stepIndex(draft.step) > stepIndex(id);
  const steps: StepperStep[] = STEP_IDS.map((id) => ({
    id,
    label: STEP_LABELS[id],
    description:
      id === 'class' && draft.classId && past('class')
        ? classLabel(draft.classId)
        : id === 'identity' && draft.alignment && past('identity')
          ? alignmentLabel(draft.alignment)
          : id === 'hp_gold' && rolls?.gold_roll && past('hp_gold')
            ? `${rolls.hit_point_roll.hit_points} hp, ${rolls.gold_roll.total} gp`
            : id === 'outfit' && goldLeft !== null && past('outfit')
              ? `${goldLeft} gp left`
              : undefined,
  }));

  // The roll's recorded rules decide how it was rolled. Before the first roll, the table's rules say how it will be.
  const method: AbilityScoreMethod =
    draft.roll?.rules?.ability_score_method ??
    draft.roll?.ability_score_method ??
    table?.settings.ruleset.ability_score_method ??
    '3d6';
  const maxHitPoints = (status?.rules ?? draft.roll?.rules)?.max_hp_at_first_level === true;
  const stepDescription = (step: StepId): string =>
    step === 'roll' && method === '4d6_drop_lowest'
      ? ROLL_4D6_DESCRIPTION
      : step === 'hp_gold' && maxHitPoints
        ? HP_MAX_DESCRIPTION
        : step === 'identity' && magic?.kind === 'arcane'
          ? bookSize > 1
            ? IDENTITY_SPELLS_DESCRIPTION
            : IDENTITY_SPELL_DESCRIPTION
          : STEP_DESCRIPTIONS[step];

  let body;
  if (!scores && draft.step !== 'roll') {
    body = null;
  } else {
    const step = draft.step;
    body = (
      <>
        <Stepper
          steps={steps}
          current={stepIndex(step)}
          onStepClick={(index) => {
            const target = STEP_IDS[index];
            if (target) {
              setProblem(null);
              go(target);
            }
          }}
          aria-label="Character creation"
          className={styles.stepper}
        />
        <div className={styles.stepHeading}>
          <h3 ref={stepHeading} tabIndex={-1} className={styles.stepTitle}>
            {STEP_LABELS[step]}
          </h3>
          <p className={styles.stepDescription}>{stepDescription(step)}</p>
        </div>
        {problem && (problem.step === null || problem.step === step) && (
          <Banner
            tone={problem.tone ?? 'warning'}
            title={problem.title}
            onDismiss={() => setProblem(null)}
            dismissLabel="Dismiss"
          >
            {problem.sentences.join(' ')}
          </Banner>
        )}
        {step === 'roll' && (
          <RollStep
            inGame={inGame}
            roll={draft.roll}
            method={method}
            animate={draft.roll !== null && draft.roll.id === freshRollId}
            rolling={rolling}
            onRoll={() => void roll()}
            onRollEverything={() => void rollEverythingNow()}
            everything={{
              running: everything,
              loading: !everythingReady && everythingUnavailable === null,
              unavailable: everythingUnavailable,
            }}
            onRevealed={setRevealedRollId}
            classes={adventuring}
            tables={tables}
          />
        )}
        {step === 'class' && scores && (
          <ClassStep
            classes={adventuring}
            scores={scores}
            eligible={eligible}
            classId={draft.classId}
            onSelect={(classId) =>
              !hitPointsRolled &&
              classId !== draft.classId &&
              update({ classId, adjustment: { lowered: {}, raised: {} }, spells: [], languages: [] })
            }
            equipment={equipment.data}
            locked={hitPointsRolled}
            maxHitPoints={maxHitPoints}
          />
        )}
        {step === 'adjust' && scores && (
          <AdjustStep
            scores={scores}
            adjustment={draft.adjustment}
            onChange={(adjustment) => update({ adjustment, languages: [] })}
            detail={detail}
            tables={tables}
            check={adjustCheck}
            detailFailed={classEntry.failed}
            limits={limits.state}
            onRetry={() => {
              setCheckRound((n) => n + 1);
              limits.retry();
            }}
            retrying={limits.retrying}
            failures={limits.failures}
            classId={draft.classId}
          />
        )}
        {step === 'identity' && adjusted && (
          <IdentityStep
            alignment={draft.alignment}
            onAlignment={(alignment) => update({ alignment })}
            detail={detail}
            extraLanguages={extraLanguages}
            languages={draft.languages}
            onLanguages={(languages) => update({ languages })}
            languageCatalog={languageCatalog.data}
            magic={magic}
            bookSize={bookSize}
            spells={draft.spells}
            onSpells={(spells) => update({ spells })}
            spellCatalog={spellCatalog.data}
            showErrors={showErrors}
          />
        )}
        {step === 'hp_gold' && draft.classId && (
          <StartingRollsStep
            classId={draft.classId}
            hitDie={detail?.hit_die ?? null}
            conModifier={tables && adjusted ? headlineModifier(tables, 'con', adjusted.con) : undefined}
            rules={status?.rules ?? null}
            rolls={rolls}
            loading={status === null || (hitPointsRolled && rolls === null)}
            rolling={startingRoll}
            animate={played !== null && played.rollId === rollId ? played : { hitPoints: false, gold: false }}
            onRollHitPoints={() => void rollStarting('hit_points')}
            onRollGold={() => void rollStarting('gold')}
            failure={statusFailure ?? diceError}
            onRetry={() => {
              setProblem(null);
              if (statusFailure !== null) setRecorded(null);
              else setDiceAttempt((n) => n + 1);
            }}
          />
        )}
        {step === 'outfit' && (
          <OutfitStep
            equipment={equipment.data}
            cart={draft.cart}
            equip={draft.equip}
            onCart={(cart) => update({ cart })}
            onEquip={(equip) => update({ equip })}
            gold={gold}
            classId={draft.classId}
            onKit={applyClassKit}
            onAutoEquip={(id) => setAutoEquipped((ids) => [...ids, id])}
            kitNote={kitNote}
            check={cartCheck}
          />
        )}
        {step === 'review' && adjusted && (
          <ReviewStep
            inGame={inGame}
            draft={draft}
            scores={adjusted}
            detail={detail}
            tables={tables}
            equipment={equipment.data}
            spells={spellCatalog.data}
            goldLeft={goldLeft}
            rolls={rolls}
            onEdit={(target) => {
              setProblem(null);
              go(target);
            }}
            onName={(name) => {
              update({ name });
              setRefusedName(false);
              if (displayStringIssue(name, 100) === null) setShowNameError(false);
            }}
            nameError={
              refusedName
                ? NAME_REFUSED
                : showNameError
                  ? (characterNameProblem(draft.name) ?? undefined)
                  : undefined
            }
            nameRef={nameInput}
          />
        )}
      </>
    );
  }

  const footer = (
    <>
      {/* The wizard shows rules text and covers the page, so it links to the license itself. */}
      <LicenseLink className={styles.footerLicense} />
      {/* On the roll step, Roll again does the same job. Without rerolls left, new scores can't replace these. */}
      {draft.roll !== null && draft.step !== 'roll' && canStartOver && (
        <Button
          variant="ghost"
          icon="undo"
          className={styles.footerStart}
          onClick={() => setConfirmReset(true)}
        >
          Start over
        </Button>
      )}
      <div className={styles.footerActions}>
        {stepIndex(draft.step) > 0 && (
          <Button variant="secondary" icon="arrow-left" onClick={back} disabled={busy}>
            Back
          </Button>
        )}
        {draft.step === 'roll' && draft.roll === null && (
          <Button
            variant="primary"
            icon="dice"
            loading={rolling || !lookedForCurrent}
            disabled={everything}
            onClick={() => void roll()}
          >
            Roll ability scores
          </Button>
        )}
        {draft.step === 'review' ? (
          <Button variant="primary" icon="check" loading={busy} onClick={() => void next()}>
            Create character
          </Button>
        ) : (
          draft.roll !== null &&
          // The step's own roll buttons lead until both rolls are made.
          !(draft.step === 'hp_gold' && !canContinue) && (
            <Button
              variant="primary"
              iconEnd="arrow-right"
              loading={busy}
              disabled={!canContinue || everything}
              disabledReason={everything ? undefined : block?.reason}
              onClick={() => void next()}
            >
              {draft.step === 'adjust' ? tradeContinueLabel(limits.state, adjustStatus) : 'Continue'}
            </Button>
          )
        )}
      </div>
    </>
  );

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Create a character"
      size="xl"
      footer={footer}
      dismissOnOutsideClick={false}
      initialFocus={opensOnName ? nameInput : undefined}
      className={styles.dialog}
    >
      {/* The lobby renders the rules reference, so names in the wizard open it. */}
      <RuleLinksContext.Provider value={true}>
        <div ref={wizardTop} className={styles.wizard}>
          {body}
        </div>
      </RuleLinksContext.Provider>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Start over?"
        description={
          // Discarding a sub-par roll uses no reroll, so it reads as the unlimited case does.
          draft.roll?.rerolls_left === null || offer?.kind === 'sub_par'
            ? 'This clears your ability scores and every choice so you can roll a new character.'
            : 'This clears your ability scores and every choice. Rolling new scores uses one of your rerolls.'
        }
        confirmLabel="Start over"
        tone="danger"
        onConfirm={startOver}
      />
    </Dialog>
  );
}
