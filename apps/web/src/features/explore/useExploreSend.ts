/**
 * Sends exploration commands through `useSendCommand`, and adds what exploration needs on top:
 *
 * - The session lore learns from each refusal and from each accepted command's events.
 * - A refused move, or a refused door that a move tried to open, shows as a bump and a short line on the map
 *   instead of a toast, so holding an arrow key against a wall stays calm.
 * - An accepted command that produced nothing the players can see, such as a failed lock pick, says so.
 */
import type { GameState, WalkStep } from '@bxvtt/shared/protocol';
import {
  contextFromPlayerView,
  blockedDoorText,
  describeEvents,
  hasAuthorsWords,
  isPlayerVisible,
  type TextContext,
} from '@bxvtt/shared/text';
import { useCallback, useEffect, useRef } from 'react';
import {
  useNoReferee,
  usePageCollapsed,
  useSendCommand,
  useTableStoreApi,
  useTextContext,
  type GameCommand,
  type SendResult,
} from '@/app';
import { toast, usePageFits } from '@/ui';
import { useMapFeedback } from './feedback';
import { isPlainStep } from './plainStep';
import { isDirection, learnFromEvents, learnFromRefusal, useLoreStore } from './lore';

export interface ExploreSendOptions {
  /**
   * Where a refusal shows: `map` puts it beside the party (for moves and turns), `inline` leaves it to the caller
   * (for a form), and `toast` (the default) uses the app's refusal toast.
   */
  feedback?: 'map' | 'inline' | 'toast';
  /** What to say when bxapi accepts the command and nothing visible happens. */
  nothingText?: string;
  /** A held or repeated movement input, which the app drops while busy instead of queueing. */
  repeatable?: boolean;
  /** The walk that the command is a step of. The line beside the actions says the walk, so the step says nothing more. */
  walk?: WalkStep;
  /** The friend's question that the command answers. */
  questionId?: string;
}

/** Commands whose result the map or the encounter already shows, so no line appears beside the party. */
const QUIET_COMMANDS: ReadonlySet<string> = new Set([
  'move_party',
  'turn_party',
  'use_stairs',
  'travel_to_town',
  'approach',
  'set_out',
  'travel',
  'enter_town',
  'enter_dungeon',
  'leave_dungeon',
]);

/** The modes in which the line says what else a quiet command did, such as a trap on a step, or hunger on a march. */
const TELLS_MORE: ReadonlySet<string> = new Set(['exploring', 'traveling']);

/** The categories of lines that say what the action itself did, rather than the time it took. */
const OUTCOME_SKIPS: ReadonlySet<string> = new Set(['time', 'journal', 'quest']);

/**
 * The events of a command, each with its message, without what the party paid for a use of a thing, when the use has a
 * text of its own. The use had its price on it, so the line has room for what the use did. The story has both.
 */
function withoutPrice(
  events: Parameters<typeof describeEvents>[0],
  messages: readonly string[],
): { events: Parameters<typeof describeEvents>[0]; messages: string[] } {
  const used = events.findIndex(
    (event) =>
      event.event_type === 'feature_used' &&
      typeof event['narrative'] === 'string' &&
      event['narrative'].trim() !== '',
  );
  const stays = (index: number) => index > used || events[index]?.event_type !== 'items_removed';
  return {
    events: events.filter((_, index) => stays(index)),
    messages: messages.filter((_, index) => stays(index)),
  };
}

/**
 * The line that says what an accepted command did, for the short note beside the party: the first player-visible
 * line that isn't about time passing.
 */
export function outcomeLine(
  events: Parameters<typeof describeEvents>[0],
  messages: readonly string[],
  ctx: TextContext,
): string | null {
  const told = withoutPrice(events, messages);
  const lines = describeEvents(told.events, ctx, { only: 'player', messages: told.messages });
  return (lines.find((line) => !OUTCOME_SKIPS.has(line.category)) ?? lines[0])?.text ?? null;
}

