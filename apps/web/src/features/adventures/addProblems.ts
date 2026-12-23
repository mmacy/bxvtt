/**
 * What a person reads when the game can't add their adventure file or roll their dungeon. The words come from the cause that
 * the server names, and never from the game service.
 */
import { isProblem } from '@bxvtt/shared/client';
import { LIMITS } from '@bxvtt/shared/protocol';
import { describeProblem, underTitle } from '@/app';

/** Why something about an adventure didn't work: a sentence, with a title over it when there is one. */
export interface AdventureProblem {
  title?: string;
  text: string;
  /** Whether the adventure's author can see each problem at a table they referee. */
  forAuthor?: boolean;
}

/** The refusal of a file that isn't whole, before or after the browser sends it. */
export const DAMAGED: AdventureProblem = {
  title: 'This file is damaged or incomplete',
  text: 'Get a new copy and try again.',
};

/** The refusal of a file that holds something else. */
export const NOT_ADVENTURE: AdventureProblem = { text: "This file isn't an adventure." };

/** The refusal of a file over the size limit. */
export const TOO_LARGE: AdventureProblem = {
  text: `This file is larger than ${LIMITS.adventureBodyBytes / 1024 / 1024} MB, so it can't be added.`,
};

/** The refusal of one adventure more than the server keeps for a person. */
const LIMIT_REACHED: AdventureProblem = {
  text: "You can't keep more adventures. Remove one to add another.",
};

/**
 * Says why the server didn't add a file.
 *
 * @param error - The value from a `catch`.
 * @param file - The file's name, for a file that is newer than the server.
 */
export function addProblem(error: unknown, file: string): AdventureProblem {
  if (isProblem(error)) {
    const { code, reason, problem_count: count = 1 } = error.problem;
    if (code === 'bad_request') return DAMAGED;
    if (code === 'content_too_large') return TOO_LARGE;
    if (code === 'forbidden') return LIMIT_REACHED;
    if (code === 'version_unsupported')
      return {
        text: `${file} was made for a newer version of the game service. Ask the server host to update the game service.`,
      };
    if (code === 'content_invalid' && reason === 'not_adventure') return NOT_ADVENTURE;
    if (code === 'content_invalid' && reason === 'problems')
      return {
        title: "This adventure can't be played",
        text: `It has ${count} ${count === 1 ? 'problem' : 'problems'}. Ask its author for a corrected copy.`,
        forAuthor: true,
      };
    if (code === 'content_invalid') {
      const { title, detail } = describeProblem(error);
      return { title, text: detail };
    }
  }
  return { title: "Couldn't add the adventure", text: underTitle(describeProblem(error)) };
}

/**
 * Says why the server didn't roll a dungeon.
 *
 * @param error - The value from a `catch`.
 */
export function rollProblem(error: unknown): AdventureProblem {
  if (isProblem(error, 'forbidden')) return LIMIT_REACHED;
  if (isProblem(error, 'content_invalid'))
    return {
      text: "The game rolled a dungeon it can't play. Roll again, and tell the server host if it keeps happening.",
    };
  return { title: "The dungeon couldn't be rolled", text: underTitle(describeProblem(error)) };
}

/** What a file holds, or why it can't be an adventure. */
export type ReadFile = { ok: true; document: unknown } | { ok: false; problem: AdventureProblem };

/** Checks a file's size and its JSON in the browser, so a file that can't be an adventure is never sent. */
export async function readAdventureFile(file: File): Promise<ReadFile> {
  if (file.size > LIMITS.adventureBodyBytes) return { ok: false, problem: TOO_LARGE };
  let document: unknown;
  try {
    document = JSON.parse(await file.text());
  } catch {
    return { ok: false, problem: DAMAGED };
  }
  if (typeof document !== 'object' || document === null || Array.isArray(document))
    return { ok: false, problem: NOT_ADVENTURE };
  return { ok: true, document };
}
