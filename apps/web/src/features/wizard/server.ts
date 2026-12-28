/**
 * The wizard's questions to the server. `POST /api/characters/check` checks the choices against the player's
 * own ability roll, storing nothing and leaving the roll unused, so the wizard asks it at each step and before it
 * creates the character.
 */
import { isProblem, type BxvttClient } from '@bxvtt/shared/client';
import type { AbilityRoll, CharacterCheck, CharacterRequest, Problem } from '@bxvtt/shared/protocol';
import {
  classInSentence,
  classLabel,
  describeRejections,
  emptyContext,
  itemPhrase,
  resolveItemNoun,
  withArticle,
  type TextContext,
} from '@bxvtt/shared/text';
import { describeProblem, toParamMap } from '@/app';
import { STEP_IDS, type StepId } from './draft';

/**
 * Checks a set of choices against the roll they name.
 *
 * @param api - The API client.
 * @param body - The choices, with `ability_roll_id`.
 * @throws `not_found` for a roll the user doesn't have, `ability_roll_used`, `ability_roll_superseded`, or
 *   `rate_limited`.
 */
export function checkChoices(
  api: Pick<BxvttClient, 'checkCharacter'>,
  body: CharacterRequest,
): Promise<CharacterCheck> {
  return api.checkCharacter(body);
}

/**
 * Checks the choices so far and explains the refusal that blocks the player from leaving a step. A refusal that a
 * later step fixes doesn't block, because the player hasn't reached that step.
 *
 * @param api - The API client.
 * @param body - The choices, with `ability_roll_id`.
 * @param upTo - The step the player is leaving.
 * @returns The refusal, or `null` when the player may go on.
 * @throws Whatever {@link checkChoices} throws.
 */
export async function checkProblem(
  api: Pick<BxvttClient, 'checkCharacter'>,
  body: CharacterRequest,
  upTo: StepId,
): Promise<WizardProblem | null> {
  const result = await checkChoices(api, body);
  if (result.valid || !result.problem) return null;
  const explained = explainInvalid(result.problem);
  if (
    explained.step !== null &&
    STEP_IDS.indexOf(explained.step) > STEP_IDS.indexOf(upTo) &&
    explained.step !== 'review'
  )
    return null;
  return explained;
}

/**
 * Fetches one of the user's ability rolls again. bxapi rolls the same dice from the roll's seed each time, so a
 * draft saved without its dice gets them back here.
 *
 * @param api - The API client.
 * @param rollId - The roll's ID.
 * @throws `not_found` for a roll the user doesn't have.
 */
export function fetchRoll(api: Pick<BxvttClient, 'getAbilityRoll'>, rollId: string): Promise<AbilityRoll> {
  return api.getAbilityRoll(rollId);
}

/** A refusal explained for the player, with the step that fixes it. */
export interface WizardProblem {
  /** The step to go back to, or `null` to stay. */
  step: StepId | null;
  title: string;
  sentences: string[];
  /** `info` for news the player did nothing to cause. Defaults to `warning`. */
  tone?: 'warning' | 'info';
}

/** What {@link explainCreationError} needs to know about the wizard. */
export interface ExplainOptions {
  /** Names for the IDs in rejections. */
  ctx?: TextContext;
  /**
   * The character's name, when the error comes from storing the character. A failure that isn't a refusal then
   * stays on the review step under a title that names the character.
   */
  name?: string;
}

/**
 * A problem as running text, for a place that shows no title of its own.
 *
 * @param problem - The problem.
 */
export function problemText(problem: WizardProblem): string {
  return [`${problem.title}.`, ...problem.sentences].join(' ');
}

/**
 * What the outfit step says about a refusal under its own title: the sentences, with the problem's title when it has
 * none or when they need it, as "Roll new ones." does.
 *
 * @param problem - The problem.
 */
export function cartSentences(problem: WizardProblem): string[] {
  return problem.sentences.length > 0 && problem.step !== 'roll' ? problem.sentences : [problemText(problem)];
}

/** The refusal for an ability roll that already made a character, or that a later character closed. */
export const ROLL_USED_PROBLEM: WizardProblem = {
  step: 'roll',
  title: 'You already made a character from these ability scores',
  sentences: [],
};

/** Codes that say an ability can't move in that direction at all. */
const BLOCKED = new Set([
  'creation.adjustment.not_lowerable',
  'creation.adjustment.prime_requisite_lowered',
  'creation.adjustment.class_restriction',
  'creation.adjustment.raise_not_prime_requisite',
]);

/**
 * Drops the lesser reasons for an ability that can't be traded at all, so "Dexterity can't be lowered" isn't
 * followed by advice on how far to lower it.
 */
export function oneReasonPerAbility<R extends { code: string; params: Record<string, unknown> }>(
  rejections: readonly R[],
): R[] {
  const blocked = new Set(
    rejections.filter((r) => BLOCKED.has(r.code)).map((r) => String(r.params.ability ?? '')),
  );
  return rejections.filter(
    (r) =>
      BLOCKED.has(r.code) ||
      !r.code.startsWith('creation.adjustment.') ||
      !blocked.has(String(r.params.ability ?? '')),
  );
}

function phrase(id: string, ctx: TextContext): string {
  return itemPhrase(resolveItemNoun(id, ctx));
}

