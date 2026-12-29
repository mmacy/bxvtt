import type { ChatEntry, GameEntry, SystemEntry } from '@bxvtt/shared/protocol';
import {
  extendContextWithEntryNames,
  formatClockReading,
  formatElapsedIn,
  formatGameClock,
  joinList,
  memberName,
  type TextContext,
} from '@bxvtt/shared/text';
import { memo, useId, useMemo, useState } from 'react';
import { Avatar, Button, Icon, Parchment, Prose, cx } from '@/ui';
import { JournalHandout } from '@/features/journal';
import { arrivalPlaces, isFirstEntry, roomKey, startDescription, type SheetPlace } from './model/arrival';
import { parseMarkup } from './model/markup';
import { movementRunText, narrateEntry, type NarratedLine, type NarrationItem } from './model/narrate';
import {
  commandLabel,
  isRefereeCommand,
  foldText,
  matchingRolls,
  standsInFor,
  type CommandPart,
  type FeedRow,
  type MessageEntry,
} from './model/rows';
import { formatDateTime, formatTime, systemSentence } from './model/text';
import { directionArrow, eventIcon, systemIcon } from './icons';
import { Highlight, Markup, useFeedView } from './FeedView';
import { EngineRollRow } from './EngineRollRow';
import { RollCard } from './RollCard';
import styles from './feed.module.css';

/** The time of an entry, with the full date in a tooltip. */
function Time({ iso }: { iso: string }) {
  return (
    <time className={styles.time} dateTime={iso} title={formatDateTime(iso)}>
      {formatTime(iso)}
    </time>
  );
}

/** The game time after an entry's command, such as "Day 1, 08:30", or `undefined` for an entry that has none. */
function clockReading(entry: GameEntry): string | undefined {
  const rounds = entry.clock_rounds;
  if (rounds === null || rounds === undefined) return undefined;
  return formatClockReading(rounds, { startHour: entry.start_hour ?? null });
}

/** The game time after a game entry's command. Entries stored before the server recorded it have none. */
function GameClock({ entry }: { entry: GameEntry }) {
  const text = clockReading(entry);
  const rounds = entry.clock_rounds;
  if (text === undefined || rounds === null || rounds === undefined) return null;
  const startHour = entry.start_hour ?? null;
  const tooltip = startHour === null ? formatElapsedIn(rounds) : formatGameClock(rounds, { startHour });
  return (
    <span className={styles.clock} title={`Game time: ${tooltip}`}>
      <Icon name="hourglass" size={12} />
      <span className="visually-hidden">Game time </span>
      {text}
    </span>
  );
}

/**
 * The adventure's own words in the story: the text in the display face, under the place's name. It has no paper,
 * because it is what the referee would read aloud, and a journal line keeps its paper.
 */
function AdventureWords({ name, text }: SheetPlace) {
  const view = useFeedView();
  return (
    <section className={styles.words} data-adventure-words="">
      {name !== '' && (
        <h3 className={styles.wordsName}>
          <Highlight text={name} query={view.query} />
        </h3>
      )}
      <Prose text={text} variant="feed" highlight={view.query} />
    </section>
  );
}

/** The class of what arrived since the reader's last input, which wears one brass rule at its left edge. */
function useFresh(seq: number | undefined): string | undefined {
  const { readSeq } = useFeedView();
  return seq !== undefined && seq > readSeq ? styles.fresh : undefined;
}

// Dividers -------------------------------------------------------------------------------------------------------

function DayDivider({ label }: { label: string }) {
  return (
    <div className={styles.day} role="separator" aria-label={label}>
      <span aria-hidden="true">{label}</span>
    </div>
  );
}

function UnreadDivider() {
  return (
    <div className={styles.unread} role="separator" aria-label="New entries">
      <span aria-hidden="true">New entries</span>
    </div>
  );
}

