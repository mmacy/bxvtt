import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { holdPageOpen, setPageCollapsed, usePageCollapsed } from './pageFold';
import { usePreferences } from './preferences';

const full = window.innerWidth;
function resize(width: number) {
  act(() => {
    window.innerWidth = width;
    window.dispatchEvent(new Event('resize'));
  });
}

describe('usePageCollapsed', () => {
  afterEach(() => {
    act(() => setPageCollapsed(true));
    resize(full);
  });

  it('starts folded in a window too narrow for the column and the stage, and leaves the stored choice alone', () => {
    resize(1440);
    const { result } = renderHook(usePageCollapsed);
    expect(result.current).toBe(false);
    resize(700);
    expect(result.current).toBe(true);
    act(() => setPageCollapsed(false));
    expect(result.current).toBe(false);
    act(() => setPageCollapsed(true));
    expect(usePreferences.getState().pageCollapsed).toBe(false);
    resize(1440);
    expect(result.current).toBe(false);
  });

  it.each([1440, 700])('opens for a hold at %i pixels, and folds again after it', (width) => {
    resize(width);
    act(() => setPageCollapsed(true));
    const stored = usePreferences.getState().pageCollapsed;
    const { result } = renderHook(usePageCollapsed);
    let release = () => {};
    act(() => {
      release = holdPageOpen();
    });
    expect(result.current).toBe(false);
    // The reader can fold the column during the hold, and open it again.
    act(() => setPageCollapsed(true));
    expect(result.current).toBe(true);
    act(() => setPageCollapsed(false));
    expect(result.current).toBe(false);
    act(() => release());
    expect(result.current).toBe(true);
    expect(usePreferences.getState().pageCollapsed).toBe(stored);
  });
});
