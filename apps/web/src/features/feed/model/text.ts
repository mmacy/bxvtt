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

/** The sentence for a restored save. A game's own save loses the word that marks it. */
function restoredSentence(entry: SystemEntry, lead: string): string {
  const label = param(entry, 'label');
  return label === null ? `${lead} a save.` : `${lead} “${label.replace(AUTOSAVE_PREFIX, '')}”.`;
}

/** What a notice says in a game with no referee, or `null` where it says what it says at a table. */
function gameSentence(entry: SystemEntry, nameOf: NameOf, ctx: TextContext, alone: boolean): string | null {
  const actor = nameOf(entry.user_id);
  const subject = nameOf(param(entry, 'user_id'));
  // The name after a verb. Someone who left has none.
  const inside = subject === 'A former member' ? 'a former member' : subject;
  switch (entry.code) {
    case 'member_joined':
      return `${subject} joined the game.`;
    case 'member_left':
      return `${subject} left the game.`;
    case 'member_rejoined':
      return `${actor} let ${inside} back in.`;
    case 'member_removed':
      return `${actor} removed ${inside} from the game.`;
    case 'game_started':
      return alone ? '' : `${actor} began the adventure.`;
    case 'save_restored':
      return restoredSentence(entry, alone ? 'Play continues from' : `${actor} restored`);
    case 'seat_changed': {
      const userId = param(entry, 'user_id');
      if (userId === null) return null;
      // The line that a retainer became a player character is enough when the person has no name.
      if (subject === '') return '';
      const member = memberName(param(entry, 'member_id'), ctx);
      // Nobody gives a character to someone who takes one with no player, or whose retainer became a player character.
      return entry.user_id === null || entry.user_id === userId
        ? `${subject} plays ${member}.`
        : `${actor} gave ${member} to ${inside}.`;
    }
    default:
      return null;
  }
}

/**
 * The sentence for a system notice, such as "Ruth restored “Before the crypt”."
 *
 * @param entry - The notice.
 * @param nameOf - Names a user by ID.
 * @param ctx - The text context, to name a party member. It also says whether the game has a referee, and one with none
 *   has its own words.
 * @param alone - Whether the reader plays a game with no referee alone, where no line names the person.
 * @returns The sentence, or an empty string for a notice that has nothing to add in that game.
 */
export function systemSentence(entry: SystemEntry, nameOf: NameOf, ctx: TextContext, alone = false): string {
  if (entry.code === 'game_ended' && entry.params.visit_undone) {
    const title = param(entry, 'adventure_name');
    return title ? `The party undoes its visit to ${title}.` : '';
  }
  if (entry.params.visit) {
    if (entry.code === 'game_started') {
      if (alone) return '';
      return entry.user_id
        ? `${nameOf(entry.user_id)} begins the adventure.`
        : 'The party begins the adventure.';
    }
    if (entry.code === 'save_restored') return restoredSentence(entry, 'Play continues from');
    if (entry.code === 'game_ended')
      return `${nameOf(entry.user_id)} ends the game and returns to the lobby.`;
    if (entry.code === 'seat_changed') {
      const name = param(entry, 'name') ?? memberName(param(entry, 'member_id'), ctx);
      const player = param(entry, 'user_id');
      return player ? `${nameOf(player)} plays ${name}.` : `The referee gives ${name}'s orders.`;
    }
  }
  if (ctx.noReferee === true) {
    const sentence = gameSentence(entry, nameOf, ctx, alone);
    if (sentence !== null) return sentence;
  }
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
      if (entry.user_id === null && userId !== null) return `${nameOf(userId)} plays ${member}.`;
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
        : `${subject} is away. Anyone can give orders for ${characters}.`;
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
