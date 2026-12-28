import type { SaveEntry } from '@bxvtt/shared/protocol';
import {
  conditionLabel,
  count,
  formatClockReading,
  formatGameClock,
  formatInteger,
  joinList,
  SECONDS_PER_ROUND,
} from '@bxvtt/shared/text';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  PersonToken,
  describeProblem,
  getApi,
  levelClassLine,
  personAt,
  reportError,
  useCanSend,
  useCompany,
  useFeed,
  useGame,
  useGameMode,
  useIsReferee,
  useNoReferee,
  useSendCommand,
  useTableDetail,
  useTableId,
  useTableUi,
  useTableUser,
} from '@/app';
import { Badge, Banner, Button, HpBar, SectionLabel, Skeleton } from '@/ui';
import { CarryOn } from '@/features/campaign/CarryOn';
import { GoingOnQuestion } from '@/features/campaign/Question';
import { adventuresPath, useCampaign, useDeparture } from '@/features/campaign/useCampaign';
import campaignStyles from '@/features/campaign/campaign.module.css';
import { useHostKey } from '@/features/adventures/useHostKey';
import { chooseJournalSection } from '@/features/journal';
import { saveTitle, useRestore, whenText } from '@/features/saves';
import { GoOn, ReturnToLobby } from '@/features/campaign/RefereeChoice';
import styles from './table.module.css';

/** How many recent saves the end screen lists. The saves dialog lists every one. */
const RECENT_SAVES = 3;

/**
 * How long the game ran, as a person would say it: "1 day, 10 hours, and 20 minutes". The engine counts in days,
 * turns, and rounds, but nobody at the table counts hours in turns.
 */
export function gameTimeText(rounds: number): string {
  const seconds = Math.max(0, Math.round(rounds)) * SECONDS_PER_ROUND;
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const parts: string[] = [];
  if (days > 0) parts.push(count(days, 'day'));
  if (hours > 0) parts.push(count(hours, 'hour'));
  if (minutes > 0) parts.push(count(minutes, 'minute'));
  if (parts.length === 0) parts.push(count(seconds % 60, 'second'));
  return joinList(parts);
}

