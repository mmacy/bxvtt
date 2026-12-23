/**
 * The reader's own input: a press that ends, or a key. The marks for what is new on the page, such as the story's brass
 * rule and the room's `Changed` badge, stay until the reader's next input. No timer removes them, because the reader may
 * still be reading.
 */
import { useEffect, useRef } from 'react';

const MODIFIERS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);

/**
 * Runs a function on each input of the reader. A press counts when it ends, so a mark that goes can't move the button
 * under the pointer before the button gets its click. A scroll isn't an input.
 *
 * @param run - What to do, such as clearing a mark. It gets what `read` gave as the input came, because the press itself
 *   can put something new on the page, such as the rest of a round after **Skip**.
 * @param read - What the reader has in front of them as the input comes.
 */
export function useReaderInput<T = undefined>(run: (seen: T | undefined) => void, read?: () => T): void {
  const latest = useRef({ run, read });
  useEffect(() => {
    latest.current = { run, read };
  });
  useEffect(() => {
    // The click comes right after the press ends, so the mark goes after it.
    const onPointerUp = () => {
      const seen = latest.current.read?.();
      setTimeout(() => latest.current.run(seen), 0);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!MODIFIERS.has(event.key)) latest.current.run(latest.current.read?.());
    };
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
}
