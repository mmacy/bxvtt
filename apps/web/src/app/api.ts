/**
 * The one HTTP client of the app, and the text that turns a failed request into something a player can act on.
 *
 * Features never call `fetch`. They call a method of {@link getApi} (or a hook in `app/` that does), and pass
 * any error to {@link describeProblem} or {@link reportError}.
 */
import { BxvttClient, isProblem, type BxvttProblemError } from '@bxvtt/shared/client';
import { displayString, type Problem, type ProblemAct } from '@bxvtt/shared/protocol';
import { describeRejectionsText, diceIssueText } from '@bxvtt/shared/text';
import { toast } from '@/ui';
import { toParamMap } from './params';

/** Hears of every request that the server refused, with the token that the request had. */
type ProblemListener = (error: BxvttProblemError, token: string | null) => void;
let problemListener: ProblemListener | null = null;

let client = new BxvttClient({ onProblem: (error, token) => problemListener?.(error, token) });

/**
 * Sets the one listener for the problems of every request, whichever feature sent it. The identity uses it to learn that the
 * browser's sign-in ended.
 */
export function listenForProblems(listener: ProblemListener): void {
  problemListener = listener;
}

/** The shared {@link BxvttClient}. It sends the stored user token with every request. */
export function getApi(): BxvttClient {
  return client;
}

/**
 * Replaces the shared client. Tests call it with a fake; the app never does.
 *
 * @param next - The client to use from now on.
 */
export function setApi(next: BxvttClient): void {
  client = next;
}

/** A failed request, written for the player: what went wrong and what to do next. */
export interface ProblemMessage {
  /** One short sentence, for a toast title or a banner title. */
  title: string;
  /** What to do next, in one or two sentences, or an empty string when the title says everything. */
  detail: string;
  /** The stable problem code, for branching. Never show it. */
  code: string;
  /**
   * The game service's own message about a file it refused, which names the field at fault, for the person who
   * fixes the file. A banner shows it under a collapsed "Full message" section, and a toast leaves it out.
   */
  engineDetail?: string;
  /**
   * What's wrong with the dice of a command that the game refused: a sentence for each field at fault, by the field's
   * name, such as `amount_dice`. A form shows the sentence on that field.
   */
  diceErrors?: Readonly<Record<string, string>>;
}

/** Whether an error is a network failure: the request never reached the server, or the answer wasn't JSON. */
export function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError || error instanceof SyntaxError;
}

/** The sentence that tells the reader to try the action again. */
const RETRY = 'Try again.';

/**
 * A problem's text. `retry` marks a detail whose first sentence is [`RETRY`][RETRY], kept apart so a caller with its
 * own Try again control can leave it out (see [`DescribeOptions`][DescribeOptions]).
 */
interface ProblemText {
  title: string;
  detail: string;
  retry?: boolean;
}

/** How [`describeProblem`][describeProblem] words a problem for one place on screen. */
export interface DescribeOptions {
  /**
   * Whether the message sits beside a Try again control. The detail then leaves out its "Try again." sentence,
   * which the control already says. Defaults to `false`.
   */
  retryControl?: boolean;
}

/** The detail of a problem text, with the retry sentence unless the caller shows its own Try again control. */
function detailOf(text: ProblemText, options: DescribeOptions): string {
  return text.retry === true && options.retryControl !== true ? `${RETRY} ${text.detail}` : text.detail;
}

/** A problem with a code the client doesn't know. */
const UNKNOWN_PROBLEM: ProblemText = {
  title: "That didn't work",
  detail: 'If it keeps happening, reload the page.',
  retry: true,
};

/** An error that isn't a problem from the server or a network failure. */
const UNEXPECTED: ProblemText = {
  title: 'Something went wrong',
  detail: 'If it keeps happening, reload the page.',
  retry: true,
};

/** An action that came after someone else's. */
const MOVED_ON: ProblemText = {
  title: 'The table changed',
  detail: 'Someone acted just before you. Check the updated table and try again.',
};

