import type { PlayerView } from '@bxvtt/shared/protocol';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { distanceLine, groupStateText, resetLaneRows, useLaneRows } from './lane';
import { resetCombatMemory } from './memory';
import type { TrackGroup, TrackState } from './playback';

function group(id: string, patch: Partial<TrackGroup>): TrackGroup {
  return {
    id,
    label: 'goblin',
    labelPlural: 'goblins',
    distance: 30,
    count: 2,
    fled: false,
    fleeing: false,
    conditions: {},
    categories: [],
    frontRank: [],
    memberIds: null,
    ...patch,
  };
}

function track(groups: TrackGroup[], advance = 0): TrackState {
  return {
    members: {
      'character-0001': {
        id: 'character-0001',
        name: 'Flarg',
        classId: 'fighter',
        advance,
        hp: 8,
        maxHp: 8,
        conditions: [],
        down: false,
      },
    },
    memberOrder: ['character-0001'],
    groups: Object.fromEntries(groups.map((g) => [g.id, g])),
    groupOrder: groups.map((g) => g.id),
  };
}

describe("the collapsed board's distance line", () => {
  it('says how far each group stands from the foremost member, or that it is in melee', () => {
    const skeletons = group('group-0001', {
      label: 'skeleton',
      labelPlural: 'skeletons',
      count: 4,
      distance: 30,
    });
    const goblins = group('group-0002', { distance: 25, frontRank: ['character-0001'] });
    expect(distanceLine(track([skeletons, goblins], 20))).toBe("4 skeletons, 10' away · 2 goblins, in melee");
  });

  it('says a group runs, and leaves out the groups that are gone', () => {
    const running = group('group-0001', { count: 1, distance: 90, fleeing: true });
    const slain = group('group-0002', { count: 0 });
    const escaped = group('group-0003', { fled: true });
    const state = track([running, slain, escaped]);
    expect(groupStateText(running, state)).toBe("Fleeing, 90' away");
    expect(distanceLine(state)).toBe("a goblin, fleeing, 90' away");
  });
});

describe('the rows the lane keeps room for (spec 217, K-14)', () => {
  beforeEach(() => {
    resetLaneRows();
    resetCombatMemory();
  });

  /** Renders the hook in a battle of four standing members, with the view's rank width. */
  function laneRows(rankWidth: number | null | undefined): number {
    const snapshot = fixtureSnapshot('battle', 'player');
    const view = snapshot.game?.view as PlayerView & { rank_width?: number | null };
    if (rankWidth === undefined) delete view.rank_width;
    else view.rank_width = rankWidth;
    renderWithTable(
      createElement(function Rows() {
        return createElement('output', null, String(useLaneRows()));
      }),
      { snapshot },
    );
    return Number(screen.getByRole('status').textContent);
  }

  it('keeps room for one rank of the stated width, since each rank is a column', () => {
    expect(laneRows(2)).toBe(2);
  });

  it('keeps room for every member when one rank holds them all', () => {
    expect(laneRows(10)).toBe(4);
  });

  it('keeps room for every member when the view states no width, from an engine before osrlib 2.17.0', () => {
    expect(laneRows(undefined)).toBe(4);
  });

  it('keeps room for every member when the width is null', () => {
    expect(laneRows(null)).toBe(4);
  });
});
