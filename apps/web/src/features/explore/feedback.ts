/**
 * Short messages that appear on the map beside the party, such as a refused move, instead of a toast. A new
 * message replaces the last one, so holding an arrow key against a wall shows one calm line, not a stack.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { useNoReferee, useTableStoreApi } from '@/app';
import type { Direction, Rect } from '@/map';

export interface MapMessage {
  id: number;
  text: string;
  /** An `answer` is a friend's, to the person's own question. */
  tone: 'refused' | 'info' | 'answer';
  /** Whether the reader has had time to read it, so a hint or a friend's news may take the line from it. */
  read: boolean;
  /** Whether the line beside the actions shows all of it, and not two lines. */
  whole: boolean;
}

/** Where the open scene panel is, in the stage's coordinates, and whether "Show more" has made it tall. */
export interface SceneRect extends Rect {
  tall: boolean;
}

interface FeedbackState {
  message: MapMessage | null;
  /**
   * Where the scene panel is while it is open, or `null` while it is folded or off the stage. It covers the map, so
   * the camera keeps the party clear of it and the controls under a tall panel can't take focus.
   */
  sceneRect: SceneRect | null;
  setSceneRect: (rect: SceneRect | null) => void;
  /** The last refused step, which the map shows as a bump against that side of the party's cell. */
  bump: { id: number; direction: Direction } | null;
  say: (text: string, tone?: MapMessage['tone'], whole?: boolean) => void;
  bumpInto: (direction: Direction) => void;
  clear: (id: number) => void;
  /** Counts the requests to open the scene panel where it is drawn over the map, such as `Shift` `G` over a folded one. */
  sceneAsked: number;
  askForScene: () => void;
  /** Marks a message as read. */
  markRead: (id: number) => void;
  /**
   * Whether the press under way on the map needs the map to stay where it is, because it showed the way for a second tap
   * or opened a menu at the finger. The scene panel then stays open, since folding it moves the map.
   */
  mapHeld: boolean;
  holdMap: (held: boolean) => void;
  /** Whether the map's light chip says "No light" where the person can see it, so the top bar doesn't say it again. */
  noLightOnMap: boolean;
  setNoLightOnMap: (shown: boolean) => void;
}

let counter = 0;

export const useMapFeedback = create<FeedbackState>()((set, get) => ({
  message: null,
  bump: null,
  sceneRect: null,
  sceneAsked: 0,
  mapHeld: false,
  holdMap: (mapHeld) => set({ mapHeld }),
  noLightOnMap: false,
  setNoLightOnMap: (noLightOnMap) => set({ noLightOnMap }),
  askForScene: () => set((s) => ({ sceneAsked: s.sceneAsked + 1 })),
  setSceneRect: (sceneRect) => {
    // The panel reports on every frame of its resizing, so an unchanged place changes nothing.
    const now = get().sceneRect;
    if (now === sceneRect || (now !== null && sceneRect !== null && sameRect(now, sceneRect))) return;
    set({ sceneRect });
  },
  say: (text, tone = 'refused', whole = false) => {
    counter += 1;
    set({ message: { id: counter, text, tone, read: false, whole } });
  },
  bumpInto: (direction) => {
    counter += 1;
    set({ bump: { id: counter, direction } });
  },
  clear: (id) => {
    if (get().message?.id === id) set({ message: null });
  },
  markRead: (id) => {
    const { message } = get();
    if (message?.id === id) set({ message: { ...message, read: true } });
  },
}));

/** How long a map message stays, in milliseconds: long enough to read, from 2.6 to 7 seconds. */
export function messageDuration(text: string): number {
  return Math.min(7000, Math.max(2600, text.length * 60));
}

/** Keys that move focus or only change another key, so pressing one isn't the person's next act. */
const NOT_AN_ACT: ReadonlySet<string> = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta']);

/** Whether an input is a person's next act, and not a way to read the line: a move of the focus, or a scroll of a long text. */
export function isReadersInput(event: Event): boolean {
  if (event instanceof KeyboardEvent && NOT_AN_ACT.has(event.key)) return false;
  return !(
    event.target instanceof Element && event.target.closest('[data-status-line][data-whole]') !== null
  );
}

/**
 * Takes a message away. At a table with a referee it goes once there was time to read it. In a game with no referee, where
 * the message is in the line beside the actions, it stays until the person's next input, because on a phone the line is the
 * one place on screen that says it. It goes too when the game changes without the person, such as when a friend moves the
 * party, because it's about the game before. A refusal also stays for its reading time, so a key held against a wall shows
 * one calm line, and a friend's act doesn't take away the reason for the person's own. A friend's answer comes while the
 * person does something else, so it too stays for its reading time, and only the person's own input takes it away. Whatever
 * shows the messages calls this.
 */
export function useMessageLife(): void {
  const message = useMapFeedback((s) => s.message);
  const clear = useMapFeedback((s) => s.clear);
  const markRead = useMapFeedback((s) => s.markRead);
  const noReferee = useNoReferee();
  const store = useTableStoreApi();
  // A message from before the line was on screen, such as from a game that ended, is about something else.
  useEffect(() => {
    const { message: old, clear: remove } = useMapFeedback.getState();
    if (old !== null) remove(old.id);
  }, []);
  const id = message?.id ?? null;
  const text = message?.text ?? '';
  const answer = message?.tone === 'answer';
  const holds = message?.tone === 'refused' || answer;
  useEffect(() => {
    if (id === null) return;
    let read = false;
    let acted = false;
    const timer = setTimeout(() => {
      read = true;
      if (acted || !noReferee) clear(id);
      else markRead(id);
    }, messageDuration(text));
    if (!noReferee) return () => clearTimeout(timer);
    const pass = () => {
      acted = true;
      if (read || !holds) clear(id);
    };
    const act = (event: Event) => {
      if (isReadersInput(event)) pass();
    };
    // The message comes after the state that its own act led to, so any other state is someone else's doing.
    const stateNow = () => {
      const { game } = store.getState();
      return game === null ? null : `${game.session_id} ${game.revision}`;
    };
    const about = stateNow();
    const unsubscribe = store.subscribe(() => {
      if (!acted && !answer && stateNow() !== about) pass();
    });
    document.addEventListener('pointerdown', act, true);
    document.addEventListener('keydown', act, true);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      document.removeEventListener('pointerdown', act, true);
      document.removeEventListener('keydown', act, true);
    };
  }, [id, text, holds, answer, noReferee, store, clear, markRead]);
}

function sameRect(a: SceneRect, b: SceneRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.tall === b.tall;
}
