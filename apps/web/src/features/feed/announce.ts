import type { FeedEntry, GameEntry, SystemEntry } from '@bxvtt/shared/protocol';
import { describeGameEntry, hasAuthorsWords, type TextContext } from '@bxvtt/shared/text';
import { isRunningOn } from '@/app';
import { rollSentence } from './model/dice';
import { markupText, parseMarkup } from './model/markup';
import { narrateEntry } from './model/narrate';
import { isEntryVisible } from './model/rows';
import { startedAdventureName, systemSentence, type NameOf } from './model/text';
import { changedPerson } from './partyChange';

const MAX_LENGTH = 280;

/**
 * The lines the stage reads instead of the feed: whom the party meets, the level card or the fight's summary, the journal
 * note or the summary, a confused member's turn, which the battle's board reads as the turn plays, and how an encounter
 * ended.
 */
const READ_ON_STAGE: ReadonlySet<string> = new Set([
  'leveled_up',
  'journal_entry_added',
  'tactical_turn',
  'encounter_started',
  'encounter_ended',
]);

/**
 * What the stage reads out on every screen: the hex that the party comes to, and a corrected map. A drawer over the stage
 * leaves its live regions to a screen reader, so the feed in the drawer has nothing to add.
 */
const READ_ON_THE_MAP: ReadonlySet<string> = new Set(['hex_entered', 'bearings_found']);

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
 * change in the party outside a fight, by the party card.
 */
export function announcementFor(
  entry: FeedEntry,
  options: {
    ctx: TextContext;
    lens: boolean;
    selfId: string | null;
    nameOf: (userId: string | null | undefined) => string;
    /** Whether the reader plays a game with no referee alone. */
    alone?: boolean;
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
      // A notice on every screen says it.
      if (entry.code === 'member_away') return null;
      // The start divider reads its title, the adventure's name, above the line.
      const title = startedAdventureName(entry);
      const sentence = systemSentence(entry, options.nameOf, options.ctx, options.alone);
      if (title === null) return sentence === '' ? null : sentence;
      if (sentence === '') return title;
      return /[.!?]$/.test(title) ? `${title} ${sentence}` : `${title}. ${sentence}`;
    }
    case 'game': {
      const onCard = new Set(
        entry.events.flatMap((event) => {
          const person = event.visibility === 'referee' ? null : changedPerson(event);
          return person === null ? [] : [`${event.event_type} ${person}`];
        }),
      );
      const narration = narrateEntry(entry, options.ctx, { lens: options.lens });
      const lines = narration.items
        // The shares under a sum, and a run of movement, stay folded.
        .flatMap((item) => (item.kind === 'trap' ? item.lines : item.kind === 'cluster' ? [] : [item.line]))
        .filter((line) => line.weight !== 'minor' && !READ_ON_STAGE.has(line.eventType))
        .filter((line) => options.inFight || !onCard.has(`${line.eventType} ${line.actorIds[0] ?? ''}`))
        .filter((line) => !READ_ON_THE_MAP.has(line.eventType))
        .filter((line) => !(options.mapShown && line.place !== undefined && line.place.kind !== 'town'));
      if (lines.length === 0) return null;
      // The rounds of a chase say the same thing until something changes, and once is enough to hear.
      const text = lines
        .map((line) => line.text)
        .filter((each, index, all) => each !== all[index - 1])
        .join(' ');
      // An author's words can be long, and they are read to the end.
      return hasAuthorsWords(entry.events) ? text : clip(text);
    }
  }
}

/**
 * The story's first line that matters for what a friend did, for the line beside the actions, or `null` when the reader
 * sees none.
 *
 * @param entry - The friend's entry.
 * @param ctx - The text context.
 * @param whole - Whether to give every line that matters and not only the first, for a line with room for them.
 */
export function storyLine(entry: GameEntry, ctx: TextContext, whole = false): string | null {
  const lines = narrateEntry(entry, ctx, { lens: false }).items.flatMap((item) =>
    item.kind === 'line' ? [item.line] : whole && item.kind === 'trap' ? item.lines : [],
  );
  // Running on in a chase tells how far it came, not how its first round went.
  if (isRunningOn(entry)) return lines.findLast((line) => line.eventType === 'pursuit')?.text ?? null;
  // What a use cost comes before what it did, and the friends read what it did.
  const told =
    entry.command_type === 'use_feature' ? lines.filter((line) => line.eventType !== 'items_removed') : lines;
  const weighty = told.filter((line) => line.weight !== 'minor');
  if (whole && weighty.length > 0) return weighty.map((line) => line.text).join(' ');
  return (weighty[0] ?? told[0] ?? lines[0])?.text ?? null;
}

