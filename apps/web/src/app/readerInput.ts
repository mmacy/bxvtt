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
 * @param run - What to do, such as clearing a mark.
 */
export function useReaderInput(run: () => void): void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    // The click comes right after the press ends, so the mark goes after it.
    const onPointerUp = () => setTimeout(() => latest.current(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (!MODIFIERS.has(event.key)) latest.current();
    };
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
}