function SessionDivider({ entry, adventure }: { entry: SystemEntry | null; adventure?: string }) {
  const view = useFeedView();
  const fresh = useFresh(entry?.seq);
  const noReferee = view.ctx.noReferee === true;
  let title = adventure || 'Play continues';
  let icon: 'play' | 'undo' | 'flag' = 'play';
  if (entry?.code === 'game_started') {
    const name = entry.params.adventure_name;
    title =
      typeof name === 'string' && name !== '' ? name : noReferee ? 'The adventure begins' : 'Game started';
  } else if (entry?.code === 'save_restored') {
    title = view.alone ? systemSentence(entry, view.nameOf, view.ctx, true) : 'Save restored';
    icon = 'undo';
  } else if (entry?.code === 'game_ended') {
    title = 'Game ended';
    icon = 'flag';
  }
  // The adventure's description shows once, under the line for the start of the game (F-03).
  const description = entry === null ? null : startDescription(entry);
  const sentence = entry === null ? '' : systemSentence(entry, view.nameOf, view.ctx, view.alone);
  return (
    <div className={cx(styles.session, fresh)}>
      <div className={styles.sessionRule} aria-hidden="true">
        <Icon name={icon} size={14} />
      </div>
      <p className={styles.sessionTitle}>
        <Highlight text={title} query={view.query} />
      </p>
      {entry !== null && sentence !== '' && sentence !== title && (
        <p className={styles.sessionMeta}>
          <Highlight text={sentence} query={view.query} /> <Time iso={entry.created_at} />
        </p>
      )}
      {description !== null && (
        <div className={styles.sessionWords}>
          <AdventureWords name="" text={description} />
        </div>
      )}
    </div>
  );
}

function SystemRow({ entry }: { entry: SystemEntry }) {
  const view = useFeedView();
  const fresh = useFresh(entry.seq);
  return (
    <div className={cx(styles.system, fresh)}>
      <Icon name={systemIcon(entry.code)} size={14} className={styles.systemIcon} />
      <span className={styles.systemText}>
        <Highlight text={systemSentence(entry, view.nameOf, view.ctx, view.alone)} query={view.query} />
      </span>
      <Time iso={entry.created_at} />
    </div>
  );
}

// Messages -------------------------------------------------------------------------------------------------------

function audience(entry: MessageEntry, selfId: string | null, nameOf: (id: string) => string): string | null {
  if (entry.visibility === 'users') {
    const others = [...entry.to, entry.user_id ?? ''].filter((id) => id !== '' && id !== selfId);
    const names = others.map((id) => nameOf(id));
    return names.length === 0 ? 'Only you can see this.' : `Only you and ${joinList(names)} can see this.`;
  }
  if (entry.visibility === 'referees') return 'Only referees can see this.';
  return null;
}

function whisperTitle(entry: MessageEntry, selfId: string | null, nameOf: (id: string) => string): string {
  if (entry.user_id === selfId) return `Whisper to ${joinList(entry.to.map((id) => nameOf(id)))}`;
  const others = entry.to.filter((id) => id !== selfId);
  return others.length === 0
    ? 'Whisper to you'
    : `Whisper to you and ${joinList(others.map((id) => nameOf(id)))}`;
}

function ChatText({ entry }: { entry: ChatEntry }) {
  const view = useFeedView();
  const nodes = useMemo(() => parseMarkup(entry.text), [entry.text]);
  return (
    <p className={styles.chatText}>
      <Markup nodes={nodes} query={view.query} />
    </p>
  );
}

const MessageGroup = memo(function MessageGroup({ entries }: { entries: MessageEntry[] }) {
  const view = useFeedView();
  const first = entries[0];
  const member = view.memberOf(first?.user_id);
  // The reader's own message is no news to the reader.
  const newest = entries.at(-1);
  const fresh = useFresh(newest?.user_id === view.selfId ? undefined : newest?.seq);
  if (first === undefined) return null;
  const named = !view.alone;
  const name = view.nameOf(first.user_id);
  const color = member?.color;
  const whisper = first.visibility === 'users';
  const secret = first.kind === 'roll' && (first.secret || first.visibility === 'referees');
  const note = audience(first, view.selfId, view.nameOf);
  const headingId = `feed-${first.seq}`;
  return (
    <article
      className={cx(styles.group, whisper && styles.whisper, secret && styles.secret, fresh)}
      aria-labelledby={named ? headingId : undefined}
    >
      {(whisper || secret) && (
        <p className={styles.privacy}>
          <Icon name={whisper ? 'whisper' : 'eye-off'} size={13} />
          <span>{whisper ? whisperTitle(first, view.selfId, view.nameOf) : 'Secret roll'}</span>
          {note !== null && <span className={styles.privacyNote}>{note}</span>}
        </p>
      )}
      <div className={styles.groupBody}>
        {named && (
          <Avatar
            name={name}
            color={color}
            size="sm"
            referee={member?.role === 'referee'}
            decorative
            className={styles.avatar}
          />
        )}
        <div className={styles.groupMain}>
          {named && (
            <header className={styles.groupHeader}>
              <span id={headingId} className={styles.author}>
                {name}
              </span>
              {member?.role === 'referee' && <span className={styles.roleTag}>Referee</span>}
              <Time iso={first.created_at} />
            </header>
          )}
          {entries.map((entry) =>
            entry.kind === 'chat' ? (
              <ChatText key={entry.seq} entry={entry} />
            ) : (
              <RollCard key={entry.seq} entry={entry} color={color} />
            ),
          )}
        </div>
      </div>
    </article>
  );
});

