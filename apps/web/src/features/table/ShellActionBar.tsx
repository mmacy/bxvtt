import { useEffect, useLayoutEffect, useState } from 'react';
import {
  personAt,
  reportError,
  scopedStorage,
  useActionLine,
  useCaller,
  useGame,
  useGameMode,
  useGiveOrder,
  useMySeats,
  useNoReferee,
  useOrderQuestions,
  useShortcut,
  useShownMode,
  useStoryFeed,
  useTableDetail,
  useTableSettings,
  useTableStore,
  useTableUser,
} from '@/app';
import { ActionBar, Avatar, StatusLine } from '@/ui';
import { CombatActions, TacticalActions } from '@/features/combat';
import {
  ExploreActions,
  mapCanvas,
  messageDuration,
  useMapFeedback,
  useMessageLife,
} from '@/features/explore';
import { useStory } from '@/features/feed';
import { useFriendNews } from '@/features/friends';
import { WHEN_TO_ADD } from '@/features/sheet';
import { TownActions } from '@/features/town';
import { MarchLine, TravelActions } from '@/features/travel';
import styles from './table.module.css';

/**
 * Who moves the party, for the row over the actions. The caller's sentence shows at every width. A narrow row shortens the
 * two others.
 */
function CallerStatus() {
  const { member, isMe } = useCaller();
  const settings = useTableSettings();
  if (settings?.party_control === 'anyone') {
    return (
      <>
        <span data-status-short aria-hidden="true">
          Anyone moves
        </span>
        <span className={styles.callerText}>Anyone with a character moves the party</span>
      </>
    );
  }
  if (member === null) {
    return (
      <>
        <span data-status-short aria-hidden="true">
          No caller
        </span>
        <span className={styles.callerText}>No caller. The referee moves the party.</span>
      </>
    );
  }
  return (
    <>
      <Avatar name={member.name} color={member.color} size="xs" decorative />
      <span className={styles.callerName}>
        {isMe ? 'You are the caller.' : `${member.name} is the caller.`}
      </span>
    </>
  );
}

/** Where the browser keeps that a person has read the line of {@link useArrivalLine}, so a reload doesn't say it again. */
const arrivals = scopedStorage('arrival', 'local');

/**
 * Tells a person who comes into a game with no referee while the party is out of town, and who has no character, when they
 * can add one. The line says it once in each game, and the party column keeps saying it. A friend's next act takes the line
 * from it.
 *
 * @returns The newest entry of the story when the line said it, so an older act doesn't take the line, or `null`.
 */
function useArrivalLine(): number | null {
  const noReferee = useNoReferee();
  const inTown = useGameMode() === 'town';
  const none = useMySeats().length === 0;
  const me = useTableUser()?.id;
  const session = useGame()?.session_id;
  const newest = useStoryFeed().entries.at(-1)?.seq ?? 0;
  // Only what is so on arrival counts, not a character given away later or a party that sets out.
  const [arrived] = useState(() => {
    if (!noReferee || inTown || !none || me === undefined || session === undefined) return null;
    const own = `${me}.${session}`;
    return arrivals.read(own) === null ? { key: own, newest } : null;
  });
  useEffect(() => {
    if (arrived === null) return;
    arrivals.write(arrived.key, true);
    useMapFeedback.getState().say(WHEN_TO_ADD, 'info');
  }, [arrived]);
  return arrived?.newest ?? null;
}

/**
 * The line beside the actions: the person's own walk with **Stop**, what just happened, such as a refusal, a friend's
 * walk, the wait for a friend's answer with **Cancel**, what the control under the pointer does, or what a friend just
 * did. It stays mounted while it is empty, so a screen reader hears the next refusal. The newest of the two things that
 * happened takes the line from the other. At a table with a referee a refusal shows beside the party on the map, so the
 * line leaves it out.
 */
