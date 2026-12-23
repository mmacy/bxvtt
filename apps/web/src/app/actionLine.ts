/**
 * The line beside the party's actions: one sentence in the row that the action bar keeps for it. A hint says what the
 * control under the pointer would do and gives way as soon as the pointer leaves. A notice says what just happened, such
 * as a refusal, and stays for a while.
 */
import { create } from 'zustand';

interface ActionLineState {
  hint: string | null;
  notice: string | null;
  setHint: (hint: string | null) => void;
  setNotice: (notice: string | null) => void;
  /** Whether the line is on screen. It isn't in town or after the end, and a table with a referee has it only while exploring. */
  onScreen: boolean;
  setOnScreen: (onScreen: boolean) => void;
}

/** What the line shows. The notice wins, because it says something that happened. */
export const useActionLine = create<ActionLineState>()((set) => ({
  hint: null,
  notice: null,
  setHint: (hint) => set({ hint }),
  setNotice: (notice) => set({ notice }),
  onScreen: false,
  setOnScreen: (onScreen) => set(onScreen ? { onScreen } : { onScreen, notice: null }),
}));
