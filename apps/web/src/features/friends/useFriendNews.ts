import type { FeedEntry, GameEntry, Member, SystemEntry } from '@bxvtt/shared/protocol';
import { hasAuthorsWords } from '@bxvtt/shared/text';
import { useEffect, useState } from 'react';
import {
  friendActText,
  useActivities,
  useAlone,
  useAuthors,
  useBoardBehind,
  useGameMode,
  useNoReferee,
  useOrderQuestions,
  useOrders,
  usePlayerView,
  useStoryFeed,
  useTableStore,
  useTableUser,
  useTextContext,
} from '@/app';
import { causedLine, friendNoticeLine, messageText, storyLine, useStory } from '@/features/feed';
import { isReadersInput } from '@/features/explore';
import { townPlaceText, walkText } from './words';

/** What a friend is doing or just did, for the line beside the actions. */
export interface FriendNews {
  person: Pick<Member, 'name' | 'color'>;
  /** The friend's name, before a sentence that doesn't have it. */
  label?: string;
  text: string;
  /** Whether the text has an author's words, which the line shows to their end while the story is out of sight. */
  whole?: boolean;
  /** Ends the friend's walk. */
  stop?: () => void;
}

/** The notices after which an earlier act belongs to a different game. */
const NEW_GAME: ReadonlySet<string> = new Set(['game_started', 'save_restored', 'game_ended']);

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

/**
 * Whether the reader has done something since an act arrived, or it was there before the line was. The act then gives way
 * to where a friend stands in town.
 */
function useActPassed(seq: number | null): boolean {
  const [passed, setPassed] = useState(seq);
  useEffect(() => {
    if (seq === null || seq === passed) return;
    const pass = (event: Event) => {
      if (isReadersInput(event)) setPassed(seq);
    };
    document.addEventListener('pointerdown', pass, true);
    document.addEventListener('keydown', pass, true);
    return () => {
      document.removeEventListener('pointerdown', pass, true);
      document.removeEventListener('keydown', pass, true);
    };
  }, [seq, passed]);
  return seq === null || seq === passed;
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
 * takes the party on, a message in a story that is out of sight, the last act for the party, or, once the reader has done
 * something since that act, a place in town that a friend has open. Once the viewer asks a friend for an order, only what
 * happened after that is news, also when the question ends. A person alone and a table with a referee have none.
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
  const orders = useOrders();
  const latest = latestFriendAct(feed, me);
  const passed = useActPassed(latest?.seq ?? null);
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
    const { walk_id: walkId } = activity;
    return { person, text: walkText(person.name, activity, view), stop: () => stopWalk(user_id, walkId) };
  }

  const act = isOld(latest) ? null : latest;
  const unseen = shown && atBottom ? null : unseenMessage(feed, me, seenSeq);
  const message = isOld(unseen) ? null : unseen;
  if (message !== null && message.seq > (act?.seq ?? 0)) {
    const person = personOf(message.user_id);
    const text = messageText(message);
    if (person !== undefined && text !== null) return { person, label: person.name, text };
  }

  if (mode === 'town' && (act === null || passed))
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
  // While the story is out of sight, the line is the one place that has what an author wrote about the act.
  const whole = !shown && hasAuthorsWords(act.events);
  const mine = new Set(orders.filter(({ user_id }) => user_id === me).map(({ member_id }) => member_id));
  const caused = causedLine(act, ctx, { whole, mine });
  const own = caused === null ? friendActText(act, person.name, ctx, view.travel != null) : null;
  if (own !== null) return { person, text: own };
  const line = caused ?? storyLine(act, ctx);
  return line === null ? null : { person, label: person.name, text: line, whole };
}