// Game entries -------------------------------------------------------------------------------------------------

/**
 * One line of a game entry. An arrival line carries the sheet of the places its entry reached for the first time
 * (F-04), a room's line opens to show the room's level and the room's text (F-06, F-07), and the line for a first meeting
 * carries the author's line about the creatures.
 */
function LineView({
  line,
  entry,
  sheet = [],
  times = 1,
}: {
  line: NarratedLine;
  /** The line's entry. A line without it shows no room text. */
  entry?: GameEntry;
  sheet?: readonly SheetPlace[];
  /** How many entries in a row said the same, for a line that stands for them all. */
  times?: number;
}) {
  const view = useFeedView();
  const seq = entry?.seq;
  const fresh = useFresh(seq);
  const [open, setOpen] = useState(false);
  // While a search matches a room's text, the detail shows open so the match is in view. Closing it then lasts
  // until the search changes, and clearing the search brings back the reader's own choice.
  const [searchChoice, setSearchChoice] = useState<{ query: string; open: boolean } | null>(null);
  const detailId = useId();
  const hidden = line.visibility === 'referee';
  const journal = line.journal;
  const className = cx(
    styles.line,
    styles[`weight-${line.weight}`],
    styles[`cat-${line.category}`],
    styles[`tone-${line.tone}`],
    hidden && styles.hiddenLine,
    fresh,
  );
  if (journal !== undefined) {
    // A journal entry is a handout the party reads, so it sits on a scrap of paper.
    return (
      <li className={cx(styles.line, fresh)}>
        <JournalHandout
          text={journal.text}
          speaker={journal.speaker}
          detail={entry && clockReading(entry)}
          highlight={view.query}
          className={styles.handout}
        />
      </li>
    );
  }
  const room = line.place?.room;
  const known = room && seq !== undefined ? view.roomText(room, seq) : null;
  // The party's first time in a room sets the room's text out in full, once the page above no longer shows it.
  const setOut =
    room && entry && known !== null && isFirstEntry(entry, room) && roomKey(room) !== view.roomAbove
      ? { name: view.roomNames(room) ?? '', text: known }
      : null;
  const roomText = setOut === null ? known : null;
  const meeting = line.eventType === 'encounter_started' && entry ? view.meetingText(entry) : null;
  // The line above the author's words names the creatures.
  const words = [
    ...sheet,
    ...(setOut === null ? [] : [setOut]),
    ...(meeting === null ? [] : [{ name: '', text: meeting }]),
  ];
  const needle = foldText(view.query.trim());
  const searchOpen = roomText !== null && needle !== '' && foldText(roomText).includes(needle);
  const shownOpen = searchOpen ? (searchChoice?.query === needle ? searchChoice.open : true) : open;
  const toggle = () => {
    if (searchOpen) setSearchChoice({ query: needle, open: !shownOpen });
    else setOpen((value) => !value);
  };
  const hasDetail = line.detail !== undefined || line.refereeDetail !== undefined || roomText !== null;
  // A room's text is the one way to read it again, so its cue always shows. A room's line holds no dice, so a room
  // with no text opens with the chevron that the feed's other details without dice use.
  const cue = shownOpen
    ? 'chevron-up'
    : roomText !== null
      ? 'scroll'
      : line.place?.kind === 'area'
        ? 'chevron-down'
        : 'dice';
  const sheetView =
    words.length === 0 ? null : (
      <>
        {words.map((place, index) => (
          <AdventureWords key={index} {...place} />
        ))}
      </>
    );
  const body = (
    <>
      <span className={styles.lineIcon} aria-hidden="true">
        <Icon
          name={eventIcon(line.icon)}
          size={line.weight === 'critical' || line.weight === 'milestone' ? 16 : 14}
        />
      </span>
      <span className={styles.lineText}>
        {hidden && <span className="visually-hidden">Hidden from players. </span>}
        <Highlight text={line.text} query={view.query} />
        {times > 1 && (
          <span className={styles.lineTimes}>
            <span aria-hidden="true"> ×{times}</span>
            <span className="visually-hidden"> {times} times</span>
          </span>
        )}
      </span>
      {hidden && (
        <span className={styles.hiddenMark} aria-hidden="true">
          <Icon name="eye-off" size={12} />
        </span>
      )}
      {hasDetail && (
        <span className={cx(styles.detailCue, roomText !== null && styles.textCue)} aria-hidden="true">
          <Icon name={cue} size={12} />
        </span>
      )}
    </>
  );
  if (!hasDetail) {
    return (
      <li className={className}>
        <div className={styles.lineRow}>{body}</div>
        {sheetView}
      </li>
    );
  }
  const refereeDetail = line.refereeDetail !== undefined && (
    <p className={styles.refereeDetail}>
      <Icon name="eye-off" size={12} />
      <span className="visually-hidden">Hidden from players. </span>
      {line.refereeDetail}
    </p>
  );
  return (
    <li className={className}>
      <button
        type="button"
        className={cx(styles.lineRow, styles.lineButton)}
        aria-expanded={shownOpen}
        aria-controls={detailId}
        onClick={toggle}
      >
        {body}
      </button>
      {roomText !== null ? (
        // The room's text sits on paper of its own, so it isn't boxed twice.
        <div id={detailId} className={styles.detailText} hidden={!shownOpen}>
          {line.detail !== undefined && <p className={styles.detailPlace}>{line.detail}</p>}
          {refereeDetail}
          <Parchment variant="plain" className={styles.detailPaper}>
            <Prose text={roomText} variant="feed" highlight={view.query} />
          </Parchment>
        </div>
      ) : (
        <div id={detailId} className={styles.detail} hidden={!shownOpen}>
          {line.detailLines !== undefined ? (
            <ol className={styles.combatantRolls}>
              {line.detailLines.map(({ id, text }) => (
                <li key={id}>{text}</li>
              ))}
            </ol>
          ) : (
            line.detail !== undefined && <p>{line.detail}</p>
          )}
          {refereeDetail}
        </div>
      )}
      {sheetView}
    </li>
  );
}

