/** One alert for each refusal, though the folded battle sheet and the open one each show it. */
import { useEffect, useState } from 'react';

/** The ID of the last refusal that alerted. */
let alerted: number | null = null;

/**
 * Whether the element that shows a refusal alerts a screen reader to it. Only the first one to show it does, so opening
 * or folding the sheet doesn't say it again. Give the element the refusal's ID as its key.
 */
export function useRefusalAlert(id: number): boolean {
  const [first] = useState(() => alerted !== id);
  useEffect(() => {
    alerted = id;
  }, [id]);
  return first;
}
