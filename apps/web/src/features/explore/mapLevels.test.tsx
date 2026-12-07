import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { exploredLevel } from '@/app/testing/views';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { refereeApi } from '../referee/testing/helpers';
import { LevelChip, LevelSwitcher } from './MapChrome';
import type { LevelNames } from './levelNames';
import { MapStage } from './MapStage';

/**
 * The exploring fixture, with the party on the priory's first level named "The Cloister", the priory's unnamed
 * second level and a named level of a second dungeon on its map.
 */
function twoDungeons(role: 'player' | 'referee' = 'player'): Snapshot {
  const snapshot = fixtureSnapshot('exploring', role);
  const view = snapshot.game?.view;
  if (!view) throw new Error('The fixture has no game.');
  const first = view.explored[0];
  if (!first) throw new Error('The fixture has no level.');
  first.name = 'The Cloister';
  view.explored.push(exploredLevel({ dungeon_id: 'priory', level_number: 2 }));
  view.explored.push(exploredLevel({ dungeon_id: 'gull_tower', level_number: 1, name: 'Upper Deck' }));
  view.dungeons = [
    { id: 'priory', name: "The priory on Corvane's Holm", description: '' },
    { id: 'gull_tower', name: 'The Gull Tower', description: '' },
  ];
  return snapshot;
}

describe('the level switcher and the off-level banner', () => {
  it('names the level on the button and groups the menu by dungeon, with a named level’s number muted', async () => {
    const { user } = renderWithTable(<MapStage />, { snapshot: twoDungeons() });
    const button = screen.getByRole('button', { name: "The Cloister in the priory on Corvane's Holm" });
    await user.click(button);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText("The priory on Corvane's Holm")).toBeInTheDocument();
    expect(within(menu).getByText('The Gull Tower')).toBeInTheDocument();
    expect(
      within(menu).getByRole('menuitemcheckbox', { name: 'The Cloister (party), Level 1' }),
    ).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemcheckbox', { name: 'Level 2' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemcheckbox', { name: 'Upper Deck, Level 1' })).toBeInTheDocument();
  });

  it('names the party’s level as written in the banner, and the party’s dungeon from another one', async () => {
    const { user } = renderWithTable(<MapStage />, { snapshot: twoDungeons() });
    await user.click(screen.getByRole('button', { name: /^The Cloister/ }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Level 2' }));
    expect(await screen.findByText('The party is on another level, the Cloister.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: "Level 2 in the priory on Corvane's Holm" }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /^Upper Deck/ }));
    expect(
      await screen.findByText("The party is in another dungeon, the priory on Corvane's Holm."),
    ).toBeInTheDocument();
  });

  it('shows no dungeon on the button while the party knows one dungeon', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const level = snapshot.game?.view.explored[0];
    if (!level) throw new Error('The fixture has no level.');
    level.name = 'The Cloister';
    renderWithTable(<MapStage />, { snapshot });
    expect(screen.getByText('The Cloister')).toBeInTheDocument();
  });

  it('marks the levels the party hasn’t reached for a referee with the lens on', async () => {
    const { user } = renderWithTable(<MapStage />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      preferences: { refereeLens: true },
      api: refereeApi(),
    });
    await screen.findByText('Referee map');
    // The referee's map names each level of The Drowned Bell as the adventure writes it.
    await user.click(await screen.findByRole('button', { name: 'The Undercroft' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('img', { name: 'Unvisited' })).toHaveLength(2);
    expect(
      within(menu).getByRole('menuitemcheckbox', { name: 'The Undercroft (party), Level 1' }),
    ).toBeInTheDocument();
  });

  it('shows no Unvisited mark to a referee with the lens off', async () => {
    const { user } = renderWithTable(<MapStage />, {
      snapshot: twoDungeons('referee'),
      preferences: { refereeLens: false },
      api: refereeApi(),
    });
    await user.click(screen.getByRole('button', { name: /^The Cloister/ }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('img', { name: 'Unvisited' })).toBeNull();
  });
});

describe('the ping announcement', () => {
  it('names the other dungeon of a ping there', async () => {
    const snapshot = twoDungeons();
    const { store } = renderWithTable(<MapStage />, { snapshot });
    const other = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
    if (!other) throw new Error('No other member.');
    act(() => {
      store.getState().receive({
        type: 'ping',
        dungeon_id: 'gull_tower',
        level_number: 1,
        x: 2.5,
        y: 2.5,
        user_id: other.user_id,
        at: '2026-11-22T05:18:30Z',
      });
    });
    expect(
      await screen.findByText(`${other.name} pinged the map in another dungeon, the Gull Tower.`),
    ).toBeInTheDocument();
  });
});

describe('a level label that the toolbar cuts off', () => {
  const names: LevelNames = {
    levels: new Map([['priory:2', 'Sunken chapter house']]),
    dungeons: { priory: "The priory on Corvane's Holm", tower: 'The Gull Tower' },
    qualify: true,
  };
  const levels = [
    { key: 'priory:2', dungeonId: 'priory', levelNumber: 2, partyHere: true },
    { key: 'tower:1', dungeonId: 'tower', levelNumber: 1, partyHere: false },
  ];
  const full = "Sunken chapter house in the priory on Corvane's Holm";

  /** Makes every element report a text wider than its box, as a cut-off label does. */
  function cutEverything() {
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(300);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(100);
  }

  afterEach(() => vi.restoreAllMocks());

  it('says what the switcher does while its whole label shows', async () => {
    const user = userEvent.setup();
    render(<LevelSwitcher levels={levels} viewedKey="priory:2" names={names} onSelect={() => {}} />);
    const button = screen.getByRole('button', { name: full });
    expect(button).toHaveAccessibleDescription('Choose which level the map shows');
    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Choose which level the map shows');
  });

  it('shows the whole label as the tooltip while the label is cut off, and keeps it as the name', async () => {
    cutEverything();
    const user = userEvent.setup();
    render(<LevelSwitcher levels={levels} viewedKey="priory:2" names={names} onSelect={() => {}} />);
    const button = screen.getByRole('button', { name: full });
    expect(button).not.toHaveAccessibleDescription();
    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(full);
  });

  it('shows the chip’s whole label on hover only while it is cut off', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<LevelChip label={full} light={null} />);
    await user.hover(screen.getByText(full));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(screen.queryByRole('tooltip')).toBeNull();
    unmount();

    cutEverything();
    render(<LevelChip label={full} light={null} />);
    await user.hover(screen.getByText(full));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(full);
  });
});
