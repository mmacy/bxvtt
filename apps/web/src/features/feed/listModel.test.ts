import { beforeEach, describe, expect, it } from 'vitest';
import { ListModel } from './listModel';

describe('what the story follows', () => {
  let model: ListModel;
  /** A scroll or a resize that leaves the viewport here, and whether the list takes it back to the bottom. */
  const moveTo = (scrollTop: number, atBottom = false, height = '1300 300') => {
    const back = model.moved(scrollTop, atBottom, height);
    model.setViewport(scrollTop, 300, atBottom || back);
    return back;
  };
  beforeEach(() => {
    model = new ListModel();
    model.arrive(1, false);
    model.placedAt(1000, '1300 300');
    moveTo(1000, true);
  });

  it('stays at the newest line when something opens under the story', () => {
    // The list got shorter, so the same place is no longer the bottom.
    expect(moveTo(1000)).toBe(true);
    expect(model.atBottom).toBe(true);
  });

  it('stays there when the rows of an act that still plays get shorter and longer again', () => {
    expect(moveTo(900, false, '1500 300')).toBe(true);
    expect(model.hold).toBeNull();
  });

  it('holds still for a reader who scrolled back, whoever acts, until they come back down', () => {
    expect(moveTo(700)).toBe(false);
    model.arrive(2, false);
    model.arrive(3, true);
    expect(model.atBottom).toBe(false);
    expect(moveTo(800)).toBe(false);
    model.arrive(4, true);
    expect(model.atBottom).toBe(false);
    moveTo(1100, true);
    model.arrive(5, false);
    expect(model.atBottom).toBe(true);
  });

  it('goes on after Tab passed through it', () => {
    model.focusIn('entry-1');
    expect(moveTo(400)).toBe(false);
    // Nothing moves while the person is there and nothing happens.
    expect(model.atBottom).toBe(false);
    model.focusSettled();
    model.focusOut();
    model.arrive(2, false);
    expect(model.atBottom).toBe(true);
  });

  it('leaves the unread divider for the reader’s own act, and not for a friend’s', () => {
    model.stopAtDivider();
    model.placedAt(200, '1300 300');
    moveTo(200);
    model.arrive(2, false);
    expect(model.atBottom).toBe(false);
    model.arrive(3, true);
    expect(model.atBottom).toBe(true);
  });
});
