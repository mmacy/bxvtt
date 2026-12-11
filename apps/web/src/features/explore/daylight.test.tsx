import type { FeedEntry } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useCombatStage } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { refereeApi } from '../referee/testing/helpers';
import { resetDaytimes } from '../table/clock';
import { levelLightMark } from './MapChrome';
import { MapStage } from './MapStage';
import { daylightLine } from './useMapAnnouncements';

/** The exploring snapshot with the priory's first level lit as `light`, at day or night. */
function lit(
  light: 'dark' | 'daylight' | 'open_sky',
  daytime: boolean | null,
  role: 'player' | 'referee' = 'player',
): Snapshot {
  const snapshot = fixtureSnapshot('exploring', role);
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

  it('draws the darkness on a level whose light the client does not know', () => {
    const snapshot = lit('open_sky', true);
    // A light value from a newer engine reads as dark.
    for (const level of snapshot.game?.view.explored ?? []) Object.assign(level, { light: 'moonlit' });
    const { container } = renderWithTable(<MapStage />, { snapshot });
    expect(darkness(container)).not.toBeNull();
  });

  it('draws the darkness under an open sky on a view with no time of day, and none on a daylight level', () => {
    const open = renderWithTable(<MapStage />, { snapshot: lit('open_sky', null) });
    expect(darkness(open.container)).not.toBeNull();
    open.unmount();
    const daylight = renderWithTable(<MapStage />, { snapshot: lit('daylight', null) });
    expect(darkness(daylight.container)).toBeNull();
  });

  it('draws the referee’s player view with the lens off as the player sees it', () => {
    const day = renderWithTable(<MapStage />, {
      snapshot: lit('open_sky', true, 'referee'),
      preferences: { refereeLens: false },
    });
    expect(screen.getByText('Player view')).toBeInTheDocument();
    expect(darkness(day.container)).toBeNull();
    day.unmount();
    const night = renderWithTable(<MapStage />, {
      snapshot: lit('open_sky', false, 'referee'),
      preferences: { refereeLens: false },
    });
    expect(darkness(night.container)).not.toBeNull();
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

describe('the darkness at dusk and dawn', () => {
  const darkness = (container: HTMLElement) => container.querySelector('[data-overlay="darkness"]');
  /** Moves the open map's game to the view of `next`. */
  const moveTo = (store: { setState: (state: { game: Snapshot['game'] }) => void }, next: Snapshot) =>
    act(() => store.setState({ game: next.game }));

  afterEach(() => {
    act(() => useCombatStage.getState().setPlaying(false));
    resetDaytimes();
  });

  it('fades the darkness in when dusk comes while the map is open', () => {
    const { container, store } = renderWithTable(<MapStage />, { snapshot: lit('open_sky', true) });
    expect(darkness(container)).toBeNull();
    moveTo(store, lit('open_sky', false));
    expect(darkness(container)?.className).toMatch(/darknessIn/);
  });

  it('fades the darkness out at dawn and removes it when the fade ends', () => {
    const { container, store } = renderWithTable(<MapStage />, { snapshot: lit('open_sky', false) });
    expect(darkness(container)).not.toBeNull();
    moveTo(store, lit('open_sky', true));
    const fading = darkness(container);
    expect(fading?.className).toMatch(/darknessOut/);
    if (!fading) throw new Error('The darkness left before its fade.');
    // jsdom has no AnimationEvent, so React listens for the prefixed name a browser without it would send.
    fireEvent(fading, new Event('webkitAnimationEnd', { bubbles: true }));
    expect(darkness(container)).toBeNull();
  });

  it('removes the darkness at once at dawn under reduced motion', () => {
    const { container, store } = renderWithTable(<MapStage />, {
      snapshot: lit('open_sky', false),
      preferences: { motion: 'reduce' },
    });
    expect(darkness(container)).not.toBeNull();
    moveTo(store, lit('open_sky', true));
    expect(darkness(container)).toBeNull();
  });

  it('keeps the map lit until the playback of a battle round reaches dusk', () => {
    /** The game at `hour`, with the clock counted from a 17:00 start. */
    const at = (hour: 17 | 18) => {
      const snapshot = lit('open_sky', hour === 17);
      const game = snapshot.game;
      if (!game) throw new Error('The fixture has no game.');
      game.start_hour = 17;
      game.view = { ...game.view, clock_rounds: (hour - 17) * 360, hour };
      return snapshot;
    };
    const { container, store } = renderWithTable(<MapStage />, { snapshot: at(17) });
    expect(darkness(container)).toBeNull();
    // A round that ends after dusk resolves, and its playback starts at 17:00.
    act(() => {
      useCombatStage.getState().setPlaying(true);
      useCombatStage.getState().setMoment({ round: 1, clockRounds: 0 });
      store.setState({ game: at(18).game });
    });
    expect(darkness(container)).toBeNull();
    // The light chip and the level's sun wait for the playback too.
    expect(screen.queryByRole('button', { name: /^Light:/ })).toBeNull();
    expect(screen.getByRole('img', { name: 'Open sky, day' })).toBeInTheDocument();
    // The playback reaches the end of the round.
    act(() => useCombatStage.getState().setMoment({ round: 1, clockRounds: 360 }));
    expect(darkness(container)).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Light: The party has no light.' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Open sky, night' })).toBeInTheDocument();
  });

  it('announces dusk when the playback of a battle round reaches it, not when the round resolves (166)', () => {
    const at = (hour: 17 | 18) => {
      const snapshot = lit('open_sky', hour === 17);
      const game = snapshot.game;
      if (!game) throw new Error('The fixture has no game.');
      game.start_hour = 17;
      game.view = { ...game.view, clock_rounds: (hour - 17) * 360, hour };
      return snapshot;
    };
    const { container, store } = renderWithTable(<MapStage />, { snapshot: at(17) });
    const spoken = () =>
      [...container.ownerDocument.querySelectorAll('[aria-live="polite"]')]
        .map((r) => r.textContent)
        .join('\n');
    const lastSeq = store.getState().feed.at(-1)?.seq ?? 0;
    const dusk = {
      kind: 'game',
      seq: lastSeq + 1,
      events: [
        { event_type: 'light', code: 'exploration.light.dusk', visibility: 'player', source: 'daylight' },
      ],
    } as unknown as FeedEntry;
    // The round's entry arrives, and its playback starts at 17:00.
    act(() => {
      useCombatStage.getState().setPlaying(true);
      useCombatStage.getState().setMoment({ round: 1, clockRounds: 0 });
      store.setState({ feed: [...store.getState().feed, dusk] });
      store.setState({ game: at(18).game });
    });
    expect(spoken()).not.toMatch(/Dusk falls/);
    // The playback reaches the end of the round.
    act(() => useCombatStage.getState().setMoment({ round: 1, clockRounds: 360 }));
    expect(spoken()).toMatch(/Dusk falls, and the daylight fades\./);
  });

  it('announces dusk at once when no battle plays back', () => {
    const { container, store } = renderWithTable(<MapStage />, { snapshot: lit('open_sky', true) });
    const spoken = () =>
      [...container.ownerDocument.querySelectorAll('[aria-live="polite"]')]
        .map((r) => r.textContent)
        .join('\n');
    const lastSeq = store.getState().feed.at(-1)?.seq ?? 0;
    const dusk = {
      kind: 'game',
      seq: lastSeq + 1,
      events: [
        { event_type: 'light', code: 'exploration.light.dusk', visibility: 'player', source: 'daylight' },
      ],
    } as unknown as FeedEntry;
    act(() => {
      store.setState({ feed: [...store.getState().feed, dusk] });
      store.setState({ game: lit('open_sky', false).game });
    });
    expect(spoken()).toMatch(/Dusk falls, and the daylight fades\./);
  });
});
