import type { AreaGroupView } from '@bxvtt/shared/bxapi';
import type { GameState } from '@bxvtt/shared/protocol';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePlaceNews } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { RoomBlock } from './RoomBlock';
import { ThingsMenu } from './ThingsMenu';

const group = (label: string, count: number, stance: AreaGroupView['stance']): AreaGroupView => ({
  label,
  label_plural: `${label}s`,
  family_id: label,
  categories: [],
  intro: '',
  count,
  stance,
});

/** The party in its room, with the groups that it left there. */
function roomWith(groups: AreaGroupView[], groups_description = '') {
  const snapshot = fixtureSnapshot('exploring', 'player');
  const game = snapshot.game as GameState;
  const [x, y] = game.view.location.position ?? [];
  const area = game.view.explored
    .flatMap((level) => level.areas)
    .find(({ cells }) => cells.some((cell) => cell[0] === x && cell[1] === y));
  if (area === undefined) throw new Error('The party is in no room.');
  Object.assign(area, { groups, groups_description });
  game.commands.push({ ...(game.commands[0] as object), command_type: 'approach' } as never);
  return { snapshot, game };
}

describe('the calm groups in a room', () => {
  beforeEach(() => {
    localStorage.clear();
    usePlaceNews.getState().clear();
  });

  it('come before the things, with the author’s line, the moods, and one Approach', async () => {
    const { snapshot, game } = roomWith(
      [group('groom', 1, 'friendly'), group('keeper', 3, 'indifferent')],
      'A groom combs a mule.',
    );
    snapshot.table.settings = { ...snapshot.table.settings, party_control: 'anyone' };
    const { user, api } = renderWithTable(<RoomBlock />, { snapshot });
    const rows = within(screen.getByRole('list', { name: 'Things here' })).getAllByRole('listitem');
    expect(rows.slice(0, 4).map((row) => row.textContent)).toEqual([
      'A groom combs a mule.',
      expect.stringMatching(/GroomFriendly$/),
      expect.stringMatching(/Keepers×3Indifferent$/),
      'Approach',
    ]);
    await user.click(screen.getByRole('button', { name: 'Approach' }));
    expect(api.sendCommand.mock.calls[0]?.slice(1, 3)).toEqual([{ command_type: 'approach' }, game.revision]);
  });

  it('have no button while the view lists none, or while bxapi takes no Approach', () => {
    const { unmount } = renderWithTable(<RoomBlock />, { snapshot: roomWith([]).snapshot });
    expect(screen.queryByRole('button', { name: 'Approach' })).toBeNull();
    unmount();
    const { snapshot, game } = roomWith([group('keeper', 3, 'friendly')]);
    game.commands = game.commands.filter((each) => each.command_type !== 'approach');
    renderWithTable(<RoomBlock />, { snapshot });
    expect(screen.getByText('Keepers')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approach' })).toBeNull();
  });
});

describe('the menu of the things beside calm creatures', () => {
  const slate = (code?: string) => ({
    id: 'feature:slate',
    kind: 'custom',
    description: 'A slate has the tolls in chalk.',
    uses: [
      {
        id: 'use:read',
        label: 'Read the slate',
        rejections: code === undefined ? [] : [{ code, params: {} }],
        member_rejections: {},
        price: null,
      },
    ],
  });

  it.each([
    ['is there beside calm ones', undefined, true],
    ['isn’t there beside others', 'exploration.feature.not_calm', false],
  ])('%s', async (_name, code, offered) => {
    const { snapshot, game } = roomWith([]);
    const [level] = game.view.explored;
    const area = level?.areas.find((each) => each.groups.length === 0 && each.groups_description === '');
    if (level === undefined || area === undefined) throw new Error('No room.');
    Object.assign(level, {
      features: [
        { ...slate(code), position: game.view.location.position, area_id: area.id, emptied: false },
        {
          ...slate(),
          id: 'feature:heron',
          uses: [],
          position: game.view.location.position,
          area_id: area.id,
          emptied: false,
        },
      ],
    });
    const { user } = renderWithTable(<ThingsMenu />, { snapshot });
    // The number is the room's, as on the folded card, so a thing with no use counts too.
    const button = screen.queryByRole('button', { name: '2 things here' });
    expect(button !== null).toBe(offered);
    if (button === null) return;
    await user.click(button);
    expect(await screen.findByRole('menuitem', { name: 'Read the slate' })).toBeInTheDocument();
  });
});
