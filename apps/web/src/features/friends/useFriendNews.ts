import { useState } from 'react';
import type { FeedEntry, GameEntry, Member, SystemEntry } from '@bxvtt/shared/protocol';
import {
  friendActText,
  isRunningOn,
  useActivities,
  useAlone,
  useAuthors,
  useBoardBehind,
  useGameMode,
  useNoReferee,
  useOrderQuestions,
  usePlayerView,
  useStoryFeed,
  useTableStore,
  useTableUser,
  useTextContext,
} from '@/app';
import { friendNoticeLine, messageText, storyLine, useStory } from '@/features/feed';
import { townPlaceText, walkText } from './words';

/** What a friend is doing or just did, for the line beside the actions. */
export interface FriendNews {
  person: Pick<Member, 'name' | 'color'>;
  /** The friend's name, before a sentence that doesn't have it. */
  label?: string;
  text: string;
  /** Whether the text is what a use of a thing did, in its author's words. */
  use?: boolean;
  /** Ends the friend's walk. */
  stop?: () => void;
}

/** The notices after which an earlier act belongs to a different game. */
const NEW_GAME: ReadonlySet<string> = new Set(['game_started', 'save_restored', 'game_ended']);

/** The acts whose result the line tells, in the story's words, in place of who chose them. */
const TOLD_BY_RESULT: ReadonlySet<string> = new Set(['search', 'evade']);

/** What a friend did that the line tells: an act, a decision that the game refused, or a character that changed players. */
type FriendAct = GameEntry | SystemEntry;

/** Whether a notice tells of something that a person did for the party. */
function isAct(entry: SystemEntry): boolean {
  return entry.code === 'action_refused' || (entry.code === 'seat_changed' && entry.user_id !== null);
}

/**
 * The newest act for the party, when a friend made it. The viewer's own act, and a thing that nobody did, end the news of
 * an earlier one. The viewer's own refusal changed nothing, so it doesn't. A battle's round is the board's to tell.
 */
export function latestFriendAct(feed: readonly FeedEntry[], me: string | null): FriendAct | null {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (entry?.kind === 'system' && NEW_GAME.has(entry.code)) return null;
    if (entry?.kind === 'system' && isAct(entry)) {
      if (entry.user_id !== me) return entry;
      if (entry.code === 'action_refused') continue;
      return null;
    }
    if (entry?.kind !== 'game' || entry.visibility === 'referees') continue;
    if (entry.user_id === null || entry.user_id === me || entry.command_type === 'resolve_battle_round')
      return null;
    return entry;
  }
  return null;
}

/** The newest message from a friend that the viewer hasn't seen in the story, or `null`. */
function unseenMessage(feed: readonly FeedEntry[], me: string | null, seen: number): FeedEntry | null {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (entry === undefined || entry.seq <= seen) return null;
    if (entry.kind === 'chat') return entry.user_id === me ? null : entry;
  }
  return null;
}

/**
 * What the line beside the actions says about a friend, or `null` when there is nothing to say: the walk that a friend
 * takes the party on, a message in a story that is out of sight, a place in town that a friend has open, or the last act
 * for the party. Once the viewer asks a friend for an order, only what happened after that is news, also when the question
 * ends. A person alone and a table with a referee have none.
 *
 * @param after - The newest story entry that is too old to be news, or `null`.
 */
export function useFriendNews(after: number | null): FriendNews | null {
  const noReferee = useNoReferee();
  const alone = useAlone();
  const authorOf = useAuthors();
  const me = useTableUser()?.id ?? null;
  const activities = useActivities();
  const { entries: feed } = useStoryFeed();
  const view = usePlayerView();
  const mode = useGameMode();
  const behind = useBoardBehind();
  const ctx = useTextContext();
  const stopWalk = useTableStore((s) => s.stopWalk);
  const { shown, atBottom, seenSeq } = useStory();
  const { asked } = useOrderQuestions();
  const [askedAt, setAskedAt] = useState<string | null>(null);
  if (asked !== null && asked.asked_at !== askedAt) setAskedAt(asked.asked_at);
  if (!noReferee || alone || view === null) return null;
  const isOld = (entry: FeedEntry | null) =>
    entry !== null &&
    ((after !== null && entry.seq <= after) ||
      (askedAt !== null && Date.parse(entry.created_at) <= Date.parse(askedAt)));
  const personOf = (id: string | null) => {
    const member = authorOf(id);
    return member === null || member.user_id === me ? undefined : member;
  };

  for (const { user_id, activity } of activities) {
    const person = personOf(user_id);
    if (person === undefined || activity.kind !== 'walk') continue;
    return { person, text: walkText(person.name, activity, view), stop: () => stopWalk(user_id) };
  }

  const latest = latestFriendAct(feed, me);
  const act = isOld(latest) ? null : latest;
  const unseen = shown && atBottom ? null : unseenMessage(feed, me, seenSeq);
  const message = isOld(unseen) ? null : unseen;
  if (message !== null && message.seq > (act?.seq ?? 0)) {
    const person = personOf(message.user_id);
    const text = messageText(message);
    if (person !== undefined && text !== null) return { person, label: person.name, text };
  }

  if (mode === 'town')
    for (const { user_id, activity } of activities) {
      const person = personOf(user_id);
      if (person === undefined || activity.kind !== 'town_place') continue;
      const text = townPlaceText(person.name, activity, view);
      if (text !== null) return { person, text };
    }

  // The board hasn't shown what this act did yet.
  if (act === null || behind) return null;
  const person = personOf(act.user_id);
  if (person === undefined) return null;
  if (act.kind === 'system') {
    const notice = friendNoticeLine(act, (id) => authorOf(id)?.name ?? 'A former member', ctx);
    return notice === null ? null : { person, text: notice };
  }
  const use = act.command_type === 'use_feature';
  const line = storyLine(act, ctx, use && !shown);
  const own =
    line !== null && (TOLD_BY_RESULT.has(act.command_type ?? '') || isRunningOn(act))
      ? null
      : friendActText(act, person.name, ctx);
  if (own !== null) return { person, text: own };
  return line === null ? null : { person, label: person.name, text: line, use };
}
