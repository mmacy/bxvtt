/**
 * The measurements behind the feed's windowed list: each row's height, where the viewport is, which row the
 * reader is looking at, and whether the reader is at the bottom. It lives outside React state so a scroll or a
 * measurement doesn't rebuild the rows, and React reads it with `useSyncExternalStore`.
 */

/** How close to the bottom, in pixels, counts as "at the bottom". */
export const BOTTOM_SLACK = 40;

/** How far, in pixels, the viewport can move before the list renders a new window of rows. */
export const RENDER_SLACK = 240;

/** The row at the top of the viewport, so the list can keep it still when rows above it change. */
export interface Anchor {
  key: string;
  /** The row's top minus the scroll position, in pixels. */
  delta: number;
}

/**
 * What keeps the list from following its newest row: the reader scrolled back, or the list opened at the unread divider.
 */
export type Hold = 'reader' | 'divider';

/** Finds the last index whose offset is at or before `value`. */
export function lowerBound(offsets: readonly number[], value: number): number {
  let low = 0;
  let high = Math.max(0, offsets.length - 2);
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((offsets[mid] ?? 0) <= value) low = mid;
    else high = mid - 1;
  }
  return low;
}

export class ListModel {
  private heights = new Map<string, number>();
  private listeners = new Set<() => void>();
  private version = 0;
  /** Changes only when a row or the header is measured, so the row offsets are recomputed only then. */
  measureVersion = 0;
  /** The scroll position at the last render. Small scrolls don't render, because the window has overscan. */
  private renderedTop = 0;
  anchor: Anchor | null = null;
  /** Whether the viewport is at the newest row and stays there. */
  atBottom = true;
  /** Why the list doesn't follow its newest row, or `null` while the next arrival brings the viewport to it. */
  hold: Hold | null = null;
  /** The newest arrival that the list has placed, or `null` before the first render. */
  arrival: number | null = null;
  /** The row that has focus, which stays rendered wherever the viewport goes. */
  focusKey: string | null = null;
  /** Whether focus just moved in the list, so the scroll that follows is the browser showing what has it. */
  focusMoved = false;
  scrollTop = 0;
  /** The height of the rows and the viewport when the list last looked. */
  private height = '';
  viewportHeight = 0;
  headerHeight = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  /** Records a row's measured height. Returns whether it changed. */
  measure(key: string, height: number): boolean {
    if (this.heights.get(key) === height) return false;
    this.heights.set(key, height);
    return true;
  }

  /** Tells React that measurements changed. */
  flush(): void {
    this.measureVersion += 1;
    this.emit();
  }

  setHeader(height: number): void {
    if (this.headerHeight === height) return;
    this.headerHeight = height;
    this.measureVersion += 1;
    this.emit();
  }

  /**
   * Tells what a scroll or a resize means. Only a reader moves the viewport up, so a move up holds the list where it is,
   * unless the browser made it to show what Tab reached. Any other way off the bottom is the page's own, such as a panel
   * that opens under the story and makes it shorter.
   *
   * @param scrollTop - Where the viewport is now.
   * @param atBottom - Whether that is the bottom.
   * @param height - The height of the rows and the viewport together. When it changed, the browser may have moved the
   * viewport to fit it, so the move isn't the reader's.
   * @returns Whether the viewport goes back to the bottom.
   */
  moved(scrollTop: number, atBottom: boolean, height: string): boolean {
    const refitted = height !== this.height;
    this.height = height;
    if (atBottom) {
      this.hold = null;
      return false;
    }
    if (this.atBottom && refitted) return true;
    if (scrollTop < this.scrollTop - 1) {
      if (!this.focusMoved) this.hold = 'reader';
      return false;
    }
    return this.atBottom;
  }

  /**
   * Records the newest arrival. The list then follows it, unless something holds the list.
   *
   * @param arrival - The newest entry.
   * @param own - Whether the reader's own act brought it, which also takes the list on from the unread divider.
   */
  arrive(arrival: number, own: boolean): void {
    if (this.arrival === arrival) return;
    const first = this.arrival === null;
    this.arrival = arrival;
    if (first || this.hold === 'reader' || (this.hold === 'divider' && !own)) return;
    this.follow();
  }

  /** Follows the newest row from now on. */
  follow(): void {
    this.hold = null;
    this.atBottom = true;
  }

  /** Holds the list at the unread divider. */
  stopAtDivider(): void {
    this.hold = 'divider';
    this.atBottom = false;
  }

  /** Records where the list itself put the viewport, so the scroll event that follows isn't taken for a reader's. */
  placedAt(scrollTop: number, height: string): void {
    this.scrollTop = scrollTop;
    this.height = height;
  }

  /** Records that focus moved in the list, to the row with this key or to something outside the rows. */
  focusIn(key: string | null): void {
    this.focusKey = key;
    this.focusMoved = true;
  }

  /** The browser has shown what has the focus, so the next scroll is the reader's. */
  focusSettled = (): void => {
    this.focusMoved = false;
  };

  focusOut = (): void => {
    this.focusKey = null;
  };

  /**
   * Records the viewport after a scroll or a resize. It asks React to render only when the window of rows could
   * change: the viewport moved more than `slack` pixels since the last render, resized, or reached the bottom.
   */
  setViewport(scrollTop: number, height: number, atBottom: boolean, slack = RENDER_SLACK): void {
    const changed =
      Math.abs(scrollTop - this.renderedTop) > slack ||
      this.viewportHeight !== height ||
      this.atBottom !== atBottom;
    this.scrollTop = scrollTop;
    this.viewportHeight = height;
    this.atBottom = atBottom;
    if (changed) {
      this.renderedTop = scrollTop;
      this.emit();
    }
  }

  /** The top of each row and, at the end, the total height. */
  offsets<T>(items: readonly T[], keys: readonly string[], estimate: (item: T) => number): number[] {
    const result = new Array<number>(items.length + 1);
    let top = 0;
    for (let index = 0; index < items.length; index += 1) {
      result[index] = top;
      top += this.heights.get(keys[index] ?? '') ?? estimate(items[index] as T);
    }
    result[items.length] = top;
    return result;
  }

  /** Where the viewport should be: at the bottom while following, or with the anchor row where it was. */
  targetTop(keys: readonly string[], offsets: readonly number[]): number {
    const total = offsets[keys.length] ?? 0;
    if (this.atBottom) return Math.max(0, total + this.headerHeight - this.viewportHeight);
    if (this.anchor !== null) {
      const index = keys.indexOf(this.anchor.key);
      if (index !== -1) return Math.max(0, (offsets[index] ?? 0) + this.headerHeight - this.anchor.delta);
    }
    return this.scrollTop;
  }

  /** Remembers the row at the top of the viewport. */
  updateAnchor(keys: readonly string[], offsets: readonly number[], scrollTop: number): void {
    const index = lowerBound(offsets, Math.max(0, scrollTop - this.headerHeight));
    const key = keys[index];
    this.anchor =
      key === undefined ? null : { key, delta: (offsets[index] ?? 0) + this.headerHeight - scrollTop };
  }
}