const FIXED: Record<string, ProblemText> = {
  bad_request: {
    title: "The server couldn't process that request",
    detail: 'Reload the page and try again.',
  },
  unauthorized: {
    title: 'This browser is signed out',
    detail: 'Open your return link to play here again.',
  },
  signed_out_elsewhere: {
    title: 'This browser is signed out',
    detail:
      'Another browser signed this one out. To play here again, copy a new return link in a browser where you still play.',
  },
  token_retired: {
    title: 'You signed in from another browser',
    detail:
      'A referee approved your rejoin request in another browser, which signed this browser out. Keep playing in that browser, or open the table invite link here and choose "I\'ve played at this table before".',
  },
  referee_required: { title: 'Only a referee can do that', detail: 'Ask the referee at your table.' },
  name_required: {
    title: 'Choose your name first',
    detail: 'Other players at the table see this name. You can change it anytime.',
  },
  host_key_required: {
    title: 'Host key required to create a table',
    detail: 'Enter the host key from the server host.',
  },
  referee_command: { title: 'Only a referee can do that', detail: 'Ask the referee at your table.' },
  not_found: {
    title: "That's no longer here",
    detail: 'Someone might have removed it. Reload the page to see the table as it is now.',
  },
  invite_invalid: {
    title: "That invite link doesn't work",
    detail: 'Check the link, or ask the person who invited you for a new one.',
  },
  return_link_invalid: {
    title: "That return link doesn't work",
    detail: 'Copy a new one in a browser where you still play.',
  },
  last_referee: {
    title: 'Every table must have at least one referee',
    detail: 'Make another member a referee before stepping down.',
  },
  game_active: {
    title: 'A game is in progress',
    detail: 'Ask the referee to end the game first.',
  },
  no_game: {
    title: 'No game is in progress',
    detail: 'Ask the referee to start a game from the lobby.',
  },
  game_missing: {
    title: "The game can't be loaded",
    detail: "The game service no longer has this table's game.",
  },
  game_unreadable: {
    title: "The game can't be loaded",
    detail: "The game service has this game but can't read it.",
  },
  duplicate_character: {
    title: 'That character is already in the party',
    detail: 'Choose a different character.',
  },
  roster_empty: {
    title: 'The party is empty',
    detail: 'Add at least one character before starting the game.',
  },
  revision_conflict: MOVED_ON,
  walk_stopped: MOVED_ON,
  stale_version: {
    title: 'Someone else saved these notes first',
    detail: 'You are viewing their latest changes now. Apply your edit again.',
  },
  not_in_battle: {
    title: "The party isn't in battle",
    detail: 'You can declare actions only during a battle round.',
  },
  not_a_declarer: {
    title: "That character can't declare an action this round",
    detail: 'Choose a character who can act this round.',
  },
  declarations_incomplete: {
    title: 'Not everyone has declared an action',
    detail: 'Wait for every eligible character to declare, or ask the referee to resolve the round early.',
  },
  use_declarations: {
    title: 'Declare actions for the round first',
    detail: 'Declare an action for each character, then resolve the round.',
  },
  ability_roll_used: {
    title: 'You already used this ability roll',
    detail: 'Roll new ability scores to create another character.',
  },
  ability_roll_locked: {
    title: 'Your class is fixed for these ability scores',
    detail:
      'You rolled hit points for these ability scores, which fixed your class. To play another class, roll new ability scores.',
  },
  ability_rerolls_used: {
    title: "You've used all your rerolls",
    detail: 'Continue with the ability scores you rolled last, or ask the referee to allow another reroll.',
  },
  ability_roll_superseded: {
    title: 'You rolled newer ability scores',
    detail: 'Only your newest ability scores count, so continue with those.',
  },
  hit_points_not_rolled: {
    title: 'Roll your hit points first',
    detail: 'You roll your starting gold after your hit points.',
  },
  gold_not_rolled: {
    title: 'Roll your starting gold first',
    detail: 'Roll your starting gold so you know how much you can spend, then choose your equipment.',
  },
  version_unsupported: {
    title: 'This server does not support that file version',
    detail: 'Ask the server host to update the game service, or export the file in an older format.',
  },
  session_busy: { title: 'The table is busy', detail: 'Wait a moment and try again.' },
  adventure_unread: {
    title: 'This dungeon is unread',
    detail: 'Open its stocking from its card and confirm that you want to read it.',
  },
  adventure_read_only: {
    title: "Built-in adventures can't be deleted",
    detail: 'You can delete only adventures uploaded to this table.',
  },
  content_too_large: {
    title: 'That file or message is too large',
    detail: 'An adventure file can be up to 8 MB, and anything else you send can be up to 64 KB.',
  },
  unsupported_media_type: {
    title: 'Unsupported request format',
    detail: 'Reload the page and try again.',
  },
  validation_error: {
    title: 'Check what you entered',
    detail: "One of these values isn't accepted.",
  },
  unknown_command: {
    title: "That action isn't recognized",
    detail: 'Reload the page. The server might have been updated.',
  },
  party_invalid: {
    title: "These characters can't form a party",
    detail: 'Check the roster and try again.',
  },
  internal_error: {
    title: 'Something went wrong on the server',
    detail: 'If it keeps happening, contact the server host.',
    retry: true,
  },
  bxapi_error: {
    title: 'The game server returned an unexpected response',
    detail: 'If it keeps happening, contact the server host.',
    retry: true,
  },
  save_unreadable: {
    title: "This save can't be restored",
    detail:
      'The game was updated after this save was made, so it no longer loads. Restore a newer save, or start a new game from the lobby.',
  },
  restore_not_saved: {
    title: "Couldn't restore the save",
    detail: "The game couldn't save this moment first, so nothing changed. Try again.",
  },
  restore_pending: { title: "Couldn't restore the save", detail: 'Wait a moment and try again.' },
  bxapi_unavailable: {
    title: "Can't reach the game service",
    detail:
      "The server can't reach the game service. Ask the server host to start the game service, then try again.",
  },
  bxapi_outdated: {
    title: 'The game service is out of date',
    detail: "Games can't run until it's updated. Ask the server host to update the game service.",
  },
  bxapi_storage_full: {
    title: 'Server storage is full',
    detail:
      "You can't create characters, start games, make moves, or save until space is freed. A referee can delete unused tables and old saves, or ask the server host to raise the storage limit.",
  },
  method_not_allowed: {
    title: 'The server rejected that request method',
    detail: 'Reload the page. The server might have been updated.',
  },
  server_unavailable: {
    title: "The bxvtt server isn't responding",
    detail: 'It might be starting or restarting. Wait a few seconds and try again.',
  },
  invalid_response: {
    title: 'Received an unreadable response from the server',
    detail: 'Reload the page. If it keeps happening, check that this address points to your bxvtt server.',
  },
  character_invalid: {
    title: "Those character choices aren't valid",
    detail: 'Review your choices and try again.',
  },
  rejoin_member_online: {
    title: 'That member is at the table right now',
    detail:
      "You can't rejoin as someone who is currently online. If that's you in another browser, keep playing in that browser.",
  },
  rejoin_pending: {
    title: 'A rejoin request is already pending',
    detail:
      'Someone already asked to rejoin as this member. Try again after a referee responds or the request expires in a few minutes.',
  },
  rejoin_not_pending: {
    title: 'That rejoin request has ended',
    detail:
      'A referee responded, the request expired, or it was cancelled. Send a new rejoin request if you still need one.',
  },
  rejoin_no_approver: {
    title: 'No referee is available to approve this rejoin request',
    detail:
      "Referees can't approve their own rejoin requests. If you are the server host, open bxvtt at its local address on the host computer, where you are still signed in.",
  },
};

