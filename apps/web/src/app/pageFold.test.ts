import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setPageCollapsed, usePageCollapsed } from './pageFold';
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
});