function Cluster({ item, seq }: { item: Extract<NarrationItem, { kind: 'cluster' }>; seq: number }) {
  const fresh = useFresh(seq);
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <li className={cx(styles.line, styles['weight-minor'], fresh)}>
      <button
        type="button"
        className={cx(styles.lineRow, styles.lineButton)}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.lineIcon} aria-hidden="true">
          <Icon name="arrow-right" size={14} />
        </span>
        <span className={styles.lineText}>{item.summary}</span>
        <span className={styles.detailCue} aria-hidden="true">
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} />
        </span>
      </button>
      <ul id={listId} className={styles.clusterList} hidden={!open}>
        {item.lines.map((line) => (
          <LineView key={line.key} line={line} />
        ))}
      </ul>
    </li>
  );
}

/** Who gave an order in place of a member's player: "Ana, for Garrick". */
function creditText(name: string, memberId: string, entry: GameEntry, ctx: TextContext): string {
  return `${name}, for ${memberName(memberId, extendContextWithEntryNames(ctx, entry.names))}`;
}

/** What the whole party got, with each member's share folded under it. */
function Shares({ item, entry }: { item: Extract<NarrationItem, { kind: 'shares' }>; entry: GameEntry }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <li>
      <ul className={styles.blockLines}>
        <LineView line={item.line} entry={entry} />
      </ul>
      <Button
        size="sm"
        variant="ghost"
        iconEnd={open ? 'chevron-up' : 'chevron-down'}
        aria-label={open ? 'Collapse shares' : 'Expand shares'}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        Shares
      </Button>
      <ul id={listId} className={styles.clusterList} hidden={!open}>
        {item.shares.map((line) => (
          <LineView key={line.key} line={line} />
        ))}
      </ul>
    </li>
  );
}

