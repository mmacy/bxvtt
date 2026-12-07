// Measuring the lines of a block of text, for a clamp that ends on the bottom edge of a line.

/** The vertical extent of one rectangle that a text node's range reports. */
export interface LineRect {
  top: number;
  bottom: number;
}

/** How many lines a block shows, and how tall it is down to the bottom edge of line `lines`. */
export interface ClampMeasure {
  lineCount: number;
  /**
   * The height from the block's top to the bottom edge of line `lines`, in the block's own pixels. Null when the
   * block shows whole: it has at most one line more than `lines`, because hiding a single line under the toggle,
   * which is taller than a line, would show less and take more room.
   */
  height: number | null;
}

/**
 * Groups the rectangles of a block's text into lines and finds where line `lines` ends. Rectangles whose tops are
 * within half a line height of each other are one line. The clamp ends half a line height below that line's
 * vertical centre, which is the bottom of its line box, so a paragraph gap above the line counts in the height.
 * The rectangles are on screen, so `scale`, the ratio of the block's drawn height to its laid-out height, converts
 * them back to the block's own pixels when an ancestor is scaled or turned.
 */
export function measureClamp(
  rects: readonly LineRect[],
  blockTop: number,
  lineHeight: number,
  lines: number,
  scale = 1,
): ClampMeasure {
  const local = rects
    .map((rect) => ({ top: (rect.top - blockTop) / scale, bottom: (rect.bottom - blockTop) / scale }))
    .sort((a, b) => a.top - b.top);
  const groups: LineRect[] = [];
  for (const rect of local) {
    const last = groups.at(-1);
    if (last && rect.top - last.top < lineHeight / 2) last.bottom = Math.max(last.bottom, rect.bottom);
    else groups.push({ top: rect.top, bottom: rect.bottom });
  }
  const line = groups[lines - 1];
  if (groups.length <= lines + 1 || line === undefined) return { lineCount: groups.length, height: null };
  return { lineCount: groups.length, height: (line.top + line.bottom) / 2 + lineHeight / 2 };
}

/** The rectangles of every line fragment of the text inside an element, or null where the browser can't say. */
export function textLineRects(element: Element): LineRect[] | null {
  const range = element.ownerDocument.createRange();
  if (typeof range.getClientRects !== 'function') return null;
  const rects: LineRect[] = [];
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    // A line of spaces or non-breaking spaces is drawn as a line, so it counts as one.
    if (node.textContent === null || node.textContent === '') continue;
    range.selectNodeContents(node);
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.height > 0) rects.push({ top: rect.top, bottom: rect.bottom });
    }
  }
  return rects;
}
