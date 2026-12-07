import { beforeEach, describe, expect, it } from 'vitest';
import { useAdventureBook } from './adventureBook';

describe('the adventure module handing focus off', () => {
  beforeEach(() => {
    useAdventureBook.setState({ open: false, handingOff: false });
  });

  it('stops handing off when the module closes or opens again without the drawer closing', () => {
    const book = useAdventureBook.getState();
    book.openInPlay();
    book.closeForHandoff();
    expect(useAdventureBook.getState().handingOff).toBe(true);
    // The play screen went away before the drawer's close ran, and its hold closes the module.
    useAdventureBook.getState().close();
    expect(useAdventureBook.getState().handingOff).toBe(false);

    useAdventureBook.getState().closeForHandoff();
    useAdventureBook.getState().openInPlay();
    expect(useAdventureBook.getState().handingOff).toBe(false);
  });
});
