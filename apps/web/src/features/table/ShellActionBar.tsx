import { useEffect, useLayoutEffect } from 'react';
import {
  useActionLine,
  useCaller,
  useNoReferee,
  useShortcut,
  useShownMode,
  useTableSettings,
  useTableStore,
} from '@/app';
import { ActionBar, Avatar, StatusLine, Tooltip } from '@/ui';
import { CombatActions, TacticalActions } from '@/features/combat';
import { ExploreActions, messageDuration, useMapFeedback, useMessageLife } from '@/features/explore';
import { useStory } from '@/features/feed';
import { useFriendNews } from '@/features/friends';
import { TownActions } from '@/features/town';
import styles from './table.module.css';

/**
 * Who moves the party, for the row over the actions. A narrow row hides the last span visually, so the caller's dot has
 * the sentence as its tooltip, and a table with no caller shows a short form.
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
  const text = isMe ? 'You are the caller' : `${member.name} is the caller`;
  // The dot takes focus so keyboard and touch users can open its tooltip. It carries the sentence as its name, so
  // the visible sentence beside it is hidden from assistive technology to be read once.
  return (
    <>
      <Tooltip content={text} describe={false}>
        <span className={styles.callerDot} role="img" aria-label={text} tabIndex={0}>
          <Avatar name={member.name} color={member.color} size="xs" decorative />
        </span>
      </Tooltip>
      <span className={styles.callerText} aria-hidden="true">
        {text}
      </span>
    </>
  );
}

/**
 * The line beside the actions: the person's own walk with **Stop**, what just happened, such as a refusal, a friend's
 * walk, what the control under the pointer does, or what a friend just did. It stays mounted while it is empty, so a
 * screen reader hears the next refusal. The newest of the two things that happened takes the line from the other. At a
 * table with a referee a refusal shows beside the party on the map, so the line leaves it out.
 */
function ActionLine() {
  const noReferee = useNoReferee();
  const message = useMapFeedback((s) => s.message);
  useMessageLife();
  const notice = useActionLine((s) => s.notice);
  const hint = useActionLine((s) => s.hint);
  const setNotice = useActionLine((s) => s.setNotice);
  const setOnScreen = useActionLine((s) => s.setOnScreen);
  useLayoutEffect(() => {
    setOnScreen(true);
    return () => setOnScreen(false);
  }, [setOnScreen]);
  useEffect(() => {
    if (message !== null) setNotice(null);
  }, [message, setNotice]);
  useEffect(() => {
    if (notice === null) return;
    const feedback = useMapFeedback.getState();
    if (feedback.message !== null) feedback.clear(feedback.message.id);
    const timer = setTimeout(() => setNotice(null), messageDuration(notice));
    return () => clearTimeout(timer);
  }, [notice, setNotice]);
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
  const news = useFriendNews();
  const { shown } = useStory();
  const stop = news?.stop;
  const friends = news !== null && said === null && (stop !== undefined || hint === null) ? news : null;
  // The story reads out the same act while it is on screen.
  const spoken = friends === null ? said !== null : stop !== undefined || !shown;
  if (walk !== null) {
    return (
      <div className={styles.actionLine}>
        <StatusLine icon="footprints" announce="status" action={{ label: 'Stop', onClick: endWalk }}>
          {walk.line}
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
        action={stop && { label: 'Stop', onClick: stop }}
      >
        {friends?.text ?? said ?? hint ?? told?.text}
      </StatusLine>
    </div>
  );
}

/** The map, which takes focus after an act from the bar, so all four arrow keys go on moving the party. */
function mapCanvas(): HTMLElement | null {
  return document.querySelector<HTMLElement>('canvas[aria-roledescription="map"]');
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
      {(mode === 'encounter' || mode === 'battle') && <CombatActions />}
      {mode === 'tactical' && <TacticalActions />}
    </ActionBar>
  );
  if (noReferee)
    return (
      <div className={styles.actions}>
        <ActionLine />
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
      {bar}
    </div>
  );
}
