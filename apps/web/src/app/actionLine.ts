/**
 * The line beside the party's actions: one sentence in the row that the action bar keeps for it. A hint says what the
 * control under the pointer would do and gives way as soon as the pointer leaves. A notice says what just happened, such
 * as a refusal, and stays for a while. An answer to the person's own question stays until their next input.
 */
import { create } from 'zustand';

interface NoticeOptions {
  /** Whether it stays until the one who set it takes it away, and not only for as long as it takes to read. */
  kept?: boolean;
  /** Whether a screen reader already hears it from elsewhere, so the line doesn't say it a second time. */
  spoken?: boolean;
}

interface ActionLineState {
  hint: string | null;
  notice: string | null;
  /** How the notice behaves, when it isn't like the others. */
  noticeOptions: NoticeOptions;
  /** Counts the notices, so the same sentence said again has its own time to be read. */
  noticeCount: number;
  /** A friend's answer that has come and isn't on the line. The line takes it and keeps it like the result of an act. */
  answer: string | null;
  setAnswer: (answer: string | null) => void;
  setHint: (hint: string | null) => void;
  setNotice: (notice: string | null, options?: NoticeOptions) => void;
  /** Whether the line is on screen. It isn't after the end. */
  onScreen: boolean;
  setOnScreen: (onScreen: boolean) => void;
}

/** What the line shows. The notice wins, because it says something that happened. */
export const useActionLine = create<ActionLineState>()((set) => ({
  hint: null,
  notice: null,
  noticeOptions: {},
  noticeCount: 0,
  answer: null,
  setAnswer: (answer) => set({ answer }),
  setHint: (hint) => set({ hint }),
  setNotice: (notice, noticeOptions = {}) =>
    set((s) => ({ notice, noticeOptions, noticeCount: s.noticeCount + (notice === null ? 0 : 1) })),
  onScreen: false,
  setOnScreen: (onScreen) => set(onScreen ? { onScreen } : { onScreen, notice: null, answer: null }),
}));
