import type { FeedEntry } from '@bxvtt/shared/protocol';
import type { TextContext } from '@bxvtt/shared/text';
import { isMeetingEntry } from '../combat/fight';
import { rollSentence } from './model/dice';
import { markupText, parseMarkup } from './model/markup';
import { narrateEntry } from './model/narrate';
import { isEntryVisible } from './model/rows';
import { startedAdventureName, systemSentence } from './model/text';
import { changedPerson } from './partyChange';

const MAX_LENGTH = 280;

/**
 * The lines the stage reads instead of the feed: the level card or the fight's summary, the journal note or the summary,
 * and a confused member's turn, which the battle's board reads as the turn plays.
 */
const READ_ON_STAGE: ReadonlySet<string> = new Set(['leveled_up', 'journal_entry_added', 'tactical_turn']);

function clip(text: string): string {
  return text.length <= MAX_LENGTH ? text : `${text.slice(0, MAX_LENGTH - 1).trimEnd()}…`;
}

/**
 * What a screen reader hears when an entry arrives from someone else, or `null` for an entry the reader doesn't
 * see. A game entry reads its important lines, so a run of steps stays quiet.
 *
 * While the map is on screen, the scene panel announces each arrival in a dungeon, a level, or a room, with the
 * text the players read there, so the feed leaves those lines to it. A reader whose map isn't showing hears them
 * from the feed. The town has no scene panel, so the feed always reads the party's arrival in town. A level gained
 * and a journal entry are read on the stage, by the level card, the journal note, or the fight's summary. So is a
 * change in the party outside a fight, by the party card. A journal entry written as the party meets creatures reads
 * here, because the fight's summary leaves it out.
 */
export function announcementFor(
  entry: FeedEntry,
  options: {
    ctx: TextContext;
    lens: boolean;
    selfId: string | null;
    nameOf: (userId: string | null | undefined) => string;
    /** Whether the reader's map is on screen beside the feed. */
    mapShown: boolean;
    /** Whether the entry belongs to a fight, whose changes in the party the stage's card may never show. */
    inFight: boolean;
  },
): string | null {
  if (!isEntryVisible(entry, options.selfId, options.lens)) return null;
  const name = options.nameOf(entry.user_id);
  switch (entry.kind) {
    case 'chat': {
      const text = markupText(parseMarkup(entry.text));
      return clip(entry.visibility === 'users' ? `Whisper from ${name}: ${text}` : `${name}: ${text}`);
    }
    case 'roll':
      return clip(`${entry.secret ? 'Secret roll. ' : ''}${rollSentence(name, entry)}`);
    case 'system': {
      // The start divider reads its title, the adventure's name, above the line.
      const title = startedAdventureName(entry);
      const sentence = systemSentence(entry, options.nameOf, options.ctx);
      if (title === null) return sentence;
      return /[.!?]$/.test(title) ? `${title} ${sentence}` : `${title}. ${sentence}`;
    }
    case 'game': {
      const onCard = new Set(
        entry.events.flatMap((event) => {
          const person = event.visibility === 'referee' ? null : changedPerson(event);
          return person === null ? [] : [`${event.event_type} ${person}`];
        }),
      );
      const meeting = isMeetingEntry(entry);
      const narration = narrateEntry(entry, options.ctx, { lens: options.lens });
      const lines = narration.items
        .flatMap((item) => (item.kind === 'line' ? [item.line] : []))
        .filter((line) => line.weight !== 'minor')
        .filter(
          (line) =>
            !READ_ON_STAGE.has(line.eventType) || (meeting && line.eventType === 'journal_entry_added'),
        )
        .filter((line) => options.inFight || !onCard.has(`${line.eventType} ${line.actorIds[0] ?? ''}`))
        .filter((line) => !(options.mapShown && line.place !== undefined && line.place.kind !== 'town'));
      if (lines.length === 0) return null;
      return clip(lines.map((line) => line.text).join(' '));
    }
  }
}
