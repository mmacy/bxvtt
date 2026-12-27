import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBoardRoom } from './boardRoom';

/** The heights that the browser would lay out: the board from 80 to 620, and the sheet from `sheetTop` down. */
let sheetTop = 620;
const observers: (() => void)[] = [];

class FakeObserver {
  constructor(private readonly changed: () => void) {}
  observe(): void {
    observers.push(this.changed);
  }
  disconnect(): void {
    observers.splice(0);
  }
}

beforeEach(() => {
  sheetTop = 620;
  observers.length = 0;
  vi.stubGlobal('ResizeObserver', FakeObserver);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return (this.dataset['part'] === 'sheet' ? { top: sheetTop } : { top: 80, bottom: 620 }) as DOMRect;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
  // The buttons are 164 pixels tall in one column, and 100 in two.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset['layout'] === 'columns' ? 100 : 164;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset['layout'] === 'columns' ? 310 : 340;
  });
});

afterEach(() => vi.restoreAllMocks());

function Room() {
  const board = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const room = useBoardRoom({ compact: true, phone: true, board, sheet, controls });
  return (
    <>
      <div ref={board}>
        <div ref={controls} data-part="controls" style={{ margin: 12 }} />
      </div>
      <section ref={sheet} data-part="sheet" />
      <output>{JSON.stringify(room)}</output>
    </>
  );
}

/** The sheet's top moves, as when it opens. */
function moveSheet(top: number) {
  sheetTop = top;
  act(() => observers.forEach((changed) => changed()));
}

it("keeps the board's buttons above the sheet, in two columns or not at all when there is little room", () => {
  render(<Room />);
  const room = () => JSON.parse(screen.getByRole('status').textContent) as unknown;
  const layout = () => document.querySelector<HTMLElement>('[data-part="controls"]')?.dataset['layout'];
  moveSheet(620);
  expect(room()).toEqual({ covered: 50, coveredBottom: 0 });
  expect(layout()).toBe('column');
  moveSheet(260);
  expect(room()).toEqual({ covered: 80, coveredBottom: 360 });
  expect(layout()).toBe('columns');
  moveSheet(160);
  expect(room()).toEqual({ covered: 0, coveredBottom: 460 });
  expect(layout()).toBe('none');
  moveSheet(620);
  expect(layout()).toBe('column');
});
