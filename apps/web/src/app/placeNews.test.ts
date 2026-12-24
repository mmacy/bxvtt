import { beforeEach, describe, expect, it } from 'vitest';
import { placeNews } from './here';
import { usePlaceNews } from './placeNews';

const HALL = { place: 'priory:1:hall', text: 'A bare hall.', things: { chest: 'A shut chest.' }, uses: {} };
const CELL = { place: 'priory:1:cell', text: 'A cell.', things: {}, uses: {} };

describe('placeNews', () => {
  it('names the texts that differ and the things that are new, and nothing for a thing that has gone', () => {
    expect(placeNews(HALL, HALL)).toBeNull();
    expect(placeNews(HALL, { ...HALL, things: {} })).toBeNull();
    expect(
      placeNews(HALL, { ...HALL, text: 'A wet hall.', things: { chest: 'An open chest.', key: 'A key.' } }),
    ).toEqual({ place: HALL.place, text: true, changed: ['chest'], added: ['key'], uses: [] });
  });

  it('names a use that a thing gains, by its handle, and nothing for one that goes or that a new thing has', () => {
    const before = { ...HALL, uses: { chest: ['use:ask', 'use:pay'] } };
    expect(placeNews(before, { ...HALL, uses: { chest: ['use:ask', 'use:board'] } })).toMatchObject({
      changed: [],
      added: [],
      uses: ['use:board'],
    });
    expect(placeNews(before, { ...HALL, uses: { chest: ['use:ask'] } })).toBeNull();
    const more = {
      things: { ...HALL.things, bell: 'A bell.' },
      uses: { ...before.uses, bell: ['use:ring'] },
    };
    expect(placeNews(before, { ...before, ...more })).toMatchObject({ added: ['bell'], uses: [] });
  });
});

describe('usePlaceNews', () => {
  const { observe, clear } = usePlaceNews.getState();
  const news = () => usePlaceNews.getState().news;
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clear();
  });

  it('marks a change since the last visit until the reader clears it, and marks nothing on a first visit', () => {
    observe('tbl', 'ses', HALL);
    expect(news()).toBeNull();
    observe('tbl', 'ses', CELL);
    observe('tbl', 'ses', { ...HALL, text: 'A wet hall.' });
    expect(news()).toMatchObject({ place: HALL.place, text: true });
    // Another view with the same text leaves the mark on.
    observe('tbl', 'ses', { ...HALL, text: 'A wet hall.' });
    expect(news()).not.toBeNull();
    clear();
    observe('tbl', 'ses', { ...HALL, text: 'A wet hall.' });
    expect(news()).toBeNull();
  });

  it('starts again with another game, and never stores the words of the adventure', () => {
    observe('tbl', 'ses', HALL);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('bare hall');
    observe('tbl', 'other', { ...HALL, text: 'Another hall.' });
    expect(news()).toBeNull();
  });
});