function ActorHeading({
  userId,
  label,
  entry,
  id,
}: {
  userId: string | null;
  label: string | null;
  entry: GameEntry;
  id: string;
}) {
  const view = useFeedView();
  const member = view.memberOf(userId);
  // At a game with no referee, an entry that nobody made has no name. Its label says what happened.
  const name = userId === null ? (view.ctx.noReferee === true ? null : 'The table') : view.nameOf(userId);
  const stoodFor = standsInFor(entry);
  return (
    <header className={styles.gameHeader}>
      {name !== null && (
        <Avatar name={name} color={member?.color} size="xs" referee={member?.role === 'referee'} decorative />
      )}
      <span id={id} className={styles.gameTitle}>
        {name !== null && (
          <span className={styles.actor}>
            {stoodFor === null ? name : creditText(name, stoodFor, entry, view.ctx)}
          </span>
        )}
        {label !== null && <span className={styles.commandLabel}>{label}</span>}
      </span>
      <span className={styles.gameMeta}>
        <GameClock entry={entry} />
        <Time iso={entry.created_at} />
      </span>
    </header>
  );
}

/** A run of plain party movement, as one line that opens to show the path. */
function StepsLine({ part }: { part: Extract<CommandPart, { kind: 'steps' }> }) {
  const view = useFeedView();
  const [open, setOpen] = useState(false);
  const pathId = useId();
  const fresh = useFresh(part.entries.at(-1)?.seq);
  const text = movementRunText(part.steps);
  const path = part.steps.map((step) => (step.turned ? `turn ${step.facing}` : step.facing)).join(', ');
  const body = (
    <>
      <span className={styles.lineIcon} aria-hidden="true">
        <Icon name="footprints" size={14} />
      </span>
      <span className={styles.lineText}>
        <Highlight text={text} query={view.query} />
      </span>
    </>
  );
  if (part.steps.length < 2 && !(view.lens && part.checks > 0)) {
    return (
      <li className={cx(styles.line, styles['weight-minor'], fresh)}>
        <div className={styles.lineRow}>{body}</div>
      </li>
    );
  }
  return (
    <li className={cx(styles.line, styles['weight-minor'], fresh)}>
      <button
        type="button"
        className={cx(styles.lineRow, styles.lineButton)}
        aria-expanded={open}
        aria-controls={pathId}
        onClick={() => setOpen((value) => !value)}
      >
        {body}
        <span className={styles.detailCue} aria-hidden="true">
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} />
        </span>
      </button>
      <div id={pathId} className={styles.path} hidden={!open}>
        <p className="visually-hidden">The party went {path}.</p>
        <ol className={styles.pathSteps} aria-hidden="true">
          {part.steps.map((step, index) => (
            <li
              key={index}
              className={cx(styles.pathStep, step.turned && styles.pathTurn)}
              title={step.turned ? `Turns to face ${step.facing}` : `Moves ${step.facing}`}
            >
              {directionArrow(step.facing)}
            </li>
          ))}
        </ol>
        {view.lens && part.checks > 0 && (
          <p className={cx(styles.refereeDetail, styles.pathNote)}>
            <Icon name="eye-off" size={12} />
            <span className="visually-hidden">Hidden from players. </span>
            {part.checks === 1
              ? 'No wandering monsters come.'
              : `No wandering monsters come in ${part.checks} checks.`}
          </p>
        )}
      </div>
    </li>
  );
}

/** The engine rolls of one entry, in the Rolls filter. */
function EntryRolls({ entry }: { entry: GameEntry }) {
  const { rollsOf, query } = useFeedView();
  const rolls = useMemo(() => matchingRolls(rollsOf?.(entry) ?? [], query), [entry, rollsOf, query]);
  return (
    <>
      {rolls.map((roll) => (
        <EngineRollRow key={roll.key} roll={roll} />
      ))}
    </>
  );
}

/** An item of an entry, with how many of the entry's items in a row it stands for. */
interface FoldedItem {
  item: NarrationItem;
  /** The key of the first of them, which stays the same while the entry grows. */
  key: string;
  times: number;
}

function unfolded(item: NarrationItem): FoldedItem {
  return { item, key: item.kind === 'line' ? item.line.key : item.key, times: 1 };
}

/** Whether two items in a row are rounds of a chase that say the same thing. */
function sameRound(before: NarrationItem, item: NarrationItem): boolean {
  return (
    before.kind === 'line' &&
    item.kind === 'line' &&
    item.line.eventType === 'pursuit' &&
    item.line.text === before.line.text &&
    item.line.visibility === before.line.visibility
  );
}

