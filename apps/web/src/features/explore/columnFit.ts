/**
 * How the page column shares its height between the room, the story, and an encounter. The encounter's heading, mood,
 * names, and buttons come first, then the story's newest three lines, then the room's things as whole rows, and last the
 * author's texts. What gives way has **Show more**.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** How many lines the room's text folds to beside an encounter, or where the room's things don't all fit. */
export const FOLDED_LINES = 2;

/** The height of a list's **Show more**, and of a folded text's: a small button and the gap over it. */
export const MORE_HEIGHT = 32;

/** The most of the column that the room takes with the whole of its text, while no encounter is under the story. */
const WHOLE_TEXT_SHARE = 0.62;

/**
 * The forms of the encounter's block, from the whole of it to its names alone. `plain` takes the author's line off its
 * paper, `short` gives each group one line, and `names` leaves the author's line out too. The styles are in
 * `combat.module.css`, by `data-form`.
 */
type MeetingForm = 'whole' | 'plain' | 'short' | 'names';

/**
 * What gives way, in order, once the room's text has folded. `tight` narrows the margin of the text's paper. With no
 * encounter only the first and the last differ.
 */
const STEPS: ReadonlyArray<{ form: MeetingForm; tight: boolean }> = [
  { form: 'whole', tight: false },
  { form: 'plain', tight: false },
  { form: 'short', tight: false },
  { form: 'short', tight: true },
  { form: 'names', tight: true },
];

/** A way to share the column's height: the height the room's text takes, and the height left for its things. */
export interface Share {
  folds: boolean;
  room: number;
}

/**
 * How many rows show whole in a height, with a button under them when some don't fit.
 *
 * @param bottoms - Where each row ends, from the top of the list.
 * @param room - The height for the rows and the button.
 * @param button - The height of the button.
 */
export function wholeRows(bottoms: readonly number[], room: number, button: number): number {
  if ((bottoms.at(-1) ?? 0) <= room) return bottoms.length;
  const past = bottoms.findIndex((bottom) => bottom + button > room);
  return past === -1 ? bottoms.length : past;
}

/** The first of several shares, from the fullest to the barest, that has room for the whole list, or the last. */
export function firstShare(shares: readonly Share[], list: number): number {
  const fits = shares.findIndex((share) => list <= share.room);
  return fits === -1 ? shares.length - 1 : fits;
}

/** What of a list shows. */
export interface RowFit {
  /** How many rows show, or `null` for all of them. */
  rows: number | null;
  /** The height of those rows. */
  height: number;
}

export const ALL_ROWS: RowFit = { rows: null, height: 0 };

/** The rows of the list in an element, and where each ends. */
function measureRows(list: HTMLElement): { items: HTMLElement[]; bottoms: number[] } {
  const items = Array.from(list.querySelectorAll<HTMLElement>(':scope > ul > li'));
  const top = items[0]?.offsetTop ?? 0;
  return { items, bottoms: items.map((item) => item.offsetTop + item.offsetHeight - top) };
}

/** Works out which rows of a list fit in a height, and takes the rest out of sight and out of reach. */
export function fitRows(list: HTMLElement, room: number, button: number): RowFit {
  const { items, bottoms } = measureRows(list);
  const rows = wholeRows(bottoms, room, button);
  items.forEach((item, index) => item.toggleAttribute('data-past', index >= rows));
  return rows === items.length ? ALL_ROWS : { rows, height: bottoms[rows - 1] ?? 0 };
}

/** Gives a list all of its rows back. */
export function showRows(list: HTMLElement): RowFit {
  for (const item of measureRows(list).items) item.removeAttribute('data-past');
  return ALL_ROWS;
}

/** Whether two fits are the same, so a measure that finds no change changes no state. */
export function sameRows(a: RowFit, b: RowFit): boolean {
  return a.rows === b.rows && Math.abs(a.height - b.height) < 1;
}

const px = (value: string) => Number.parseFloat(value) || 0;

/** The height of the encounter's block in a form, with nothing in it cut. */
function meetingHeight(meeting: HTMLElement, form: MeetingForm): number {
  const parts = Array.from(meeting.children) as HTMLElement[];
  const border = meeting.offsetHeight - meeting.clientHeight;
  meeting.dataset['form'] = form;
  return parts.reduce((sum, part) => sum + Math.max(part.offsetHeight, part.scrollHeight), border);
}

/** What the room's block shows. */
export interface ColumnFit {
  /** Whether the room's text folds. */
  folds: boolean;
  /** The rows that fit while nothing is open. */
  rows: RowFit;
  /** Whether the reader has opened the encounter's block, so the column scrolls and the list has all of its rows. */
  besideOpen: boolean;
}

interface ColumnParts {
  /** The room's block, whose parent is the column. */
  block: RefObject<HTMLElement | null>;
  body: RefObject<HTMLElement | null>;
  /** The paper with the room's text. */
  paper: RefObject<HTMLElement | null>;
  /** The element around the list of things. */
  list: RefObject<HTMLElement | null>;
  /** What stands under the text at its whole height, in a block with no list to fold, such as a hex's. */
  rest?: RefObject<HTMLElement | null> | undefined;
}

/**
 * Measures the column and says what of the room shows. It also sets `data-form` on the encounter's block and
 * `data-tight` on the room's.
 *
 * @param parts - The parts of the room's block.
 * @param open - Whether the reader has opened a part, so the column scrolls and nothing else has to give way.
 * @param was - What the room showed. The answer is the same object when nothing changes.
 */