function stepForCode(code: string): StepId {
  if (code.startsWith('creation.class.')) return 'class';
  if (code.startsWith('creation.adjustment.')) return 'adjust';
  if (code.startsWith('creation.languages.') || code.startsWith('magic.book.')) return 'identity';
  if (code.startsWith('items.')) return 'outfit';
  return 'review';
}

const STEP_TITLES: Record<StepId, string> = {
  roll: 'Roll new ability scores',
  class: 'Choose an eligible class',
  adjust: 'Check your ability trade',
  identity: 'Check your languages and spells',
  hp_gold: 'Roll your hit points and gold',
  outfit: 'Check your starting equipment',
  review: "Couldn't create character",
};

/** The banner title for a refusal that sends the player to a step. On the review step, it names the character. */
function stepTitle(step: StepId, name: string | undefined): string {
  return step === 'review' && name !== undefined ? `Couldn't create ${name}` : STEP_TITLES[step];
}

/**
 * Explains a `character_invalid` problem: what is wrong in the game's terms, and the step that fixes it.
 *
 * @param problem - The problem document.
 * @param ctx - Names for the IDs in the rejections.
 * @param name - The character's name, when the problem comes from storing the character.
 */
export function explainInvalid(
  problem: Problem,
  ctx: TextContext = emptyContext(),
  name?: string,
): WizardProblem {
  const rejections = oneReasonPerAbility(problem.rejections ?? []);
  if (rejections.length > 0) {
    const first = rejections[0];
    const step = first ? stepForCode(first.code) : 'review';
    const sentences = describeRejections(
      rejections.map((r) => ({ code: r.code, params: toParamMap(r.params) })),
      ctx,
    );
    return { step, title: stepTitle(step, name), sentences };
  }
  const id = typeof problem.id === 'string' ? problem.id : '';
  switch (problem.field) {
    case 'class_id':
      return {
        step: 'class',
        title: STEP_TITLES.class,
        sentences: [],
      };
    case 'purchases':
      return {
        step: 'outfit',
        title: STEP_TITLES.outfit,
        sentences: [`You can't buy ${phrase(id, ctx)} here.`],
      };
    case 'equip_item_ids':
      return {
        step: 'outfit',
        title: STEP_TITLES.outfit,
        sentences: [`You can't equip ${phrase(id, ctx)}, which isn't in your cart.`],
      };
    default:
      return {
        step: 'review',
        title: stepTitle('review', name),
        sentences: ["One of your choices isn't valid. Review each step."],
      };
  }
}

/**
 * Explains any error from creating or checking a character.
 *
 * @param error - The value from a `catch`.
 * @param options - Names for the IDs in rejections, and whether the wizard offers Start over.
 */
export function explainCreationError(error: unknown, options: ExplainOptions = {}): WizardProblem {
  const { ctx, name } = options;
  if (isProblem(error, 'character_invalid')) return explainInvalid(error.problem, ctx, name);
  if (isProblem(error, 'ability_roll_used')) return ROLL_USED_PROBLEM;
  if (isProblem(error, 'not_found')) {
    return {
      step: 'roll',
      title: "Couldn't find your ability scores",
      sentences: ['Roll new ones.'],
    };
  }
  if (isProblem(error, 'ability_roll_locked')) {
    const classId = error.problem.class_id;
    return {
      step: 'class',
      title: 'Your class is fixed',
      sentences: [
        classId === undefined
          ? 'You already rolled hit points.'
          : `You already rolled hit points as ${withArticle(classInSentence(classLabel(classId)))}.`,
      ],
    };
  }
  if (isProblem(error, 'hit_points_not_rolled')) {
    return {
      step: 'hp_gold',
      title: 'Roll your hit points first',
      sentences: [],
    };
  }
  if (isProblem(error, 'gold_not_rolled')) {
    return {
      step: 'hp_gold',
      title: 'Roll your starting gold first',
      sentences: [],
    };
  }
  const message = describeProblem(error);
  // The title names the character instead, so the body starts with the problem's own title. A detail such as "It
  // might be starting" then has its subject.
  if (name !== undefined)
    return {
      step: 'review',
      title: stepTitle('review', name),
      sentences: [`${message.title}. ${message.detail}`],
    };
  return { step: null, title: message.title, sentences: [message.detail] };
}

/**
 * Splits the refusals of a trade of ability points by the score each names, so each reason shows next to its
 * score, and the rest (such as points that don't add up) show once for the whole trade.
 *
 * @param problem - The `character_invalid` problem.
 * @param ctx - Names for the IDs in the rejections.
 * @param classId - The class the trade was checked for. A class restriction names it, as the step's disabled
 *   reason does, because bxapi's refusal names only the ability.
 */
export function explainByAbility(
  problem: Problem,
  ctx: TextContext = emptyContext(),
  classId: string | null = null,
): { byAbility: Partial<Record<string, string[]>>; general: string[] } {
  const byAbility: Partial<Record<string, string[]>> = {};
  const general: string[] = [];
  for (const rejection of oneReasonPerAbility(problem.rejections ?? [])) {
    const params = toParamMap(rejection.params);
    const named =
      rejection.code === 'creation.adjustment.class_restriction' && classId !== null
        ? { ...params, class: classId }
        : params;
    const [sentence] = describeRejections([{ code: rejection.code, params: named }], ctx);
    if (!sentence) continue;
    const ability = rejection.params.ability;
    if (typeof ability === 'string') (byAbility[ability] ??= []).push(sentence);
    else general.push(sentence);
  }
  return { byAbility, general };
}
