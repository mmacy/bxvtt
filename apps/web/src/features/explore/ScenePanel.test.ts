import { emptyContext, extendContextWithCatalog } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { arrivalAnnouncement, enteredText, thingsHere } from './ScenePanel';
import { treasureMoreLabel, treasureTrapBadge } from './SceneThings';

describe('enteredText', () => {
  it('announces a new area in the feed’s words, with its article', () => {
    const ctx = extendContextWithCatalog(emptyContext(), { areas: [{ id: 'kitchen', name: 'Kitchen' }] });
    const here = { dungeonId: 'priory', levelNumber: 1 };
    expect(enteredText('kitchen', here, ctx)).toBe('The party enters the kitchen.');
  });
});

describe('arrivalAnnouncement', () => {
  const places = [
    { name: 'The Old Saltworks', text: 'A square adit is cut into the cliff.\n\nThe timber is bleached.' },
    { name: 'The Brine Galleries', text: 'The gallery runs straight back.' },
  ];

  it('speaks each place’s name before its text when the sheet shows two places (A-01)', () => {
    expect(
      arrivalAnnouncement({
        arrivalLines: ['The party enters the Old Saltworks, level 1.'],
        roomLine: null,
        places,
        roomText: '',
      }),
    ).toBe(
      'The party enters the Old Saltworks, level 1. The Old Saltworks. A square adit is cut into the cliff. The timber is bleached. The Brine Galleries. The gallery runs straight back.',
    );
  });

  it('speaks no name with one place’s text, because the line names it, and adds the room it landed in (A-02)', () => {
    expect(
      arrivalAnnouncement({
        arrivalLines: ['The party descends to level 2 of the Old Saltworks.'],
        roomLine: 'The party enters the stair foot.',
        places: [places[1] ?? { name: '', text: '' }],
        roomText: 'Water drips.',
      }),
    ).toBe(
      'The party descends to level 2 of the Old Saltworks. The gallery runs straight back. The party enters the stair foot. Water drips.',
    );
  });

  it('speaks no name over the dungeon’s text alone, even though the sheet heads it (A-01)', () => {
    expect(
      arrivalAnnouncement({
        arrivalLines: ['The party enters the Old Saltworks.'],
        roomLine: null,
        places: [places[0] ?? { name: '', text: '' }],
        roomText: '',
      }),
    ).toBe(
      'The party enters the Old Saltworks. A square adit is cut into the cliff. The timber is bleached.',
    );
  });

  it('speaks the line alone on a return (A-04)', () => {
    expect(
      arrivalAnnouncement({
        arrivalLines: [],
        roomLine: 'The party enters the gallery mouth.',
        places: [],
        roomText: '',
      }),
    ).toBe('The party enters the gallery mouth.');
  });
});

describe('scene helpers', () => {
  it('counts what is here on the folded bar', () => {
    expect(thingsHere(1)).toBe('1 thing here');
    expect(thingsHere(3)).toBe('3 things here');
  });

  it('marks a found treasure trap as a warning, and a spent one as neutral', () => {
    expect(treasureTrapBadge('found')).toEqual({ label: 'Trapped', tone: 'warning', icon: 'trap' });
    expect(treasureTrapBadge('sprung')).toEqual({ label: 'Trap sprung', tone: 'neutral' });
    expect(treasureTrapBadge('removed')).toEqual({ label: 'Trap disarmed', tone: 'neutral' });
  });

  it('gives each treasure’s More menu a distinct name when several lie here', () => {
    const casket = {
      id: 'casket',
      description: 'A casket of silver and crystal, its lid inlaid with pearl.',
    };
    expect(treasureMoreLabel(casket, 1)).toBe('More for this treasure');
    expect(treasureMoreLabel(casket, 2)).toBe('More for A casket of silver and crystal, its lid…');
    expect(treasureMoreLabel({ id: 'hoard', description: '' }, 1)).toBe('More for this treasure');
    expect(treasureMoreLabel({ id: 'hoard', description: '' }, 2, new Map([['hoard', 2]]))).toBe(
      'More for treasure 2',
    );
  });
});
