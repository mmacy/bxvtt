import { useEffect, useLayoutEffect } from 'react';
import { useActionLine, useCaller, useNoReferee, useShownMode, useTableSettings } from '@/app';
import { ActionBar, Avatar, StatusLine, Tooltip } from '@/ui';
import { CombatActions, TacticalActions } from '@/features/combat';
import { ExploreActions, messageDuration, useMapFeedback } from '@/features/explore';
import { useStory } from '@/features/feed';
import { useFriendNews } from '@/features/friends';
import styles from './table.module.css';

/**
 * Who moves the party, for the action bar's status. In a narrow bar the kit hides the last span visually, so the
 * caller's dot carries the sentence as its tooltip, and a table with no caller shows a short form instead.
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
 * The line beside the actions: a friend's walk, what just happened, such as a refusal, what the control under the pointer
 * does, or what a friend just did. It
 * stays mounted while it is empty, so a screen reader hears the next refusal. The newest of the two things that happened
 * takes the line from the other.
 */
function ActionLine() {
  const message = useMapFeedback((s) => s.message);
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
  const said = message?.text ?? notice;
  // A friend's walk comes before anything else, because **Stop** has to stay in reach. What a friend did gives way.
  const news = useFriendNews();
  const { shown } = useStory();
  if (news !== null && (news.stop !== undefined || (said === null && hint === null))) {
    return (
      <div className={styles.actionLine}>
        <StatusLine
          person={news.person}
          label={news.label}
          // The story reads out the same act while it is on screen.
          announce={news.stop !== undefined || !shown ? 'status' : 'none'}
          action={news.stop && { label: 'Stop', onClick: news.stop }}
        >
          {news.text}
        </StatusLine>
      </div>
    );
  }
  return (
    <div className={styles.actionLine}>
      <StatusLine announce={said === null ? 'none' : 'status'}>{said ?? hint}</StatusLine>
    </div>
  );
}

/**
 * The action bar under the stage, filled by the feature for the mode the screen shows, which stays `battle` while
 * the last round of a battle plays back. The play screen hides the bar in town, where the square's cards and the
 * town's shortcuts do its work.
 */
export function ShellActionBar() {
  const mode = useShownMode();
  const noReferee = useNoReferee();
  const bar = (
    <ActionBar aria-label="Party actions" status={noReferee ? undefined : <CallerStatus />}>
      {mode === 'exploring' && <ExploreActions />}
      {(mode === 'encounter' || mode === 'battle') && <CombatActions />}
      {mode === 'tactical' && <TacticalActions />}
    </ActionBar>
  );
  if (!noReferee) return bar;
  return (
    <div className={styles.actions}>
      <ActionLine />
      {bar}
    </div>
  );
}
