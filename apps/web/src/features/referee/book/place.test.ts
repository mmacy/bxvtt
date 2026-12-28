import { beforeEach, describe, expect, it } from 'vitest';
import { reduceHistory } from './history';
import { placeKey, readPlace, writePlace } from './place';

describe('the stored place', () => {
  beforeEach(() => localStorage.clear());

  it('reopens where the referee left this adventure at this table', () => {
    writePlace('user-1', 'table-1', { adventure: 'bell', page: 'level:priory:2', scroll: 412.6 });
    expect(readPlace('user-1', 'table-1', 'bell')).toEqual({
      adventure: 'bell',
      page: 'level:priory:2',
      scroll: 413,
    });
  });

  it('forgets the place for another adventure, another table, or another user', () => {
    writePlace('user-1', 'table-1', { adventure: 'bell', page: 'town', scroll: 0 });
    expect(readPlace('user-1', 'table-1', 'saltworks')).toBeNull();
    expect(readPlace('user-1', 'table-2', 'bell')).toBeNull();
    expect(readPlace('user-2', 'table-1', 'bell')).toBeNull();
  });

  it('ignores a stored value of the wrong shape', () => {
    localStorage.setItem(
      'bxvtt.adventureModule.place.user-1.table-1',
      JSON.stringify({ adventure: 'bell', page: 3 }),
    );
    expect(readPlace('user-1', 'table-1', 'bell')).toBeNull();
  });
});

describe('reduceHistory', () => {
  const start = { stack: [{ page: 'overview' }], index: 0 };

  it('goes back and forward through the pages opened', () => {
    let state = reduceHistory(start, { type: 'go', place: { page: 'town' } });
    state = reduceHistory(state, { type: 'go', place: { page: 'roster', entry: 'roster:gashnak' } });
    state = reduceHistory(state, { type: 'back' });
    expect(state.stack[state.index]).toEqual({ page: 'town' });
    state = reduceHistory(state, { type: 'forward' });
    expect(state.stack[state.index]).toEqual({ page: 'roster', entry: 'roster:gashnak' });
  });

  it('drops the forward pages when a new page opens after going back', () => {
    let state = reduceHistory(start, { type: 'go', place: { page: 'town' } });
    state = reduceHistory(state, { type: 'back' });
    state = reduceHistory(state, { type: 'go', place: { page: 'roster' } });
    expect(state.stack).toEqual([{ page: 'overview' }, { page: 'roster' }]);
  });

  it('adds no step for the place already open, and stops at each end', () => {
    expect(reduceHistory(start, { type: 'go', place: { page: 'overview' } })).toBe(start);
    expect(reduceHistory(start, { type: 'back' })).toBe(start);
    expect(reduceHistory(start, { type: 'forward' })).toBe(start);
  });

  it('keeps the places of two restored games with no adventure ID apart, whatever their titles', () => {
    const game = { adventure_id: null, adventure_name: 'Across the Marsh' };
    const first = placeKey({ ...game, session_id: 'ses_1' }) ?? '';
    writePlace('user-1', 'table-1', { adventure: first, page: 'town', scroll: 0 });
    expect(readPlace('user-1', 'table-1', first)?.page).toBe('town');
    expect(readPlace('user-1', 'table-1', placeKey({ ...game, session_id: 'ses_2' }) ?? '')).toBeNull();
    expect(placeKey({ ...game, adventure_id: 'adv_1', session_id: 'ses_2' })).toBe('adv_1');
  });
});