/** The text for the codes that read differently in a game with no referee. Any other code reads as it does in {@link FIXED}. */
const IN_GAME: Record<string, ProblemText> = {
  host_key_required: {
    title: 'Starting a game here needs the host key',
    detail: 'Enter the host key from the server host.',
  },
  referee_required: UNKNOWN_PROBLEM,
  referee_command: UNKNOWN_PROBLEM,
  name_required: { title: 'Choose your name first', detail: 'Your friends see this name.' },
  not_found: {
    title: "That's no longer here",
    detail: 'Reload the page to see the game as it is now.',
  },
  game_active: { title: 'A game is in progress', detail: 'Finish that game or delete it first.' },
  no_game: { title: "The adventure hasn't begun yet", detail: '' },
  game_missing: {
    title: "The game can't be loaded",
    detail: 'The game service no longer has this game.',
  },
  revision_conflict: { title: 'The game changed', detail: 'Look at what changed, then try again.' },
  declarations_incomplete: {
    title: 'Not everyone has declared',
    detail: 'The round resolves when every character who can act has declared.',
  },
  ability_rerolls_used: {
    title: "You've used all your rerolls",
    detail: 'Continue with the ability scores you rolled last.',
  },
  session_busy: { title: 'The game is busy', detail: 'Wait a moment and try again.' },
  adventure_read_only: {
    title: "You can't remove this adventure",
    detail: "It's included with bxvtt.",
  },
  party_invalid: {
    title: "These characters can't form a party",
    detail: 'Check the party and try again.',
  },
  save_unreadable: {
    title: "This save can't be restored",
    detail:
      'The game was updated after this save was made, so it no longer loads. Restore a newer save, or play the adventure again from the start.',
  },
  bxapi_storage_full: {
    title: 'Server storage is full',
    detail:
      "You can't create characters, start games, make moves, or save until space is freed. Delete games and saves you no longer need, or ask the server host to raise the storage limit.",
  },
  rejoin_not_pending: {
    title: 'That request has ended',
    detail: 'Ask again if you still want to come back.',
  },
  rejoin_no_approver: {
    title: 'Nobody is here to let you in',
    detail: 'Ask again when a friend is playing, or open your return link.',
  },
};

