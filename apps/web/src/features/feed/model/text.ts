/**
 * Sentences for system notices and the times on feed entries.
 */
import type { SystemEntry } from '@bxvtt/shared/protocol';
import {
  classInSentence,
  classLabel,
  commandInfo,
  describeRecordedRejections,
  extendContextWithEntryNames,
  lowerFirst,
  memberName,
  nameInSentence,
  type TextContext,
} from '@bxvtt/shared/text';

/** Names a user, or says the user left the table. */
export type NameOf = (userId: string | null | undefined) => string;

const AUTOSAVE_PREFIX = /^Autosave:\s*/;

function param(entry: SystemEntry, key: string): string | null {
  const value = entry.params[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The adventure's name on a `game_started` notice, which the start divider shows as its title, or `null` when the
 * notice names none.
 *
 * @param entry - The notice.
 */
export function startedAdventureName(entry: SystemEntry): string | null {
  return entry.code === 'game_started' ? param(entry, 'adventure_name') : null;
}

/** How the story speaks of the people in a game with no referee. */
export interface GameVoice {
  /** Whether entries name the person behind them. They don't while one person has the game to themselves. */
  named: boolean;
}

/** The sentence for a restored save. A game's own save and one that someone named read differently. */
function restoredSentence(entry: SystemEntry, lead: string): string {
  const label = param(entry, 'label');
  if (label === null) return `${lead} a save.`;
  return AUTOSAVE_PREFIX.test(label)
    ? `${lead} an autosave: ${lowerFirst(label.replace(AUTOSAVE_PREFIX, ''))}.`
    : `${lead} the save “${label}”.`;
}

/**
 * The sentence for a notice at a game with no referee, where it differs from the one at a table with a referee, or
 * `null` where it doesn't. An empty sentence means the notice says nothing.
 */
function gameSentence(entry: SystemEntry, nameOf: NameOf, { named }: GameVoice): string | null {
  const actor = nameOf(entry.user_id);
  const subject = nameOf(param(entry, 'user_id'));
  switch (entry.code) {
    case 'member_joined':
      return `${subject} joined the game.`;
    case 'member_left':
      return `${subject} left the game.`;
    case 'member_rejoined':
      return `${actor} let ${subject} in from another browser.`;
    case 'member_removed':
      return `${actor} removed ${subject} from the game.`;
    case 'game_started':
      return named ? `${actor} began the adventure.` : '';
    case 'save_restored':
      return named ? null : restoredSentence(entry, 'Play continues from');
    default:
      return null;
  }
}

/**
 * The sentence for a system notice, such as "Ruth restored the save “Before the crypt”."
 *
 * @param entry - The notice.
 * @param nameOf - Names a user by ID.
 * @param ctx - The text context, to name a party member.
 * @param game - How a game with no referee speaks of its people, or `null` at a table with a referee.
 * @returns The sentence, or an empty string for a notice that says nothing here.
 */
export function systemSentence(
  entry: SystemEntry,
  nameOf: NameOf,
  ctx: TextContext,
  game: GameVoice | null = null,
): string {
  const own = game === null ? null : gameSentence(entry, nameOf, game);
  if (own !== null) return own;
  const actor = nameOf(entry.user_id);
  const subject = nameOf(param(entry, 'user_id'));
  switch (entry.code) {
    case 'member_joined':
      return `${subject} joined the table.`;
    case 'member_left':
      return `${subject} left the table.`;
    case 'member_rejoined':
      return `${actor} let ${subject} back into the table.`;
    case 'member_removed':
      return `${actor} removed ${subject} from the table.`;
    case 'role_changed':
      return param(entry, 'role') === 'referee'
        ? `${actor} made ${subject} a referee.`
        : `${actor} made ${subject} a player.`;
    case 'game_started':
      // The start divider's title names the adventure above this line.
      return `${actor} started the game.`;
    case 'game_ended':
      return `${actor} ended the game and returned the table to the lobby.`;
    case 'save_created':
      // Saves have no line in the story. The person who saves reads a notice, and the saves dialog lists them.
      return '';
    case 'save_restored':
      return restoredSentence(entry, `${actor} restored`);
    case 'seat_changed': {
      const member = memberName(param(entry, 'member_id'), ctx);
      const userId = param(entry, 'user_id');
      // A retainer or a companion who became a player character: nobody gave the seat by hand.
      if (entry.user_id === null && userId !== null) return `${nameOf(userId)} plays ${member} now.`;
      return userId === null
        ? `${actor} cleared ${member}'s seat. The referee controls ${member} now.`
        : `${actor} gave ${member}'s seat to ${nameOf(userId)}.`;
    }
    case 'character_offered': {
      const name = param(entry, 'name') ?? 'a character';
      const level = entry.params.level;
      const classId = param(entry, 'class_id');
      const kind =
        typeof level === 'number' && classId !== null
          ? `, a level ${level} ${classInSentence(classLabel(classId))},`
          : '';
      return `${actor} offers ${name}${kind} to join the party.`;
    }
    case 'character_withdrawn':
      return `${actor} withdraws ${param(entry, 'name') ?? 'a character'}.`;
    case 'character_declined':
      return `${actor} declines ${param(entry, 'name') ?? 'a character'}.`;
    case 'member_away': {
      const characters = param(entry, 'characters');
      return characters === null
        ? `${subject} is away.`
        : `${subject} is away. Anyone here can give orders for ${characters}.`;
    }
    case 'place_taken_back':
      return `${subject} took the place back from the other browser.`;
    case 'member_back':
      return `${subject} is back.`;
    case 'action_refused':
      return `${actor} tried to ${commandInfo(param(entry, 'command_type') ?? '').phrase}. ${describeRecordedRejections(
        entry.rejections ?? [],
        extendContextWithEntryNames(ctx, entry.names),
      )}`.trim();
    case 'caller_changed':
      return param(entry, 'user_id') === null
        ? 'The party no longer has a caller.'
        : `${subject} is now the caller.`;
    case 'adventure_uploaded': {
      const name = param(entry, 'name');
      if (param(entry, 'source') === 'rolled')
        return name ? `${actor} rolls a dungeon, ${name}.` : `${actor} rolls a dungeon.`;
      return name ? `${actor} uploaded the adventure ${name}.` : `${actor} uploaded an adventure.`;
    }
    case 'stocking_read':
      return `${actor} reads the stocking of ${nameInSentence(param(entry, 'name') ?? 'the dungeon')}.`;
  }
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fullFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' });

/** The time of an entry, such as "9:41 PM". */
export function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : timeFormat.format(date);
}

/** The date and time of an entry, for a tooltip. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : fullFormat.format(date);
}
