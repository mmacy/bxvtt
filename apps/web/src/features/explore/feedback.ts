/**
 * Short messages that appear on the map beside the party, such as a refused move, instead of a toast. A new
 * message replaces the last one, so holding an arrow key against a wall shows one calm line, not a stack.
 */
import { create } from 'zustand';
import type { Direction, Rect } from '@/map';

export interface MapMessage {
  id: number;
  text: string;
  tone: 'refused' | 'info';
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
  say: (text: string, tone?: MapMessage['tone']) => void;
  bumpInto: (direction: Direction) => void;
  clear: (id: number) => void;
}

let counter = 0;

export const useMapFeedback = create<FeedbackState>()((set, get) => ({
  message: null,
  bump: null,
  sceneRect: null,
  setSceneRect: (sceneRect) => {
    // The panel reports on every frame of its resizing, so an unchanged place changes nothing.
    const now = get().sceneRect;
    if (now === sceneRect || (now !== null && sceneRect !== null && sameRect(now, sceneRect))) return;
    set({ sceneRect });
  },
  say: (text, tone = 'refused') => {
    counter += 1;
    set({ message: { id: counter, text, tone } });
  },
  bumpInto: (direction) => {
    counter += 1;
    set({ bump: { id: counter, direction } });
  },
  clear: (id) => {
    if (get().message?.id === id) set({ message: null });
  },
}));

/** How long a map message stays, in milliseconds: long enough to read, from 2.6 to 7 seconds. */
export function messageDuration(text: string): number {
  return Math.min(7000, Math.max(2600, text.length * 60));
}

function sameRect(a: SceneRect, b: SceneRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.tall === b.tall;
}