/** What a sentence of its own already says of an act, such as "Cy moved the party." */
const OF_THE_ACT: ReadonlySet<string> = new Set([
  'party_moved',
  'location_entered',
  'door',
  'march_ended',
  'hex_entered',
]);

/** What an act can set off that matters more than the act. */
const SET_OFF: ReadonlySet<string> = new Set(['encounter_started', 'battle_started', 'trap', 'death']);

/** The acts whose own sentence says how they came out, such as "Cy opened the north door." */
const SAY_ENOUGH: ReadonlySet<string | null> = new Set([
  'open_door',
  'close_door',
  'enter_dungeon',
  'travel_to_town',
  'set_out',
  'enter_town',
  'leave_dungeon',
  'reorder_party',
  'declare_tactical_round',
  'end_tactical_turn',
]);

/**
 * What a friend's act caused, in the story's words, or `null` when it caused nothing that the story tells, such as a step
 * down a corridor.
 *
 * @param entry - The friend's entry.
 * @param ctx - The text context.
 * @param options.whole - Whether to give every line that matters and not only one.
 * @param options.mine - The IDs of the members the reader gives orders to. When one of them paid, the line says so.
 */
export function causedLine(
  entry: GameEntry,
  ctx: TextContext,
  { whole = false, mine = new Set<string>() }: { whole?: boolean; mine?: ReadonlySet<string> } = {},
): string | null {
  const paid = paidLine(entry, ctx, mine);
  if (paid !== null && entry.command_type !== 'use_feature') return paid;
  const caused = resultLine(entry, ctx, whole);
  return paid === null ? caused : [paid, caused].filter((text) => text !== null).join(' ');
}

/** The lines of a friend's purchase or use that say what the reader's members paid, or `null` when they paid nothing. */
function paidLine(entry: GameEntry, ctx: TextContext, mine: ReadonlySet<string>): string | null {
  const lines = entry.events.flatMap((event, index) => {
    switch (event.event_type) {
      case 'item_acquired':
      case 'healing_purchased': {
        const others = (event.payers ?? []).some((payer) => payer !== event.character_id && mine.has(payer));
        // Its message goes along, so the line stays the story's.
        return others ? describeGameEntry({ ...entry, events: [event] }, ctx).slice(0, 1) : [];
      }
      case 'items_removed': {
        const used = entry.events.slice(index + 1).find((later) => later.event_type === 'feature_used');
        return used !== undefined && mine.has(event.character_id)
          ? describeGameEntry({ ...entry, events: [event, used] }, ctx).slice(0, 1)
          : [];
      }
      default:
        return [];
    }
  });
  return lines.length === 0 ? null : lines.map((line) => line.text).join(' ');
}

function resultLine(entry: GameEntry, ctx: TextContext, whole: boolean): string | null {
  if (whole || entry.command_type === 'use_feature' || isRunningOn(entry))
    return storyLine(entry, ctx, whole);
  const lines = narrateEntry(entry, ctx, { lens: false })
    .items.flatMap((item) =>
      item.kind === 'cluster' ? [] : item.kind === 'trap' ? item.lines.slice(0, 1) : [item.line],
    )
    .filter((line) => line.weight !== 'minor' && !OF_THE_ACT.has(line.eventType));
  const setOff = lines.find((line) => SET_OFF.has(line.eventType));
  if (SAY_ENOUGH.has(entry.command_type)) return setOff?.text ?? null;
  // A torch can burn out on the step that begins a meeting, and the meeting matters more.
  if (entry.command_type === 'move_party' || entry.command_type === 'travel')
    return (setOff ?? lines[0])?.text ?? null;
  // A rest reads by when it ended, after the lines for food and wounds, unless something came during it.
  const rested =
    entry.command_type === 'rest'
      ? (setOff ?? lines.findLast((line) => line.eventType === 'rested' || line.eventType === 'rest_ended'))
      : undefined;
  return (rested ?? lines[0])?.text ?? null;
}

/**
 * The story's line for a party's decision that the game refused, or for a character that changed players, for the line
 * beside the actions. `null` for any other notice.
 *
 * @param entry - The notice.
 * @param nameOf - Names a person by ID.
 * @param ctx - The text context.
 */
export function friendNoticeLine(entry: SystemEntry, nameOf: NameOf, ctx: TextContext): string | null {
  if (entry.code !== 'action_refused' && entry.code !== 'seat_changed') return null;
  return systemSentence(entry, nameOf, ctx) || null;
}

/** The text of a message as a sentence with no marks, or `null` for an entry that isn't a message. */
export function messageText(entry: FeedEntry): string | null {
  return entry.kind === 'chat' ? clip(markupText(parseMarkup(entry.text))) : null;
}
