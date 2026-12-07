import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import bell from '../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import type { Adventure } from './model/adventure';
import { RefereePanel } from './RefereePanel';
import { refereeApi } from './testing/helpers';

let games = 0;

/** The panel for a referee, with the party at `position` on level 1 of The Drowned Bell, as changed by `edit`. */
async function renderStrip(
  options: { position?: [number, number]; edit?: (adventure: Adventure) => void } = {},
) {
  const adventure = structuredClone(bell.payload) as unknown as Adventure;
  options.edit?.(adventure);
  const api = refereeApi();
  api.getAdventureDocument.mockResolvedValue(adventure as unknown as Record<string, unknown>);
  const snapshot = fixtureSnapshot(options.position === undefined ? 'town' : 'exploring', 'referee');
  const game = snapshot.game;
  if (!game?.referee) throw new Error('The snapshot has no referee state.');
  game.session_id = `strip-${(games += 1)}`;
  const location = game.referee.dungeon_state.location;
  if (options.position !== undefined) location.position = options.position;
  const rendered = renderWithTable(<RefereePanel />, { snapshot, api });
  // The strip's first row holds the place and the group of tools, which has the button that centres the map.
  const center = await screen.findByRole('button', { name: 'Center map on party' }).catch(() => null);
  const where = center?.closest<HTMLElement>('[class*="stripMain"]');
  return { ...rendered, where: where ? within(where) : null };
}

/** A second dungeon with one unnamed level, so the adventure has two. */
function addTower(adventure: Adventure) {
  const [priory] = adventure.dungeons;
  const level = priory?.levels[0];
  if (!priory || !level) throw new Error('The sample has no level.');
  adventure.dungeons.push({
    ...structuredClone(priory),
    id: 'tower',
    name: 'The Gull Tower',
    levels: [{ ...structuredClone(level), name: '' }],
  });
}

describe('the status strip', () => {
  it('names the room, with its level under it', async () => {
    const { where } = await renderStrip({ position: [14, 22] });
    expect(where?.getByText('Gatehouse stair')).toBeInTheDocument();
    expect(where?.getByText('The Undercroft')).toBeInTheDocument();
  });

  it('names the level where the party is in no keyed area, and adds no line under it', async () => {
    const { where } = await renderStrip({ position: [0, 0] });
    expect(where?.getByText('The Undercroft')).toBeInTheDocument();
    expect(where?.queryByText('Corridor')).toBeNull();
    expect(where?.queryByText('On the way')).toBeNull();
    expect(await screen.findByText("The party isn't in a keyed area.")).toBeInTheDocument();
  });

  it('calls an unnamed level by its number', async () => {
    const { where } = await renderStrip({
      position: [14, 22],
      edit: (adventure) => {
        const level = adventure.dungeons[0]?.levels[0];
        if (level) level.name = '';
      },
    });
    expect(where?.getByText('Level 1')).toBeInTheDocument();
  });

  it('names the dungeon after the level when the adventure has two', async () => {
    const { where } = await renderStrip({ position: [14, 22], edit: addTower });
    expect(where?.getByText("The Undercroft in the priory on Corvane's Holm")).toBeInTheDocument();
  });

  it('names a level once when it is named the same as its dungeon', async () => {
    const { where } = await renderStrip({
      position: [0, 0],
      edit: (adventure) => {
        addTower(adventure);
        const level = adventure.dungeons[0]?.levels[0];
        if (level) level.name = "The priory on Corvane's Holm";
      },
    });
    expect(where?.getByText("The priory on Corvane's Holm")).toBeInTheDocument();
  });

  it('adds no sentence in town', async () => {
    await renderStrip();
    expect(screen.queryByText(/The party is in town/)).toBeNull();
    expect(screen.getByText('In town')).toBeInTheDocument();
  });
});