/** What needs the host's key, as the title of a refusal without it. */
const KEY_NEEDED: Partial<Record<ProblemAct, string>> = {
  start_game: 'Starting a game here needs the host key',
  add_adventure: 'Adding an adventure here needs the host key',
  roll_dungeon: 'Rolling a dungeon here needs the host key',
};

/** A number of things, such as "1 second" or "12 seconds". */
function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/** A sentence from the server that says everything, as a title. Two sentences stay under the code's own title. */
function wholeSentence(detail: string): ProblemText | null {
  const text = detail.trim();
  return text === '' || /[.!?]\s/.test(text) ? null : { title: text.replace(/\.$/, ''), detail: '' };
}

/** The text for a cause that the server names apart from its code, at any table, or `null` for any other. */
function textForReason(problem: Problem): ProblemText | null {
  const { limit, retry_after: seconds } = problem;
  const most = limit?.toLocaleString('en-US') ?? '';
  const refused = (cause: string): ProblemText => ({ title: "This adventure can't be added", detail: cause });
  if (problem.code === 'name_required' && problem.act === 'create_table')
    return { title: 'Choose your name first', detail: 'Your players see this name.' };
  switch (problem.reason) {
    case 'adventure_added':
      return { title: "This adventure can't be played", detail: 'Ask its author for a corrected copy.' };
    case 'adventure_rolled':
      return { title: "This dungeon can't be played", detail: 'Roll a new one.' };
    case 'adventure_included':
      return {
        title: "The game service can't load this adventure",
        detail: 'Ask the server host to update bxvtt.',
      };
    case 'roll_refused':
      return {
        title: "The game rolled a dungeon it can't play",
        detail: 'Roll again, and tell the server host if it keeps happening.',
      };
    // Only a person who adds a file of their own gets a count. A referee gets the list of problems.
    case 'not_adventure':
      return { title: "This file isn't an adventure", detail: '' };
    case 'problems': {
      const n = problem.problem_count;
      return n === undefined
        ? null
        : {
            title: "This adventure can't be played",
            detail: `It has ${count(n, 'problem')}. Ask its author for a corrected copy.`,
          };
    }
    case 'name_empty':
      return refused('It has no name.');
    case 'name_too_long':
      return refused(`Its name is longer than ${most} characters.`);
    case 'description_too_long':
      return refused(`Its description is longer than ${most} characters.`);
    case 'too_many_hooks':
      return refused(`It has more than ${most} lines under Why go.`);
    case 'hook_too_long':
      return refused(`A line under Why go is longer than ${most} characters.`);
    case 'town_too_long':
      return refused(`Its town's name or description is longer than ${most} characters.`);
    case 'key_missing': {
      const title = problem.act === undefined ? undefined : KEY_NEEDED[problem.act];
      return title === undefined ? null : { title, detail: 'Enter the host key from the server host.' };
    }
    case 'key_wrong':
      return problem.act === 'create_table'
        ? null
        : { title: "That host key isn't right", detail: 'Check it with the server host.' };
    case 'not_offered':
      return UNKNOWN_PROBLEM;
    case 'party_room': {
      const { places } = problem;
      if (places === undefined) return null;
      return {
        title:
          places === 0 ? 'The party is full' : `The party has room for ${count(places, 'more character')}`,
        detail: '',
      };
    }
    case 'starter_only':
      return problem.name === undefined || problem.name === null || problem.act === undefined
        ? null
        : {
            title:
              problem.act === 'delete_game'
                ? `Only ${problem.name} can delete this game`
                : `Only ${problem.name} can remove someone from this game`,
            detail: '',
          };
    case 'played_in_game':
      return problem.character === undefined || problem.game === undefined
        ? null
        : {
            title: `You can't delete ${problem.character} while ${problem.name ?? 'someone else'} plays them in ${problem.game}`,
            detail: '',
          };
    case 'person_gone':
      return { title: `${problem.name ?? 'That person'} is no longer in this game`, detail: '' };
    case 'marks_full':
      return { title: 'Too many map marks on this level', detail: problem.detail };
    case 'rolling_fast':
      return seconds === undefined
        ? null
        : {
            title: "You're rolling too quickly",
            detail: `Wait ${count(seconds, 'second')}, then roll again.`,
          };
    case 'acting_fast':
      return seconds === undefined
        ? null
        : { title: "You're acting too quickly", detail: `Wait ${count(seconds, 'second')}, then try again.` };
    // Waiting changes neither of the next two, so each reads as it does before the limit.
    case 'return_link_invalid':
      return FIXED.return_link_invalid ?? null;
    case 'unauthorized':
      return FIXED.unauthorized ?? null;
    case 'return_link_fast':
      return seconds === undefined
        ? null
        : {
            title: 'Too many sign-ins in a short while',
            detail: `Wait ${count(Math.ceil(seconds / 60), 'minute')}, then open your return link again.`,
          };
    default:
      return null;
  }
}