function ActionLine() {
  const noReferee = useNoReferee();
  const message = useMapFeedback((s) => s.message);
  useMessageLife();
  const notice = useActionLine((s) => s.notice);
  const noticeOptions = useActionLine((s) => s.noticeOptions);
  const noticeCount = useActionLine((s) => s.noticeCount);
  const hint = useActionLine((s) => s.hint);
  const setNotice = useActionLine((s) => s.setNotice);
  const answer = useActionLine((s) => s.answer);
  const setAnswer = useActionLine((s) => s.setAnswer);
  const setOnScreen = useActionLine((s) => s.setOnScreen);
  useLayoutEffect(() => {
    setOnScreen(true);
    return () => setOnScreen(false);
  }, [setOnScreen]);
  const arrivedAt = useArrivalLine();
  useEffect(() => {
    if (answer === null) return;
    useMapFeedback.getState().say(answer, 'answer');
    setAnswer(null);
  }, [answer, setAnswer]);
  useEffect(() => {
    if (message !== null) setNotice(null);
  }, [message, setNotice]);
  useEffect(() => {
    if (notice === null) return;
    const feedback = useMapFeedback.getState();
    if (feedback.message !== null) feedback.clear(feedback.message.id);
    if (noticeOptions.kept === true) return;
    const timer = setTimeout(() => setNotice(null), messageDuration(notice));
    return () => clearTimeout(timer);
  }, [notice, noticeOptions, noticeCount, setNotice]);
  const { asked } = useOrderQuestions();
  const askedId = asked?.id;
  // What the last act did is old once the person asks a friend.
  useEffect(() => {
    if (askedId === undefined) return;
    setNotice(null);
    const feedback = useMapFeedback.getState();
    if (feedback.message !== null) feedback.clear(feedback.message.id);
  }, [askedId, setNotice]);
  const table = useTableDetail();
  const walk = useTableStore((s) => s.walk);
  const endWalk = useTableStore((s) => s.endWalk);
  useShortcut({
    id: 'explore.walk.stop',
    keys: 'escape',
    label: 'Stop',
    group: 'Party',
    enabled: walk !== null,
    allowInInputs: true,
    unlisted: true,
    run: endWalk,
  });
  // What an act did stays on the line until the next input. Once there was time to read it, a hint or a friend's news may
  // take the line from it.
  const told = noReferee ? message : null;
  const said = (told?.read === true ? null : told?.text) ?? notice;
  // What a friend did gives way to what the person did or points at. A friend's walk gives way only to what just happened,
  // such as a refusal, and keeps **Stop** beside it.
  const news = useFriendNews(arrivedAt);
  const { shown } = useStory();
  const stop = news?.stop;
  // What a friend did before the answer to the person's question is older than the answer, so it doesn't take the line back.
  const answered = told?.tone === 'answer' ? told.id : null;
  const order = useGiveOrder();
  const [before, setBefore] = useState<{ id: number; text: string | undefined } | null>(null);
  if (answered !== null && before?.id !== answered) setBefore({ id: answered, text: news?.text });
  const old = answered !== null && stop === undefined && before?.text === news?.text;
  const friends =
    news !== null && !old && said === null && (stop !== undefined || hint === null) ? news : null;
  // An author's text can run long, and while the story is out of sight the line is the one place that has it. It stays
  // whole for as long as it's on the line, also once there was time to read it.
  const tells = friends === null && (told?.read === true ? notice === null && hint === null : told !== null);
  const whole = !shown && (tells ? told?.whole === true : friends?.whole === true);
  // The story reads out the same act while it is on screen.
  const heard = said === notice && noticeOptions.spoken === true;
  const spoken = friends === null ? said !== null && !heard : stop !== undefined || !shown;
  if (walk !== null) {
    return (
      <div className={styles.actionLine}>
        <StatusLine icon="footprints" announce="status" action={{ label: 'Stop', onClick: endWalk }}>
          {walk.line}
        </StatusLine>
      </div>
    );
  }
  if (asked !== null && table !== null && said === null) {
    const cancel = () => {
      order((api) => api.answerOrder(table.id, asked.id, 'withdraw')).catch(reportError);
    };
    return (
      <div className={styles.actionLine}>
        <StatusLine announce="status" action={{ label: 'Cancel', onClick: cancel }}>
          {`Waiting for ${personAt(table, asked.player_id)} to answer.`}
        </StatusLine>
      </div>
    );
  }
  return (
    <div className={styles.actionLine}>
      <StatusLine
        person={friends?.person}
        label={friends?.label}
        announce={spoken ? 'status' : 'none'}
        whole={whole}
        action={stop && { label: 'Stop', onClick: stop }}
      >
        {friends?.text ?? said ?? hint ?? told?.text}
      </StatusLine>
    </div>
  );
}

/**
 * The action bar under the stage, filled by the feature for the mode the screen shows, which stays `battle` while
 * the last round of a battle plays back.
 */
export function ShellActionBar() {
  const mode = useShownMode();
  const noReferee = useNoReferee();
  const bar = (
    <ActionBar aria-label="Party actions" afterAct={mode === 'exploring' ? mapCanvas : undefined}>
      {mode === 'exploring' && <ExploreActions />}
      {mode === 'town' && <TownActions />}
      {mode === 'traveling' && <TravelActions />}
      {(mode === 'encounter' || mode === 'battle') && <CombatActions />}
      {mode === 'tactical' && <TacticalActions />}
    </ActionBar>
  );
  if (noReferee)
    return (
      <div className={styles.actions}>
        <ActionLine />
        <MarchLine />
        {bar}
      </div>
    );
  return (
    <div className={styles.actions} data-caller="">
      <div className={styles.actionRow}>
        <ActionLine />
        <div className={styles.caller}>
          <CallerStatus />
        </div>
      </div>
      <MarchLine />
      {bar}
    </div>
  );
}
