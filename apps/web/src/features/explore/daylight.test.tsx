import type { FeedEntry } from '@bxvtt/shared/protocol';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { refereeApi } from '../referee/testing/helpers';
import { levelLightMark } from './MapChrome';
import { MapStage } from './MapStage';
import { daylightLine } from './useMapAnnouncements';

/** The player's exploring snapshot with the priory's first level lit as `light`, at day or night. */
function lit(light: 'dark' | 'daylight' | 'open_sky', daytime: boolean | null): Snapshot {
  const snapshot = fixtureSnapshot('exploring', 'player');
  const game = snapshot.game;
  if (!game) throw new Error('The fixture has no game.');
  game.view = {
    ...game.view,
    hour: daytime === null ? null : daytime ? 17 : 18,
    daytime,
    explored: game.view.explored.map((level) => ({ ...level, light })),
  };
  return snapshot;
}

describe('the level chip', () => {
  it('names how the level is lit', () => {
    expect(levelLightMark('open_sky', true)).toEqual({ icon: 'sun', label: 'Open sky, day' });
    expect(levelLightMark('open_sky', false)).toEqual({ icon: 'moon', label: 'Open sky, night' });
    expect(levelLightMark('daylight', false)).toEqual({ icon: 'sun', label: 'Daylight' });
    expect(levelLightMark('dark', true)).toBeNull();
    // A stored view with no time of day shows no icon.
    expect(levelLightMark('open_sky', null)).toBeNull();
  });

  it('shows the icon after the level name', () => {
    renderWithTable(<MapStage />, { snapshot: lit('open_sky', true) });
    expect(screen.getByRole('img', { name: 'Open sky, day' })).toBeInTheDocument();
  });
});

describe('the daylight drawing', () => {
  it('draws the shown level in daylight by day under an open sky, and dark at night', () => {
    const day = renderWithTable(<MapStage />, { snapshot: lit('open_sky', true) });
    expect(screen.getByRole('application', { name: /^Dungeon map/ })).toHaveAttribute('data-daylight', 'on');
    day.unmount();
    renderWithTable(<MapStage />, { snapshot: lit('open_sky', false) });
    expect(screen.getByRole('application', { name: /^Dungeon map/ })).not.toHaveAttribute('data-daylight');
  });
});

describe('the darkness around the party', () => {
  const darkness = (container: HTMLElement) => container.querySelector('[data-overlay="darkness"]');

  it('draws no darkness on a level open to the sky by day', () => {
    const { container } = renderWithTable(<MapStage />, { snapshot: lit('open_sky', true) });
    expect(darkness(container)).toBeNull();
  });

  it('draws the darkness on the same level after dusk', () => {
    const { container } = renderWithTable(<MapStage />, { snapshot: lit('open_sky', false) });
    expect(darkness(container)).not.toBeNull();
  });

  it('draws the darkness on a dark level by day', () => {
    const { container } = renderWithTable(<MapStage />, { snapshot: lit('dark', true) });
    expect(darkness(container)).not.toBeNull();
  });

  it('draws the darkness on a daylight level while magical darkness covers the party', () => {
    const snapshot = lit('daylight', true);
    const game = snapshot.game;
    const member = game?.view.party[0];
    if (!game || !member) throw new Error('The fixture has no party.');
    game.view.effects = [{ kind: 'darkness', character_id: member.id, remaining_rounds: 60, in_hand: false }];
    const { container } = renderWithTable(<MapStage />, { snapshot });
    expect(darkness(container)).not.toBeNull();
  });

  it("draws no darkness on the referee's keyed map", async () => {
    const { container } = renderWithTable(<MapStage />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      preferences: { refereeLens: true },
      api: refereeApi(),
    });
    expect(await screen.findByText('Referee map')).toBeInTheDocument();
    expect(darkness(container)).toBeNull();
  });
});

describe('light warnings on a level lit by daylight', () => {
  it('shows no light chip by day under an open sky when nothing burns', () => {
    renderWithTable(<MapStage />, { snapshot: lit('open_sky', true) });
    expect(screen.queryByText('The party has no light.')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Light:/ })).toBeNull();
  });

  it('shows the no-light state again at night', () => {
    renderWithTable(<MapStage />, { snapshot: lit('open_sky', false) });
    expect(screen.getByRole('img', { name: 'Open sky, night' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Light: The party has no light.' })).toBeInTheDocument();
  });

  it('warns on a daylight level while magical darkness covers the party', () => {
    const snapshot = lit('daylight', true);
    const game = snapshot.game;
    const member = game?.view.party[0];
    if (!game || !member) throw new Error('The fixture has no party.');
    game.view.effects = [{ kind: 'darkness', character_id: member.id, remaining_rounds: 60, in_hand: false }];
    renderWithTable(<MapStage />, { snapshot });
    expect(screen.getByRole('button', { name: /^Light:/ })).toBeInTheDocument();
  });
});

describe('the map announcer', () => {
  const entry = (seq: number, code: string): FeedEntry =>
    ({
      kind: 'game',
      seq,
      events: [{ event_type: 'light', code, visibility: 'player', source: 'daylight' }],
    }) as unknown as FeedEntry;

  it('reads the last dawn or dusk in new entries', () => {
    const feed = [entry(1, 'exploration.light.dawn'), entry(2, 'exploration.light.dusk')];
    expect(daylightLine(feed, 0)).toBe('Dusk falls, and the daylight fades.');
    expect(daylightLine(feed, 1)).toBe('Dusk falls, and the daylight fades.');
    expect(daylightLine(feed, 2)).toBeNull();
  });
});