/** The text for a problem in a game with no referee whose words depend on more than the code, or `null` for any other. */
function textInGame(problem: Problem): ProblemText | null {
  const { code, name } = problem;
  switch (code) {
    // The server words the two that a person can cause, and says "That didn't work." for the rest.
    case 'referee_required':
      return problem.detail.startsWith(UNKNOWN_PROBLEM.title) ? null : wholeSentence(problem.detail);
    case 'game_active':
    case 'duplicate_character':
    case 'restore_pending':
      return wholeSentence(problem.detail);
    // Of the files that a person in such a game adds, only an adventure has a version.
    case 'version_unsupported':
      return {
        title: 'This adventure file was made for a newer version of the game service',
        detail: 'Ask the server host to update the game service.',
      };
    case 'not_found':
      if (problem.resource === 'question')
        return { title: 'The question ended before you answered', detail: '' };
      // The server says which: an adventure of the person's own, or something of the game's that is gone.
      return problem.resource === 'adventure' ? wholeSentence(problem.detail) : null;
    case 'walk_stopped':
      return problem.acted_first === undefined
        ? wholeSentence(problem.detail)
        : (IN_GAME.revision_conflict ?? null);
    case 'revision_conflict':
      return problem.acted_first === undefined
        ? { title: 'The game changed before you acted', detail: '' }
        : null;
    case 'rejoin_member_online':
      return name == null
        ? UNKNOWN_PROBLEM
        : {
            title: `${name} is in the game right now`,
            detail: "If that's you in another browser, keep playing there.",
          };
    case 'rejoin_pending':
      return name == null
        ? UNKNOWN_PROBLEM
        : {
            title: `Someone already asked to come back as ${name}`,
            detail: 'Try again after a friend answers.',
          };
    default:
      return null;
  }
}