/**
 * Folds each line of an entry that says what the line before it said into one, such as the rounds of a chase at one
 * speed. The line is the newest of them.
 *
 * @param items - The entry's items, in order.
 */
export function foldLines(items: readonly NarrationItem[]): FoldedItem[] {
  const folded: FoldedItem[] = [];
  for (const item of items) {
    const previous = folded.at(-1);
    if (previous !== undefined && sameRound(previous.item, item))
      folded[folded.length - 1] = { item, key: previous.key, times: previous.times + 1 };
    else folded.push(unfolded(item));
  }
  return folded;
}

/**
 * Joins the rounds of a chase that say the same thing across the entries of a block, such as the flight's own round and the
 * running after it. The joined line is in the later entry.
 *
 * @param blocks - The folded lines of each part of the block, in order, and none for a part that isn't an entry.
 */
export function joinRounds(blocks: ReadonlyArray<readonly FoldedItem[]>): FoldedItem[][] {
  const joined = blocks.map((lines) => [...lines]);
  joined.forEach((lines, index) => {
    const before = joined[index - 1];
    const [last, first] = [before?.at(-1), lines[0]];
    if (before === undefined || last === undefined || first === undefined) return;
    if (!sameRound(last.item, first.item)) return;
    lines[0] = { ...first, times: last.times + first.times };
    before.pop();
  });
  return joined;
}

/** The lines of one entry inside a command group. `lines` has them folded, and without it each one shows. */
function EntryLines({ entry, lines }: { entry: GameEntry; lines?: readonly FoldedItem[] | undefined }) {
  const view = useFeedView();
  const narration = useMemo(
    () => narrateEntry(entry, view.ctx, { lens: view.lens }),
    [entry, view.ctx, view.lens],
  );
  const items = view.hiddenOnly
    ? narration.items.filter((item) => item.kind === 'line' && item.line.visibility === 'referee')
    : narration.items;
  // The arrival sheet sits under the line for entering the dungeon or the level, which names the place.
  const sheet = useMemo(() => arrivalPlaces(entry), [entry]);
  const arrivalKey = items.find(
    (item) =>
      item.kind === 'line' && (item.line.place?.kind === 'dungeon' || item.line.place?.kind === 'level'),
  );
  const sheetLine = arrivalKey?.kind === 'line' ? arrivalKey.line.key : null;
  return (
    <>
      {(lines ?? items.map(unfolded)).map(({ item, key, times }) =>
        item.kind === 'line' ? (
          <LineView
            key={key}
            line={item.line}
            entry={entry}
            times={times}
            {...(item.line.key === sheetLine ? { sheet } : {})}
          />
        ) : item.kind === 'shares' ? (
          <Shares key={item.key} item={item} entry={entry} />
        ) : item.kind === 'trap' ? (
          <li key={item.key} className={styles.trapBlock}>
            <ul className={styles.blockLines}>
              {item.lines.map((line) => (
                <LineView key={line.key} line={line} entry={entry} />
              ))}
            </ul>
          </li>
        ) : (
          <Cluster key={item.key} item={item} seq={entry.seq} />
        ),
      )}
    </>
  );
}

/** What an entry says in its one line, or `''` for an entry that says more or holds a referee's detail. */
function onlyLine(entry: GameEntry, ctx: TextContext, lens: boolean): string {
  const [item, ...more] = narrateEntry(entry, ctx, { lens }).items;
  return item?.kind === 'line' && more.length === 0 && item.line.refereeDetail === undefined
    ? item.line.text
    : '';
}

/** A part of a command block, with how many entries in a row it stands for. */
interface FoldedPart {
  part: CommandPart;
  times: number;
}

/**
 * Folds each round of waiting or running that says what the round before it said into one part, as a run of steps folds.
 * The part is the newest of them.
 *
 * @param parts - The block's parts, oldest first.
 * @param told - What an entry says, as one string.
 */
export function foldWaits(parts: readonly CommandPart[], told: (entry: GameEntry) => string): FoldedPart[] {
  const folded: FoldedPart[] = [];
  let last: string | null = null;
  for (const part of parts) {
    const text = part.kind === 'entry' && part.entry.command_type === 'wait' ? told(part.entry) : null;
    const previous = folded.at(-1);
    if (text !== null && text !== '' && text === last && previous !== undefined)
      folded[folded.length - 1] = { part, times: previous.times + 1 };
    else folded.push({ part, times: 1 });
    last = text;
  }
  return folded;
}

