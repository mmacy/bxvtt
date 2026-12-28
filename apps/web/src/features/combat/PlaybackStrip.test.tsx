import { contextFromPlayerView, emptyContext, type EventLine } from '@bxvtt/shared/text';
import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { digestRound, type Beat, type RoundDigest } from './playback';
import { digestChips, foldLines, PlaybackStrip, resultIcon } from './PlaybackStrip';
import type { PlaybackView } from './usePlayback';

const line = (text: string, detail?: string): EventLine => ({
  text,
  detail,
  category: 'battle',
  tone: 'neutral',
  icon: 'sword',
  actorIds: [],
  code: 'test',
  eventType: 'test',
  visibility: 'player',
});

function beatOf(lines: EventLine[]): Beat {
  return { index: 0, events: [], lines, durationMs: 1000, pops: [], focus: [], roll: null, referee: false };
}

const noop = () => {};

/** A playback paused on one beat. */
function playingBeat(beat: Beat): PlaybackView {
  return {
    current: {
      seq: 1,
      revision: 1,
      commandType: null,
      events: [],
      beats: [beat],
      states: [],
      storyCuts: [0],
      start: null,
      before: null,
      digest: digestRound([], () => null),
      clockBefore: null,
      chase: false,
      opensBattle: false,
      movesToGrid: false,
    },
    beat,
    beatIndex: 0,
    track: null,
    last: null,
    done: 0,
    playing: true,
    paused: true,
    canStepBack: false,
    fresh: false,
    speed: 'normal',
    setSpeed: noop,
    togglePause: noop,
    stepForward: noop,
    stepBack: noop,
    skip: noop,
    replay: noop,
  };
}

const atRest: PlaybackView = {
  ...playingBeat(beatOf([])),
  current: null,
  beat: null,
  playing: false,
  paused: false,
};

/** The height jsdom gives each line of text, and the height of the strip's text box. */
const LINE = 20;
let box = 4 * LINE;
let boxWidth = 400;
const MEASURED = [
  [HTMLElement.prototype, 'offsetHeight'],
  [Element.prototype, 'clientHeight'],
  [Element.prototype, 'clientWidth'],
  [Element.prototype, 'scrollHeight'],
] as const;
const jsdomOwn = MEASURED.map(([proto, key]) => Object.getOwnPropertyDescriptor(proto, key));

/** The visible lines under an element: a paragraph or the label is one line, each visible chip is one line. */
function linesIn(element: Element): number {
  let count = 0;
  for (const child of element.children) {
    if (child.classList.contains('visually-hidden')) continue;
    count += child.tagName === 'UL' ? child.querySelectorAll('li:not(.visually-hidden)').length : 1;
  }
  return count;
}