function describeKnownProblem(problem: Problem, options: DescribeOptions): ProblemMessage {
  const code = problem.code;
  const inGame = problem.no_referee === true;
  const special = textForReason(problem) ?? (inGame ? textInGame(problem) : null);
  if (special !== null) return { code, title: special.title, detail: detailOf(special, options) };
  if (code === 'rate_limited') {
    const seconds = problem.retry_after;
    return {
      code,
      title: 'Too many requests',
      detail:
        seconds === undefined
          ? 'Wait a moment and try again.'
          : `Wait ${seconds === 1 ? '1 second' : `${seconds} seconds`} and try again.`,
    };
  }
  if (code === 'character_invalid' && problem.rejections && problem.rejections.length > 0) {
    return {
      code,
      title: "Those character choices aren't valid",
      detail: describeRejectionsText(
        problem.rejections.map((r) => ({ code: r.code, params: toParamMap(r.params) })),
      ),
    };
  }
  // The server writes these details for a person: a seat check ("Only the player in Brenna's seat..."), a
  // quota ("You have 200 characters, the most this server keeps..."), or a full level of annotations.
  if (code === 'forbidden') {
    return { code, title: "You can't do that here", detail: problem.detail };
  }
  if (code === 'signed_out_elsewhere' && problem.limit !== undefined) {
    return {
      code,
      title: 'This browser is signed out',
      detail: `You can be signed in on ${problem.limit} browsers at once, and this one had gone unused the longest. Open your return link to play here again.`,
    };
  }
  // The server names the character and says what to do: "Wren is in the party. Retire Wren first."
  // The text here is the fallback for a problem that arrives with no detail.
  if (code === 'game_active' || code === 'party_invalid' || code === 'duplicate_character') {
    const fixed = (inGame ? IN_GAME[code] : undefined) ?? FIXED[code];
    const detail = problem.detail.trim() === '' ? fixed?.detail : problem.detail;
    return { code, title: fixed?.title ?? UNKNOWN_PROBLEM.title, detail: detail ?? UNKNOWN_PROBLEM.detail };
  }
  if (code === 'content_too_large' && /annotations/.test(problem.detail)) {
    return { code, title: 'Too many map marks on this level', detail: problem.detail };
  }
  if (code === 'content_invalid') {
    // The server writes the detail for a refused adventure or save, and keeps the game service's message apart.
    if (problem.engine_detail !== undefined) {
      return {
        code,
        title: "The game service can't load this file",
        detail: problem.detail,
        engineDetail: problem.engine_detail,
      };
    }
    return { code, title: "That file isn't valid", detail: problem.detail };
  }
  const fixed = (inGame ? IN_GAME[code] : undefined) ?? FIXED[code];
  if (code === 'validation_error' && fixed !== undefined && problem.errors !== undefined) {
    const dice = problem.errors.flatMap((issue) => {
      const field = issue.path.at(-1);
      const sentence = diceIssueText(issue);
      return typeof field === 'string' && sentence !== null ? [[field, sentence] as const] : [];
    });
    return {
      code,
      title: fixed.title,
      detail: detailOf(fixed, options),
      ...(dice.length > 0 ? { diceErrors: Object.fromEntries(dice) } : {}),
    };
  }
  if (fixed !== undefined) return { code, title: fixed.title, detail: detailOf(fixed, options) };
  return { code, title: UNKNOWN_PROBLEM.title, detail: detailOf(UNKNOWN_PROBLEM, options) };
}