/**
 * One sender's commands of one kind: a heading with who acted and the command, then the lines of each entry,
 * with runs of plain party movement folded into one line. A battle round is headed by its number.
 */
const CommandBlock = memo(function CommandBlock({ row }: { row: Extract<FeedRow, { type: 'command' }> }) {
  const view = useFeedView();
  const first = row.entries[0];
  const last = row.entries.at(-1);
  const round = useMemo(
    () =>
      first !== undefined && row.group === 'round'
        ? narrateEntry(first, view.ctx, { lens: view.lens }).headline
        : null,
    [first, row.group, view.ctx, view.lens],
  );
  const refereeOnly = useMemo(
    () =>
      row.entries.every((entry) => narrateEntry(entry, view.ctx, { lens: view.lens }).refereeOnly) &&
      row.parts.every((part) => part.kind === 'entry'),
    [row, view.ctx, view.lens],
  );
  // A search and the rolls show every entry, so nothing they look for is folded away.
  const folds = view.query.trim() === '' && !view.hiddenOnly && view.rollsOf === null;
  const parts = useMemo(() => {
    const shown = view.hiddenOnly ? row.parts.filter((part) => part.kind === 'entry') : row.parts;
    return folds
      ? foldWaits(shown, (entry) => onlyLine(entry, view.ctx, view.lens))
      : shown.map((part) => ({ part, times: 1 }));
  }, [row, folds, view.hiddenOnly, view.ctx, view.lens]);
  const lines = useMemo(
    () =>
      folds
        ? joinRounds(
            parts.map(({ part, times }) =>
              part.kind === 'entry'
                ? foldLines(narrateEntry(part.entry, view.ctx, { lens: view.lens }).items).map((line) => ({
                    ...line,
                    times: line.times * times,
                  }))
                : [],
            ),
          )
        : null,
    [folds, parts, view.ctx, view.lens],
  );
  if (first === undefined || last === undefined) return null;
  const named = !view.alone;
  const headingId = `feed-${first.seq}`;
  let label = commandLabel(first, view.ctx, view.lens);
  if (label === null && view.ctx.noReferee !== true && isRefereeCommand(first)) label = 'Referee action';
  if (parts.length === 0) return null;
  return (
    <article
      className={cx(styles.game, refereeOnly && styles.gameHidden, !named && styles.unnamed)}
      {...(named || round !== null ? { 'aria-labelledby': headingId } : { 'aria-label': label ?? undefined })}
    >
      {round !== null ? (
        <header className={styles.roundHeader}>
          <span className={styles.roundIcon} aria-hidden="true">
            <Icon name="battle" size={12} />
          </span>
          <span id={headingId} className={styles.roundTitle}>
            {round}
          </span>
          <span className={styles.gameMeta}>
            <GameClock entry={last} />
            {named && <Time iso={last.created_at} />}
          </span>
        </header>
      ) : (
        named && <ActorHeading userId={row.userId} label={label} entry={last} id={headingId} />
      )}
      {round !== null && named && (first.stood_in ?? []).length > 0 && (
        <ul className={styles.credits}>
          {(first.stood_in ?? []).map((stand) => (
            <li key={stand.member_id}>
              {creditText(view.nameOf(stand.user_id), stand.member_id, first, view.ctx)}
            </li>
          ))}
        </ul>
      )}
      <ul className={styles.lines}>
        {parts.map(({ part }, index) =>
          part.kind === 'steps' ? (
            <StepsLine key={part.key} part={part} />
          ) : view.rollsOf !== null ? (
            <EntryRolls key={part.key} entry={part.entry} />
          ) : (
            <EntryLines key={part.key} entry={part.entry} lines={lines?.[index]} />
          ),
        )}
      </ul>
    </article>
  );
});

/** Renders one row of the feed list. A row object that didn't change skips rendering. */
export const FeedRowView = memo(function FeedRowView({ row }: { row: FeedRow }) {
  switch (row.type) {
    case 'day':
      return <DayDivider label={row.label} />;
    case 'unread':
      return <UnreadDivider />;
    case 'session':
      return <SessionDivider entry={row.entry} adventure={row.adventure} />;
    case 'system':
      return <SystemRow entry={row.entry} />;
    case 'messages':
      return <MessageGroup entries={row.entries} />;
    case 'command':
      return <CommandBlock row={row} />;
  }
});