/** When a save was made, in the reader's own short date and time: "Nov 22, 2026, 4:25 AM". */
function savedAtText(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A save's name at a table with a referee: its label as the server wrote it. */
function writtenTitle(save: SaveEntry): string {
  return save.label ?? (save.autosave ? 'Autosave' : 'Saved game');
}

interface GameOutcome {
  /** The quests the party completed. */
  quests: string[];
  failed: string[];
  closing: string | null;
  /** Whether an event says that the party fell. An old log can have an end with no cause. */
  fell: boolean;
}

/** Reads the quests that ended, in order, and the adventure's closing words, from a list of events. */
function outcomeOf(
  events: Iterable<{ event_type?: unknown; name?: unknown; narrative?: unknown; cause?: unknown }>,
): GameOutcome {
  const quests: string[] = [];
  const failed: string[] = [];
  let closing: string | null = null;
  let fell = false;
  for (const event of events) {
    if (event.event_type === 'quest_completed' || event.event_type === 'quest_failed') {
      const names = event.event_type === 'quest_completed' ? quests : failed;
      if (typeof event.name === 'string' && event.name !== '' && !names.includes(event.name)) {
        names.push(event.name);
      }
    } else if (event.event_type === 'adventure_completed') {
      if (typeof event.narrative === 'string' && event.narrative.trim() !== '') closing = event.narrative;
    } else if (event.event_type === 'game_over' && event.cause === 'party_fallen') {
      fell = true;
    }
  }
  return { quests, failed, closing, fell };
}

/** How many pages of the event log the end screen reads at most, 500 events each. */
const MAX_EVENT_PAGES = 40;

/**
 * What the game that ended achieved: the quests the party completed and the ones that failed, in order, and the
 * adventure's closing words.
 *
 * It reads the game's event log, which a restored game inherits from its save, so the quests that ended before the
 * save count too, and the table's earlier adventures don't. Until the log arrives, or if it can't be
 * read, it counts the game's own entries in the feed.
 */
function useGameOutcome(tableId: string, sessionId: string | null, revision: number): GameOutcome {
  const feed = useFeed();
  const fromFeed = useMemo(
    () =>
      outcomeOf(
        feed.flatMap((entry) =>
          entry.kind === 'game' && entry.session_id === sessionId ? entry.events : [],
        ),
      ),
    [feed, sessionId],
  );
  const [fromLog, setFromLog] = useState<{ key: string; outcome: GameOutcome } | null>(null);
  const key = `${sessionId}:${revision}`;
  useEffect(() => {
    if (sessionId === null) return;
    let cancelled = false;
    void (async () => {
      const events: { event_type?: unknown; name?: unknown; narrative?: unknown }[] = [];
      let after = 0;
      for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
        const result = await getApi().listEvents(tableId, { after, limit: 500, visibility: 'player' });
        events.push(...(result.events as typeof events));
        if (result.events.length === 0 || result.next_after >= result.total) break;
        after = result.next_after;
      }
      if (!cancelled) setFromLog({ key, outcome: outcomeOf(events) });
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [tableId, sessionId, key]);
  return fromLog !== null && fromLog.key === key ? fromLog.outcome : fromFeed;
}

/** The table's saves, newest first. It is `null` until they load, and `error` says why they can't. */
function useNewestSaves(): { saves: SaveEntry[] | null; error: string | null } {
  const tableId = useTableId();
  const [saves, setSaves] = useState<SaveEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getApi()
      .listSaves(tableId)
      .then(
        (list) => !cancelled && setSaves(list.items),
        (problem: unknown) => {
          if (cancelled) return;
          const message = describeProblem(problem);
          setError(`${message.title}. ${message.detail}`);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [tableId]);
  return { saves, error };
}

/**
 * The newest saves, each with **Restore**, and a button for the dialog with every one.
 *
 * @param props.title - The heading over them.
 * @param props.children - More buttons beside the one that lists every save.
 */
function EndSaves({ title, children }: { title: string; children?: ReactNode }) {
  const noReferee = useNoReferee();
  const setSavesOpen = useTableUi((s) => s.setSavesOpen);
  const { saves: all, error } = useNewestSaves();
  const lasting = useCampaign()?.lasting;
  const saves = lasting ? (all?.filter((s) => s.current) ?? null) : all;
  const nameOf = noReferee ? saveTitle : writtenTitle;
  const { restore, blocked: pending, sending, dialog } = useRestore({ nameOf });
  return (
    <section className={styles.endChoices} aria-labelledby="end-choices">
      <SectionLabel level={2}>
        <span id="end-choices">{title}</span>
      </SectionLabel>
      {error !== null && (
        <Banner tone="warning" title="Couldn't load saves">
          {error}
        </Banner>
      )}
      {saves === null && error === null && <Skeleton lines={3} />}
      {saves !== null && saves.length === 0 && <p className={styles.endNote}>No saves</p>}
      {saves !== null && saves.length > 0 && (
        <ul className={styles.saveList}>
          {saves.slice(0, RECENT_SAVES).map((save) => (
            <li key={save.id} className={styles.saveRow}>
              <div className={styles.grow}>
                <p className={styles.saveTitle}>{nameOf(save)}</p>
                <p className={styles.endMeta}>
                  <span>
                    {formatClockReading(save.clock.rounds, { startHour: save.start_hour })}
                    <span className="visually-hidden-inline">,</span>
                  </span>
                  <span>
                    <span className="visually-hidden-inline">saved </span>
                    {noReferee ? whenText(save.created_at) : savedAtText(save.created_at)}
                  </span>
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon="undo"
                disabled={!!pending}
                disabledReason={pending}
                loading={sending === save.id}
                onClick={() => restore(save)}
              >
                Restore<span className="visually-hidden"> {nameOf(save)}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.endActions}>
        {saves !== null && (saves.length > RECENT_SAVES || (lasting && saves.length !== all?.length)) && (
          <Button variant="ghost" icon="download" onClick={() => setSavesOpen(true)}>
            {lasting ? 'All saves' : `All ${saves.length} saves`}
          </Button>
        )}
        {children}
      </div>
      {dialog}
    </section>
  );
}

/**
 * The referee's way back: restore one of the newest saves, see every save, place a fallen party in town to rescue it, or
 * return the table to its lobby.
 */
function RefereeChoices() {
  const { state, offered, reason } = useDeparture();
  const [going, setGoing] = useState(false);
  const fallen = useGameMode() === 'game_over';
  const place = useCanSend('place_party');
  const { send, pendingType } = useSendCommand();
  const [ending, setEnding] = useState(false);
  return (
    <>
      <EndSaves title="Restore a save">
        {fallen && (
          <Button
            variant="ghost"
            icon="town"
            loading={pendingType === 'place_party'}
            disabled={!place.allowed}
            disabledReason={place.reason}
            onClick={() => void send({ command_type: 'place_party', location: { kind: 'town' } })}
          >
            Place in town
          </Button>
        )}
        {offered && (
          <Button
            variant="secondary"
            aria-label="Go on with this party"
            disabled={!!reason}
            disabledReason={reason}
            onClick={() => setGoing(true)}
          >
            Go on
          </Button>
        )}
        <Button variant="ghost" icon="home" onClick={() => setEnding(true)}>
          Return to lobby
        </Button>
      </EndSaves>
      {ending && <ReturnToLobby close={() => setEnding(false)} />}
      {going && state && <GoOn state={state} close={() => setGoing(false)} />}
    </>
  );
}

/** What comes next after a victory with no referee: another adventure, or the journal of this one. */
function VictoryChoices() {
  const tableId = useTableId();
  const { state, offered: canGoOn, reason } = useDeparture();
  const offered = canGoOn;
  const navigate = useNavigate();
  const readJournal = useTableUi((s) => s.readJournal);
  return (
    <div className={offered ? [styles.endActions, campaignStyles.victory].join(' ') : styles.endActions}>
      <Button asChild variant="primary" size="lg">
        <RouterLink to="/#adventures">{offered ? 'New characters' : 'Choose another adventure'}</RouterLink>
      </Button>
      {offered && state?.question?.kind !== 'go_on' && (
        <Button
          size="lg"
          aria-label="Go on with this party"
          disabled={!!reason}
          disabledReason={reason}
          onClick={() => navigate(adventuresPath(tableId))}
        >
          Go on
        </Button>
      )}
      <Button
        variant="secondary"
        size="lg"
        icon="journal"
        onClick={() => {
          chooseJournalSection(tableId, 'journal');
          readJournal();
        }}
      >
        Read the journal
      </Button>
    </div>
  );
}

/**
 * What comes next after a loss with no referee, the same for everyone: the adventure again with a new party, or a save.
 * Once a friend has started again, their game is the one to join.
 */
function LossChoices() {
  const table = useTableDetail();
  const me = useTableUser()?.id ?? null;
  const navigate = useNavigate();
  const { withHostKey, hostKeyDialog } = useHostKey();
  const lookup = useCampaign()?.carry_on;
  const secondary = lookup?.status === 'ready' || lookup?.looking;
  const [starting, setStarting] = useState(false);
  if (table === null) return null;
  const name = table.campaign?.lasting && table.game ? table.game.adventure_name : table.name;
  const next = table.next_game ?? null;
  const joinable = next !== null && next.user_id !== me;

  const startAgain = async () => {
    setStarting(true);
    try {
      const again = await withHostKey('start_again', (key) =>
        getApi().startAgain(table.id, key === undefined ? {} : { host_key: key }),
      );
      if (again !== null) navigate(`/tables/${again.id}`);
    } catch (error) {
      reportError(error);
    } finally {
      setStarting(false);
    }
  };

  return (
    <>
      {lookup && <CarryOn />}
      {joinable && (
        <Banner
          tone="info"
          icon="users"
          announce="status"
          actions={
            <Button asChild size="sm" variant={secondary ? 'secondary' : 'primary'}>
              <RouterLink to={`/tables/${next.table_id}`}>Join</RouterLink>
            </Button>
          }
        >
          {`${personAt(table, next.user_id)} ${lookup ? 'starts' : 'started'} ${name} again.`}
        </Banner>
      )}
      <div className={secondary ? [styles.endActions, campaignStyles.victory].join(' ') : styles.endActions}>
        {!joinable && (
          <Button
            variant={secondary ? 'secondary' : 'primary'}
            size="lg"
            icon="refresh"
            loading={starting}
            onClick={() => void startAgain()}
          >
            Start again
          </Button>
        )}
        <Button asChild variant="ghost" size="lg">
          <RouterLink to="/">Home</RouterLink>
        </Button>
      </div>
      <EndSaves title="Restore a save" />
      {hostKeyDialog}
    </>
  );
}

/** The party as it stands at the end, for a table with a referee. */
function EndParty() {
  const company = useCompany();
  return (
    <ul className={styles.endParty} aria-label="The party">
      {company.map((person) => {
        const { member } = person;
        const shown = member ?? person.companion;
        const conditions = [
          // The players see that a companion the referee controls is dead from a field of its own.
          ...new Set([...(person.dead ? ['dead'] : []), ...shown.conditions]),
        ];
        return (
          <li key={person.id} className={styles.endMember}>
            <PersonToken id={person.id} person={person} size={32} />
            <div className={styles.grow}>
              <p className={styles.saveTitle}>{person.name}</p>
              <p className={styles.endMeta}>
                <span>
                  {levelClassLine(shown)}
                  {member !== null && <span className="visually-hidden-inline">,</span>}
                </span>
                {member !== null && <span>{formatInteger(member.xp)} XP</span>}
              </p>
            </div>
            {member !== null && (
              <div className={styles.endHp}>
                <HpBar current={member.current_hp} max={member.max_hp} size="sm" />
              </div>
            )}
            {conditions.map((condition) => (
              // An outline badge sets the condition's color on the row's own surface, which keeps the small
              // text above a 4.5:1 contrast ratio.
              <Badge key={condition} tone={condition === 'dead' ? 'danger' : 'warning'} appearance="outline">
                {conditionLabel(condition)}
              </Badge>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The end of a game: how it ended, how long the party played in game time, who died or turned to stone, the quests the party
 * completed, the party, and what comes next. The referee chooses that at a table with one. In a game with no referee,
 * everyone has the same choices, and the screen leaves the party to the party panel and names only what there is to name.
 */
export function EndScreen() {
  const game = useGame();
  const company = useCompany();
  const table = useTableDetail();
  const referee = useIsReferee();
  const noReferee = useNoReferee();
  const tableId = useTableId();
  const { quests, failed, closing, fell } = useGameOutcome(
    tableId,
    game?.session_id ?? null,
    game?.revision ?? 0,
  );
  // When the battle board a keyboard user was on goes as the game ends, focus moves to the result rather than to
  // the page (N-4).
  const title = useRef<HTMLHeadingElement>(null);
  const shown = game !== null;
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (shown && (active === null || active === document.body)) title.current?.focus({ preventScroll: true });
  }, [shown]);
  if (game === null) return null;
  const victory = game.mode === 'victory';
  const standing = noReferee && !game.view.party_fallen && (victory || game.mode === 'left');
  const dead = company.filter((person) => person.dead).map((person) => person.name);
  const stone = company
    .filter((person) => !person.dead && (person.member ?? person.companion).conditions.includes('petrified'))
    .map((person) => person.name);
  return (
    <div className={styles.end}>
      <div className={styles.endCard}>
        <p className={styles.endKicker}>{game.adventure_name}</p>
        <h2 ref={title} tabIndex={-1} data-end-title="" className={styles.endTitle}>
          {noReferee && table?.campaign && game.view.party_fallen
            ? 'The party has fallen'
            : victory
              ? 'Victory'
              : game.mode === 'left'
                ? 'The party has left the adventure'
                : fell || game.view.party_fallen
                  ? 'The party has fallen'
                  : 'Game over'}
        </h2>
        {victory && closing !== null && <p className={styles.endClosing}>{closing}</p>}

        <dl className={styles.endFacts}>
          <div className={styles.endFact}>
            <dt>Game time</dt>
            <dd>
              {gameTimeText(game.view.clock_rounds)}
              {game.start_hour === null || game.start_hour === undefined
                ? ''
                : `, ending at ${formatGameClock(game.view.clock_rounds, { startHour: game.start_hour })}`}
            </dd>
          </div>
          {(!noReferee || dead.length > 0) && (
            <div className={styles.endFact}>
              <dt>Dead</dt>
              <dd>{dead.length === 0 ? 'Nobody' : joinList(dead)}</dd>
            </div>
          )}
          {stone.length > 0 && (
            <div className={styles.endFact}>
              <dt>Turned to stone</dt>
              <dd>{joinList(stone)}</dd>
            </div>
          )}
          {(!noReferee || quests.length > 0) && (
            <div className={styles.endFact}>
              <dt>Quests completed</dt>
              <dd>{quests.length === 0 ? 'None' : joinList(quests)}</dd>
            </div>
          )}
          {failed.length > 0 && (
            <div className={styles.endFact}>
              <dt>Quests failed</dt>
              <dd>{joinList(failed)}</dd>
            </div>
          )}
        </dl>

        {noReferee && <GoingOnQuestion />}
        {noReferee && ((table?.campaign ? standing : victory) ? <VictoryChoices /> : <LossChoices />)}

        {!noReferee && <EndParty />}

        {!noReferee && game.view.party_fallen && <CarryOn />}
        {referee && <RefereeChoices />}
        {!referee && !noReferee && <Banner tone="neutral" title="The referee decides what happens next." />}
      </div>
    </div>
  );
}