/**
 * The text context for what a command did, from the game that its answer brought. The answer comes before the screen
 * renders that game, so the screen's own context can still name the creatures of an earlier encounter, and it has no clock
 * for the end of a rest.
 *
 * @param ctx - The screen's context.
 * @param game - The game in the command's answer.
 * @param command - The command's `command_type`.
 */
export function contextAfter(ctx: TextContext, game: GameState, command: string): TextContext {
  return { ...contextFromPlayerView(game.view, ctx), entryRounds: game.view.clock_rounds, command };
}

/** The most text that two lines beside the actions hold on a phone, in characters. */
const LINE_ROOM = 110;

/**
 * What an accepted command did, for the line beside the actions in a game with no referee: every line that isn't about
 * time passing, as far as the line has room, such as a trap and the damage it does.
 *
 * @param step - Whether the command was a step, whose move and door the map shows. The rest of what it did counts.
 * @param whole - Whether the line has room for everything, as it does for an author's text while the story is out of sight.
 * @returns The text, or `null` when a step did nothing else.
 */
export function outcomeText(
  events: Parameters<typeof describeEvents>[0],
  messages: readonly string[],
  ctx: TextContext,
  step: boolean,
  whole = false,
): string | null {
  const told = withoutPrice(events, messages);
  const lines = describeEvents(told.events, ctx, { only: 'player', messages: told.messages });
  // The end of a rest of several days says how long it was and what stopped it. The days before it are the story's.
  const restEnded = lines.find((line) => line.eventType === 'rest_ended');
  if (restEnded !== undefined) return restEnded.text;
  const results = lines.filter(
    (line) =>
      !OUTCOME_SKIPS.has(line.category) &&
      !(step && (line.category === 'movement' || line.category === 'door' || line.category === 'encounter')),
  );
  if (results.length === 0) return step ? null : (lines[0]?.text ?? null);
  // The page announces where the party arrives, so the line has an arrival only when the command did nothing else.
  const others = results.filter((line) => line.eventType !== 'location_entered');
  let text = '';
  for (const line of others.length > 0 ? others : results) {
    if (!whole && text !== '' && text.length + line.text.length >= LINE_ROOM) break;
    text = text === '' ? line.text : `${text} ${line.text}`;
  }
  return text;
}

/** The first sentence of a refusal, which is enough beside the party: `No way west.` */
export function firstSentence(text: string): string {
  const match = /^.*?[.!?](?=\s|$)/.exec(text);
  return match ? match[0] : text;
}

/** The sentence for an accepted command with no visible result. */
export const NOTHING_HAPPENS = 'Nothing seems to happen.';

/**
 * A `send` for exploration commands, with the lore and the map feedback wired in.
 *
 * @returns `send`, whether a command is in flight, and its type.
 */
