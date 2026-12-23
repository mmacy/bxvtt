import { describe, expect, it } from 'vitest';
import { assertNoRefereeData, RefereeDataError } from './referee-data';

describe('assertNoRefereeData', () => {
  it.each([
    ['a referee state', { game: { referee: { view: {} } } }, 'game.referee'],
    ['the unread flag, whatever it says', { game: { started_unread: false } }, 'game.started_unread'],
    ['counts of referee text', { items: [{ referee_text: { rooms: 3 } }] }, 'items.0.referee_text'],
    ['a stocking', { stocking: { levels: [] } }, 'stocking'],
    ['the engine’s message', { engine_detail: 'The vault has no door.' }, 'engine_detail'],
    ['a referee event', { events: [{ visibility: 'referee' }] }, 'events.0.visibility'],
    ['a feed entry for referees', { entry: { visibility: 'referees' } }, 'entry.visibility'],
    ['a referee command', { commands: [{ kind: 'play' }, { kind: 'referee' }] }, 'commands.1.kind'],
    ['an adventure document', { dungeons: [{ referee_notes: '' }] }, 'dungeons.0.referee_notes'],
  ])('finds %s', (_what, value, path) => {
    expect(() => assertNoRefereeData(value)).toThrow(new RefereeDataError(path));
  });

  it('passes what a player receives, and reads fields, not text', () => {
    assertNoRefereeData({
      game: { referee: null, commands: [{ kind: 'play' }], ruleset: { companion_control: 'referee' } },
      feed: {
        entries: [{ kind: 'chat', visibility: 'users', text: 'Is the referee here? "referee_notes"' }],
      },
      notes: { party: { kind: 'party' }, referee: null },
      // An author may give a dungeon any ID.
      travel_turns: { referee: 3, stocking: 1 },
    });
    assertNoRefereeData(null);
    assertNoRefereeData('referee');
  });
});
