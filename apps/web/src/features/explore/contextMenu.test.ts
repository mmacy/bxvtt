import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it, vi } from 'vitest';
import { partyHere } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import type { LevelMap } from '@/map';
import type { ActionContext } from './actions';
import { entryLabel } from './actions';
import { mapMenuEntries } from './contextMenu';

/** The labels of the menu on the cell to the north of the party, with an edge of `kind` between them. */
function menuNorth(kind: 'wall' | 'open'): string[] {
  const view = fixtureSnapshot('exploring', 'player').game?.view;
  const position = view?.location.position;
  if (!view || !position) throw new Error('The fixture needs a party on a level.');
  const [x, y] = position;
  if (x === undefined || y === undefined) throw new Error('The fixture needs a position.');
  const side = `${x},${y}:north`;
  for (const level of view.explored)
    level.edges[side] = { kind, door_open: null, door_wedged: null } as (typeof level.edges)[string];
  const actions: ActionContext = {
    view,
    here: partyHere(view),
    can: () => true,
    permission: () => ({ allowed: true, reason: null }) as ReturnType<ActionContext['permission']>,
    run: vi.fn(),
    text: emptyContext(),
  };

  const entries = mapMenuEntries({
    target: null,
    world: { x: x + 0.5, y: y - 0.5 },
    map: { key: 'level', party: { x, y } } as unknown as LevelMap,
    actions,
    doors: {},
    tools: { ping: vi.fn(), pin: vi.fn(), measureFrom: vi.fn(), move: vi.fn() },
    referee: { enabled: false, can: () => false, send: vi.fn() },
  });
  return entries.map(entryLabel);
}

describe('the map menu on a cell beside the party', () => {
  it('offers a step where the way is open, and none through a wall', () => {
    expect(menuNorth('open')).toContain('Step north');
    expect(menuNorth('wall').join(' ')).not.toContain('Step');
  });
});