export function useExploreSend(): {
  send: (command: GameCommand, options?: ExploreSendOptions) => Promise<SendResult>;
  pending: boolean;
  pendingType: string | null;
} {
  const inner = useSendCommand();
  const innerSend = inner.send;
  const store = useTableStoreApi();
  const updateLore = useLoreStore((s) => s.update);
  const say = useMapFeedback((s) => s.say);
  const bumpInto = useMapFeedback((s) => s.bumpInto);
  const ctx = useTextContext();
  const noReferee = useNoReferee();
  const pageFits = usePageFits();
  const pageCollapsed = usePageCollapsed();
  const onCard = !pageFits || pageCollapsed;
  const ctxRef = useRef(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  }, [ctx]);

  const send = useCallback(
    async (command: GameCommand, options: ExploreSendOptions = {}): Promise<SendResult> => {
      const before = store.getState().game;
      const onMap = options.feedback === 'map';
      // A game with no referee keeps a line beside the actions, so a refusal goes there instead of a toast.
      const onLine = noReferee && !onMap && options.feedback !== 'inline';
      const result = await innerSend(command, {
        display: onMap || onLine || options.feedback === 'inline' ? 'inline' : 'toast',
        repeatable: options.repeatable,
        walk: options.walk,
        questionId: options.questionId,
      });
      if (before === null) return result;
      const { tableId } = store.getState();
      const sessionId = before.session_id;
      const location = before.view.location;
      if (result.status === 'refused') {
        updateLore(tableId, sessionId, (lore) =>
          learnFromRefusal(lore, command, result.rejections, location),
        );
        if (onLine) say(result.message);
        if (onMap) {
          const refusal = result.sentences[0] ?? result.message;
          // A door's refusal can carry its author's words, such as what the door asks for, which it states in
          // full, as the door's menu does.
          const shown = command.command_type === 'open_door' ? refusal : firstSentence(refusal);
          say(shown);
          const direction = command['direction'] ?? command['facing'];
          // A step that opens a door first bumps into the door that refused it.
          if (
            (command.command_type === 'move_party' || command.command_type === 'open_door') &&
            isDirection(direction)
          ) {
            bumpInto(direction);
          }
        }
      } else if (result.status === 'accepted') {
        updateLore(tableId, sessionId, (lore) =>
          learnFromEvents(lore, result.result.events, location, command),
        );
        if (command.command_type === 'open_door') {
          const blocked = blockedDoorText(result.result.events, ctxRef.current);
          if (blocked) {
            say(blocked);
            const direction = command['direction'];
            if (onMap && isDirection(direction)) bumpInto(direction);
            return result;
          }
        }
        // The map shows a door that opens, and the story tells the rest.
        const quiet = QUIET_COMMANDS.has(command.command_type) || options.walk !== undefined;
        const shownAlready = noReferee
          ? isPlainStep(result.result.events, () => quiet)
          : options.walk !== undefined;
        if (shownAlready) return result;
        const after = contextAfter(ctxRef.current, result.result.game, command.command_type);
        if (!result.result.events.some((event) => isPlayerVisible(event))) {
          const nothing = options.nothingText ?? NOTHING_HAPPENS;
          if (noReferee) say(nothing, 'info');
          else toast.info(nothing, { id: 'explore-nothing' });
        } else if (noReferee) {
          // A step that a trap or a dying torch interrupts says so, which is also why a walk stopped there. A meeting has
          // its own place on screen.
          // Without the story beside it, the line is where an author's words are read.
          const whole = onCard && hasAuthorsWords(result.result.events);
          const line = outcomeText(result.result.events, result.result.messages, after, quiet, whole);
          // Without the page column, the encounter's card plays what an act during the encounter did.
          const played = result.result.game.mode === 'encounter' && onCard;
          if (line !== null && !played && (!quiet || TELLS_MORE.has(result.result.game.mode)))
            say(line, 'info', whole);
        } else if (!quiet) {
          const line = outcomeLine(result.result.events, result.result.messages, after);
          if (line) say(line, 'info');
        }
      } else if (result.status === 'conflict' || result.status === 'skipped') {
        // A walk says itself how it ended, and an extra repeat of a held key says nothing.
        const silent = options.walk !== undefined || options.repeatable === true;
        const { message } = result;
        if (noReferee && (onMap || onLine) && message !== null && !(result.status === 'skipped' && silent))
          say(message);
      } else if (
        result.status === 'error' &&
        noReferee &&
        (onMap || onLine) &&
        result.problem.code === 'rate_limited'
      ) {
        say(result.message);
      } else if (result.status === 'error' && (onMap || onLine)) {
        toast.error(result.problem.title, {
          description: result.problem.detail,
          id: `problem-${result.problem.code}`,
        });
      }
      return result;
    },
    [innerSend, store, updateLore, say, bumpInto, ctxRef, noReferee, onCard],
  );

  return { send, pending: inner.pending, pendingType: inner.pendingType };
}