/** A `ResizeObserver` that a test fires by hand, as the browser fires one when an element's size changes. */
class FakeResizeObserver {
  static all: FakeResizeObserver[] = [];
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this);
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {
    FakeResizeObserver.all = FakeResizeObserver.all.filter((o) => o !== this);
  }
  fire(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

/** The animation frames that the strip asked for and the test hasn't run yet. */
let frames: (FrameRequestCallback | null)[] = [];

/** Runs the animation frames that are due, as the browser does before it lays out and paints the next frame. */
function nextFrame(): void {
  const due = frames;
  frames = [];
  act(() => {
    for (const callback of due) callback?.(0);
  });
}

/** Fires every observer once, as the browser does after the strip's box or its lines change size. */
function reported(): void {
  act(() => {
    for (const observer of [...FakeResizeObserver.all]) observer.fire();
  });
}

/** Reports a change of size, then runs the frame in which the strip answers it. */
function resized(): void {
  reported();
  nextFrame();
}

/**
 * jsdom lays nothing out, so the strip's measurements come from here: the lines inside the strip's text box are as
 * tall as the lines they show (a paragraph that isn't visually hidden), and the text box, the parent of the live
 * region, is `box` tall and `boxWidth` wide. A test changes `box` and `boxWidth`, then calls `resized`.
 */
beforeEach(() => {
  box = 4 * LINE;
  boxWidth = 400;
  FakeResizeObserver.all = [];
  frames = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames[id - 1] = null;
  });
  const isBox = (element: Element) => element.querySelector(':scope > [role="status"]') !== null;
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: Element) {
      return linesIn(this) * LINE;
    },
  });
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      return this.querySelectorAll('p, li').length * LINE;
    },
  });
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: Element) {
      return isBox(this) ? box : 0;
    },
  });
  Object.defineProperty(Element.prototype, 'clientWidth', {
    configurable: true,
    get(this: Element) {
      return isBox(this) ? boxWidth : 0;
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  MEASURED.forEach(([proto, key], i) => {
    const own = jsdomOwn[i];
    if (own) Object.defineProperty(proto, key, own);
    else Reflect.deleteProperty(proto, key);
  });
});

function renderStrip(playback: PlaybackView) {
  const snapshot = fixtureSnapshot('battle', 'player');
  const view = snapshot.game?.view;
  if (!view) throw new Error('No view in the fixture.');
  return renderWithTable(<PlaybackStrip playback={playback} ctx={contextFromPlayerView(view)} />, {
    snapshot,
    api: createFakeApi(),
  });
}

/** Renders the strip and fires the observers once, as the browser does when it starts to watch each element. */
function renderWatched(playback: PlaybackView) {
  const rendered = renderStrip(playback);
  resized();
  return rendered;
}

describe('foldLines', () => {
  it('shows up to two lines after the first and counts the rest', () => {
    expect(foldLines(['b', 'c', 'd', 'e'], 2)).toEqual({ visible: ['b', 'c'], folded: [], more: 2 });
  });

  it('folds the lines that don’t fit into the count', () => {
    expect(foldLines(['b', 'c', 'd', 'e'], 1)).toEqual({ visible: ['b'], folded: ['c'], more: 3 });
    expect(foldLines(['b', 'c'], 0)).toEqual({ visible: [], folded: ['b', 'c'], more: 2 });
  });
});

describe('a beat too long for the strip (#94)', () => {
  const long = [line('One.'), line('Two.'), line('Three.'), line('Four.'), line('Five.')];

  beforeEach(() => {
    box = 3 * LINE;
  });

  it('shows the first line, the lines that fit, and folds the rest into a count', () => {
    renderStrip(playingBeat(beatOf(long)));
    // The three lines and the count don't fit a box of three: Three folds into the count, which becomes "And 3 more.".
    const live = screen.getByRole('status');
    expect(within(live).getByText('One.')).not.toHaveClass('visually-hidden');
    expect(within(live).getByText('Two.')).not.toHaveClass('visually-hidden');
    expect(within(live).getByText('And 3 more.')).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps the whole beat in the live region for a screen reader', () => {
    renderStrip(playingBeat(beatOf(long)));
    const live = screen.getByRole('status');
    // The lines folded away and the unfolded count stay for a screen reader, and the folded count is hidden from it.
    expect(within(live).getByText('Three.')).toHaveClass('visually-hidden');
    expect(within(live).getByText('And 2 more.')).toHaveClass('visually-hidden');
    const read = [...live.querySelectorAll('p')]
      .filter((p) => p.closest('[aria-hidden="true"]') === null)
      .map((p) => p.textContent?.trim());
    expect(read).toEqual(['One.', 'Two.', 'Three.', 'And 2 more.']);
  });

  it('folds every line after the first when only the first line and the count fit', () => {
    box = 2 * LINE;
    renderStrip(playingBeat(beatOf([line('One.'), line('Two.'), line('Three.')])));
    const live = screen.getByRole('status');
    expect(within(live).getByText('And 2 more.')).toHaveAttribute('aria-hidden', 'true');
    expect(within(live).getByText('Two.')).toHaveClass('visually-hidden');
    expect(within(live).getByText('Three.')).toHaveClass('visually-hidden');
  });

  it('leaves a beat that fits as it is', () => {
    box = 4 * LINE;
    renderStrip(playingBeat(beatOf([line('One.'), line('Two.'), line('Three.'), line('Four.')])));
    const live = screen.getByRole('status');
    expect(within(live).getByText('And 1 more.')).not.toHaveAttribute('aria-hidden');
    expect(live.querySelectorAll('.visually-hidden')).toHaveLength(0);
  });

  it('never scrolls and never takes keyboard focus, however far it overflows', () => {
    box = LINE;
    const { container } = renderWatched(playingBeat(beatOf(long)));
    expect(screen.getByRole('status').parentElement).not.toHaveAttribute('tabindex');
    expect(container.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
  });

  it('folds again when a resize wraps the lines of a beat that fitted', () => {
    // Four lines fit a box of five. The window narrows, the lines wrap onto more rows, and the box and its lines
    // resize in the same pass.
    box = 5 * LINE;
    renderWatched(playingBeat(beatOf(long)));
    const live = screen.getByRole('status');
    expect(live.querySelectorAll('.visually-hidden')).toHaveLength(0);
    box = 3 * LINE;
    boxWidth = 250;
    resized();
    expect(within(live).getByText('And 3 more.')).toHaveAttribute('aria-hidden', 'true');
    expect(within(live).getByText('Three.')).toHaveClass('visually-hidden');
  });

  it('folds in the frame after the observer reports, never inside its callback', () => {
    // A change that the page makes inside a ResizeObserver callback can make the browser report an undelivered
    // resize notification.
    renderWatched(playingBeat(beatOf(long)));
    const live = screen.getByRole('status');
    box = 5 * LINE;
    reported();
    expect(within(live).getByText('And 3 more.')).toHaveAttribute('aria-hidden', 'true');
    nextFrame();
    expect(within(live).getByText('And 2 more.')).not.toHaveAttribute('aria-hidden');
  });

  it('unfolds when the strip grows, and folds again when it shrinks', () => {
    renderWatched(playingBeat(beatOf(long)));
    const live = screen.getByRole('status');
    expect(within(live).getByText('And 3 more.')).toHaveAttribute('aria-hidden', 'true');
    // A taller box and nothing else changes, as when a late font narrows the text.
    box = 5 * LINE;
    resized();
    expect(within(live).getByText('And 2 more.')).not.toHaveAttribute('aria-hidden');
    expect(live.querySelectorAll('.visually-hidden')).toHaveLength(0);
    box = 2 * LINE;
    resized();
    expect(within(live).getByText('And 4 more.')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('the last round’s summary', () => {
  const digest: RoundDigest = {
    ...digestRound([], () => null),
    round: 2,
    wonInitiative: 'party',
    rolledInitiative: ['group-0001'],
    damageDealt: 4,
    damageTaken: 3,
    healed: 2,
    fallen: ['character-0001'],
  };
  const resting = (): PlaybackView => {
    const entry = playingBeat(beatOf([])).current;
    if (!entry) throw new Error('No entry.');
    return { ...atRest, last: { ...entry, beats: [beatOf([line('The round ends.')])], digest } };
  };

  it('shows the chips that fit and counts the rest, so no chip clips silently', () => {
    box = 4 * LINE;
    renderWatched(resting());
    const live = screen.getByRole('status');
    // The label takes a line and the count another, so two of the five chips fit.
    expect(within(live).getByText('And 3 more.')).toHaveAttribute('aria-hidden', 'true');
    const chips = [...live.querySelectorAll('li:not([aria-hidden])')];
    expect(chips).toHaveLength(5);
    expect(chips.filter((c) => c.classList.contains('visually-hidden'))).toHaveLength(3);
    expect(chips[0]).not.toHaveClass('visually-hidden');
  });

  it('says who won initiative, and names only the groups that rolled', () => {
    const ctx = emptyContext();
    ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2 };
    ctx.groups['group-0002'] = { label: 'zombie', labelPlural: 'zombies', count: 3, size: 3 };
    const chips = (wonInitiative: 'party' | 'monsters' | null) =>
      digestChips({ ...digest, wonInitiative }, ctx).map((chip) => chip.text);
    expect(chips('party')[0]).toBe('The party won initiative');
    expect(chips('monsters')[0]).toBe('The goblins won initiative');
    expect(chips(null).join()).not.toContain('initiative');
  });

  it('counts a group as it was when it acted, whoever died or got away later in the round', () => {
    const ctx = emptyContext();
    ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 1, size: 3 };
    const chip = (fields: Partial<RoundDigest>) =>
      digestChips({ ...digest, wonInitiative: 'monsters', ...fields }, ctx)[0]?.text;
    expect(chip({})).toBe('The goblin won initiative');
    expect(chip({ slain: [{ groupId: 'group-0001', count: 2 }] })).toBe('The goblins won initiative');
    ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2, fled: true };
    expect(chip({ escaped: ['group-0001'] })).toBe('The goblins won initiative');
  });

  it('keeps every chip in the live region for a screen reader', () => {
    renderWatched(resting());
    const live = screen.getByRole('status');
    const read = [...live.querySelectorAll('li:not([aria-hidden])')].map((c) => c.textContent);
    expect(read).toEqual([
      'The party won initiative',
      '4 damage dealt',
      '3 damage taken',
      '2 hit points healed',
      expect.stringMatching(/ fell$/),
    ]);
    expect(live.querySelector('li[aria-hidden]')).toHaveTextContent('And 3 more.');
  });

  it('shows every chip when they fit', () => {
    box = 8 * LINE;
    renderWatched(resting());
    const live = screen.getByRole('status');
    expect(live.querySelectorAll('.visually-hidden')).toHaveLength(0);
    expect(within(live).queryByText(/^And \d+ more\.$/)).not.toBeInTheDocument();
  });
});

describe('the icon of the result card', () => {
  it('shows footprints for a chase round, the mark of a use for a use, and the battle icon for any other round', () => {
    expect(resultIcon({ commandType: 'evade', digest: { chase: true } })).toBe('footprints');
    expect(resultIcon({ commandType: 'use_feature', digest: { chase: false } })).toBe('hand');
    expect(resultIcon({ commandType: 'resolve_round', digest: { chase: false } })).toBe('battle');
  });
});
