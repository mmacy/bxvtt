import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import type { TextContext } from '@bxvtt/shared/text';
import { markupText, parseMarkup } from './model/markup';
import { narrateEntry } from './model/narrate';
import { commandLabel } from './model/rows';
import { arrivalSheetText, startDescription, type RoomTextOf } from './model/arrival';
import { startedAdventureName, systemSentence } from './model/text';

/** The author's line about the creatures of a meeting, for the entry that tells it, or `null`. */
type MeetingWords = (entry: GameEntry) => string | null;

const cache = new WeakMap<
  FeedEntry,
  {
    ctx: TextContext;
    lens: boolean;
    roomText: RoomTextOf | undefined;
    meetingWords: MeetingWords | undefined;
    text: string;
  }
>();

/**
 * The text an entry matches a search on: the message, the roll, or the narrated game lines, with the author's
 * name, and the texts the players read that the row shows: the arrival sheet, the room's text in a room line's
 * detail, the author's line about creatures, and the adventure's description on the start divider. It caches game entries, because describing every
 * event of a long game on each keystroke is slow.
 */
export function searchText(
  entry: FeedEntry,
  options: {
    ctx: TextContext;
    lens: boolean;
    nameOf: (userId: string | null | undefined) => string;
    /** Whether the reader plays a game with no referee alone. */
    alone?: boolean;
    /** The room texts for room lines' details. Without it, the search leaves them out. */
    roomText?: RoomTextOf;
    meetingWords?: MeetingWords;
  },
): string {
  // A search finds only what the entry shows, and an entry without a name shows none.
  const author = options.alone === true ? '' : options.nameOf(entry.user_id);
  switch (entry.kind) {
    case 'chat':
      return `${author} ${markupText(parseMarkup(entry.text))}`;
    case 'roll':
      return `${author} ${entry.expression} ${entry.comment} ${entry.total}`;
    case 'system': {
      // The start divider shows the adventure's name as its title, so the find matches it too.
      const title = startedAdventureName(entry);
      const sentence = systemSentence(entry, options.nameOf, options.ctx, options.alone);
      return [title, sentence, startDescription(entry)].filter((part) => part !== null).join(' ');
    }
    case 'game': {
      const { ctx, lens, roomText, meetingWords } = options;
      const cached = cache.get(entry);
      if (
        cached &&
        cached.ctx === ctx &&
        cached.lens === lens &&
        cached.roomText === roomText &&
        cached.meetingWords === meetingWords
      ) {
        return cached.text;
      }
      const narration = narrateEntry(entry, ctx, { lens });
      const rooms = narration.items.flatMap((item) => {
        const room = item.kind === 'line' ? item.line.place?.room : undefined;
        const text = room ? roomText?.(room, entry.seq) : null;
        return text ? [text] : [];
      });
      const text = [
        author,
        commandLabel(entry, ctx, lens) ?? '',
        narration.text,
        arrivalSheetText(entry),
        meetingWords?.(entry) ?? '',
        ...rooms,
      ].join(' ');
      cache.set(entry, { ctx, lens, roomText, meetingWords, text });
      return text;
    }
  }
}
