import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusWhenSettled } from './focusAfter';

/** Two buttons on the page: the one focus moves to, and the one a closing dialog gives focus back to. */
function buttons(): { target: HTMLButtonElement; opener: HTMLButtonElement } {
  const target = document.createElement('button');
  const opener = document.createElement('button');
  document.body.append(target, opener);
  return { target, opener };
}

describe('focusWhenSettled', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'performance'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('takes focus back from a dialog that returns focus to its opener after the move', () => {
    const { target, opener } = buttons();
    focusWhenSettled(() => target);
    vi.advanceTimersByTime(20);
    expect(document.activeElement).toBe(target);

    // The dialog's late return of focus to the control that opened it.
    opener.focus();
    vi.advanceTimersByTime(20);
    expect(document.activeElement).toBe(target);
  });

  it('leaves focus where the person moves it', () => {
    const { target, opener } = buttons();
    focusWhenSettled(() => target);
    vi.advanceTimersByTime(20);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    opener.focus();
    vi.advanceTimersByTime(20);
    expect(document.activeElement).toBe(opener);
  });

  it('stops holding focus after a moment', () => {
    const { target, opener } = buttons();
    focusWhenSettled(() => target);
    vi.advanceTimersByTime(1100);

    opener.focus();
    vi.advanceTimersByTime(20);
    expect(document.activeElement).toBe(opener);
  });
});