/**
 * Turns any error from an API call into a message for the player.
 *
 * @param error - The value from a `catch`.
 * @param options - Where the message shows, such as beside a Try again control.
 * @returns A title and a next step. The code is for branching only.
 */
export function describeProblem(error: unknown, options: DescribeOptions = {}): ProblemMessage {
  if (isProblem(error)) return describeKnownProblem(error.problem, options);
  if (isNetworkError(error)) {
    return {
      code: 'network',
      title: "Can't reach the bxvtt server",
      detail: 'Check your connection, or ask the server host whether the server is running.',
    };
  }
  return { code: 'unknown', title: UNEXPECTED.title, detail: detailOf(UNEXPECTED, options) };
}

/**
 * Whether the table page switches to a screen of its own for this problem, so a toast would say the same thing
 * twice. A game that the game service lost (`game_missing`) closes the table's connection, and the page shows
 * why and the way out.
 *
 * @param problem - The described problem.
 */
export function hasOwnScreen(problem: ProblemMessage): boolean {
  return problem.code === 'game_missing';
}

/**
 * A problem's sentences under a title that the caller chose, such as "Couldn't change the rules". A refusal that the
 * server worded for a person (`forbidden`, with a detail) reads alone, because "You can't do that here." would
 * repeat the title. Any other problem keeps its own title as the first sentence.
 *
 * @param problem - The described problem.
 */
export function underTitle(problem: ProblemMessage): string {
  if (problem.code === 'forbidden' && problem.detail.trim() !== '') return problem.detail;
  return `${problem.title}. ${problem.detail}`.trim();
}

/**
 * Shows an error toast for a failed API call, unless the page shows the problem on a screen of its own.
 *
 * @param error - The value from a `catch`.
 * @param options - `title` replaces the problem's title, such as "Couldn't save the game".
 * @returns The message that the toast showed.
 */
export function reportError(error: unknown, options: { title?: string } = {}): ProblemMessage {
  const message = describeProblem(error);
  if (hasOwnScreen(message)) return message;
  // A refused document has its own sentence, and the title above it would only repeat it.
  const repeats = options.title === undefined || message.engineDetail !== undefined;
  toast.error(options.title ?? message.title, {
    description: repeats ? message.detail : underTitle(message),
    id: `problem-${message.code}`,
  });
  return message;
}

/** Why the server would refuse a display string: nothing after trimming, too many characters, or invisible ones. */
export type DisplayStringIssue = 'empty' | 'too_long' | 'invisible';

/**
 * Checks a display string (a user name, table name, save label, or character name) the way the server will, and
 * says which rule it breaks. A form that words the problem its own way branches on the result.
 *
 * @param value - The text the user typed.
 * @param max - The most characters it may have, such as `LIMITS.userName`.
 * @returns The rule the text breaks, or `null` when the text is fine.
 */
export function displayStringIssue(value: string, max: number): DisplayStringIssue | null {
  const text = value.trim();
  if (text === '') return 'empty';
  if ([...text].length > max) return 'too_long';
  if (!displayString(max).safeParse(text).success) return 'invisible';
  return null;
}

/**
 * Checks a display string (a user name, table name, or save label) the way the server will, so a form can stop
 * the user before the server refuses it.
 *
 * @param value - The text the user typed.
 * @param max - The most characters it may have, such as `LIMITS.userName`.
 * @returns A sentence that explains the problem, or `null` when the text is fine.
 */
export function displayStringProblem(value: string, max: number): string | null {
  switch (displayStringIssue(value, max)) {
    case 'empty':
      return 'Enter at least one character.';
    case 'too_long':
      return `Use at most ${max} characters.`;
    case 'invisible':
      return "Remove the invisible characters. Names can't contain control characters or text direction marks.";
    case null:
      return null;
  }
}