function fitColumn(parts: ColumnParts, open: boolean, was: ColumnFit): ColumnFit {
  const room = parts.block.current;
  const column = room?.parentElement;
  const content = parts.body.current;
  if (!room || !column || content === null || column.clientHeight === 0) return was;
  const things = parts.list.current;
  const besideOpen = column.querySelector(':scope > [data-encounter-panel][data-opened]') !== null;
  if (open || besideOpen) {
    if (things !== null) showRows(things);
    return was.besideOpen === besideOpen ? was : { ...was, besideOpen };
  }
  const story = column.querySelector<HTMLElement>(':scope > [data-page-story]');
  const lines = story?.querySelector<HTMLElement>('[data-story-lines]') ?? null;
  const least =
    story === null || lines === null
      ? 0
      : story.offsetHeight - lines.offsetHeight + px(getComputedStyle(lines).minHeight);
  // The story keeps its size while the rest is measured, so the browser doesn't move what the reader has scrolled to.
  if (story !== null) story.style.flex = `0 0 ${story.offsetHeight}px`;
  const meeting = column.querySelector<HTMLElement>(':scope > [data-encounter-panel]');
  const free = column.clientHeight - least;
  /** The height left for the room's block beside a form of the encounter's. */
  const left = (form: MeetingForm) => free - (meeting === null ? 0 : meetingHeight(meeting, form));
  const most = meeting === null ? column.clientHeight * WHOLE_TEXT_SHARE : Infinity;

  const style = getComputedStyle(content);
  const prose = parts.paper.current?.querySelector<HTMLElement>('[data-voice]') ?? null;
  const holder = prose?.parentElement === parts.paper.current ? prose : (prose?.parentElement ?? null);
  /** The height of everything in the room's block but its things, with a text of this height. */
  const around = (text: number, tight: boolean) => {
    room.toggleAttribute('data-tight', tight);
    const rest = parts.rest?.current ?? null;
    const head =
      room.offsetHeight -
      content.offsetHeight +
      px(style.paddingTop) +
      px(style.paddingBottom) +
      (rest === null ? 0 : rest.offsetHeight + px(style.rowGap));
    if (prose === null) return head;
    return (
      head + (parts.paper.current?.offsetHeight ?? 0) - (holder?.offsetHeight ?? 0) + text + px(style.rowGap)
    );
  };
  const whole = prose?.scrollHeight ?? 0;
  const line = prose === null ? 0 : px(getComputedStyle(prose).lineHeight);
  // The text's own button is as tall as the list's. Once the text is folded, its height is known.
  const isFolded = holder !== prose && holder !== null;
  const folded = isFolded ? holder.offsetHeight : Math.min(whole, FOLDED_LINES * line + MORE_HEIGHT);

  const shares: Share[] = [
    { folds: false, room: Math.min(left('whole'), most) - around(whole, false) },
    ...STEPS.map(({ form, tight }) => ({ folds: true, room: left(form) - around(folded, tight) })),
  ];
  const { bottoms } = things === null ? { bottoms: [] } : measureRows(things);
  const chosen = firstShare(shares, bottoms.at(-1) ?? 0);
  const share = shares[chosen] ?? { folds: false, room: 0 };
  const step = STEPS[Math.max(0, chosen - 1)] ?? { form: 'whole', tight: false };
  if (meeting !== null) meeting.dataset['form'] = step.form;
  room.toggleAttribute('data-tight', step.tight);
  const rows = things === null ? ALL_ROWS : fitRows(things, share.room, MORE_HEIGHT);
  story?.style.removeProperty('flex');
  return was.folds === share.folds && sameRows(was.rows, rows) && !was.besideOpen
    ? was
    : { folds: share.folds, rows, besideOpen };
}

/**
 * What of the room's block shows, measured after each render and each time a part of the column changes size.
 *
 * @param parts - The parts of the room's block.
 * @param open - Whether the reader has opened a part.
 */
export function useColumnFit(parts: ColumnParts, open: boolean): ColumnFit {
  const [fit, setFit] = useState<ColumnFit>({ folds: false, rows: ALL_ROWS, besideOpen: false });
  const shown = useRef(fit);
  const { block, body, paper, list, rest } = parts;
  const measure = useCallback(() => {
    const next = fitColumn({ block, body, paper, list, rest }, open, shown.current);
    if (next === shown.current) return;
    shown.current = next;
    setFit(next);
  }, [block, body, paper, list, rest, open]);
  useLayoutEffect(measure);
  // A part of the column changes size by itself, such as the message field as it grows.
  useEffect(() => {
    if (typeof ResizeObserver !== 'function') return;
    let frame: number | null = null;
    const observer = new ResizeObserver(() => {
      // On the next frame, because a measure inside the observer's callback changes the sizes that it watches.
      frame ??= requestAnimationFrame(() => {
        frame = null;
        measure();
        watch();
      });
    });
    const elements = new Set<Element>();
    const watch = () => {
      const column = block.current?.parentElement;
      if (!column) return;
      const now = new Set<Element>([
        column,
        ...column.querySelectorAll(
          ':scope > *, [data-story-lines], :scope > [data-encounter-panel] > *, :scope > [data-encounter-panel] > * > *',
        ),
        ...(list.current?.children ?? []),
      ]);
      for (const element of [...elements].filter((each) => !now.has(each))) {
        observer.unobserve(element);
        elements.delete(element);
      }
      for (const element of [...now].filter((each) => !elements.has(each))) {
        observer.observe(element);
        elements.add(element);
      }
    };
    watch();
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [measure, block, list]);
  return fit;
}
