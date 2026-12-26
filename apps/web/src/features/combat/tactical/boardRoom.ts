/**
 * The room that the board has above the battle sheet on a narrow screen. The map fits in it, and the view controls stay
 * in it: in a column, in two columns when the sheet leaves little height, and away when even those don't fit, so nobody
 * tabs to a button that the sheet covers.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

export interface BoardRoom {
  /** The width at the board's right edge that the view controls cover, where the battlefield fits beside them. */
  covered: number;
  /** The height at the board's foot that the sheet covers. */
  coveredBottom: number;
}

const ALL: BoardRoom = { covered: 0, coveredBottom: 0 };

/** Lays the controls out in the height given, and returns whether they show. The styles read `data-layout`. */
function layOut(controls: HTMLElement, height: number): boolean {
  const margin = Number.parseFloat(getComputedStyle(controls).marginTop) || 0;
  for (const layout of ['column', 'columns']) {
    controls.dataset['layout'] = layout;
    if (controls.offsetHeight + 2 * margin <= height) return true;
  }
  controls.dataset['layout'] = 'none';
  return false;
}

/**
 * Measures the room each time that the sheet or the board changes its size, and lays out the view controls in it.
 *
 * @param input.compact - Whether the battle has the sheet, which is on a screen narrower than the dock.
 * @param input.phone - Whether the controls would cover the end of a rank, so the battlefield fits beside them.
 */
export function useBoardRoom({
  compact,
  phone,
  board,
  sheet,
  controls,
}: {
  compact: boolean;
  phone: boolean;
  board: RefObject<HTMLElement | null>;
  sheet: RefObject<HTMLElement | null>;
  controls: RefObject<HTMLElement | null>;
}): BoardRoom {
  const [room, setRoom] = useState(ALL);
  useLayoutEffect(() => {
    const [area, buttons] = [board.current, controls.current];
    if (area === null || buttons === null) return;
    const measure = () => {
      // The sheet leaves with the battle, and the board stays under the summary.
      const over = sheet.current;
      const { top, bottom } = area.getBoundingClientRect();
      const coveredBottom =
        compact && over !== null ? Math.max(0, Math.round(bottom - over.getBoundingClientRect().top)) : 0;
      const height = bottom - top - coveredBottom;
      // A board with no size yet has no room to judge.
      const shows = height <= 0 && coveredBottom === 0 ? true : layOut(buttons, height);
      const covered = phone && shows ? (buttons.parentElement?.clientWidth ?? 0) - buttons.offsetLeft : 0;
      setRoom((was) =>
        was.covered === covered && was.coveredBottom === coveredBottom ? was : { covered, coveredBottom },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    if (sheet.current !== null) observer.observe(sheet.current);
    return () => observer.disconnect();
  }, [compact, phone, board, sheet, controls]);
  return room;
}
