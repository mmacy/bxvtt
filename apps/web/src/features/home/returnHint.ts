/** Whether a person still needs the hint on home about return links. The browser remembers it for each person. */
import { create } from 'zustand';
import { scopedStorage } from '@/app';

const store = scopedStorage('return');
const key = (userId: string) => `hint-done.${userId}`;

interface ReturnHint {
  done: Readonly<Record<string, boolean>>;
  /** Ends the hint for a person who copied a return link, came here with one, or closed the hint. */
  finish: (userId: string) => void;
}

export const useReturnHint = create<ReturnHint>()((set) => ({
  done: {},
  finish: (userId) => {
    store.write(key(userId), true);
    set((state) => ({ done: { ...state.done, [userId]: true } }));
  },
}));

/** Whether the hint has ended for a person in this browser. */
export function useReturnHintDone(userId: string): boolean {
  return useReturnHint((s) => s.done[userId] ?? store.read(key(userId)) === true);
}
