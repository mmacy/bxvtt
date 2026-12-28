import type { MemberView, Rejection } from '@bxvtt/shared/bxapi';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useRefereePerson, useTableUi } from '@/app';
import type { FixtureRole, Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { onHex, travelView } from '@/app/testing/views';
import { HILD, MIREL, withCompany } from '@/features/combat/company.fixtures';
import { useTownUi } from '@/features/town/townUi';
import { accepted, allowRetainers } from '@/features/town/testKit';
import { TownStage } from '@/features/town/TownStage';
import { LastStanding } from './LastStanding';

/** The party with everyone dead but Hild, who was deserting, or but Mirel. The referee gives the orders of both. */
function only(who: 'Hild' | 'Mirel', stage: 'town' | 'exploring', role: FixtureRole): Snapshot {
  const snapshot = withCompany(stage, role, { deserting: true });
  const view = snapshot.game?.view;
  if (!view) throw new Error('The fixture has no game.');
  view.party = view.party.map((member): MemberView =>
    member.id === HILD && who === 'Hild'
      ? { ...member, controller_id: null, ordered_by: null }
      : { ...member, conditions: ['dead'], current_hp: 0 },
  );
  if (who === 'Hild') view.companions = [];
  view.can_travel_to_town = stage === 'exploring';
  view.town_healing_prices = { raise_dead: 1500 };
  view.town_healing_funds_gp = 0;
  view.town_healing_rejections = Object.fromEntries(
    view.party.map((member) => [
      member.id,
      { raise_dead: member.name === 'Wren' ? [{ code: 'x', params: {} }] : [] },
    ]),
  ) as never;
  return snapshot;
}

function notice(snapshot: Snapshot, preferences: { refereeLens?: boolean } = {}) {
  const api = createFakeApi();
  return Object.assign(renderWithTable(<LastStanding />, { snapshot, api, preferences }), { api });
}

const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent);

beforeEach(() => useTownUi.getState().reset());
afterEach(() => {
  useRefereePerson.getState().done();
  useTableUi.getState().reset();
});

describe('LastStanding', () => {
  it('offers the trip to town when only a retainer whom the referee orders is left in a dungeon', async () => {
    const { api, user } = notice(only('Hild', 'exploring', 'player'));
    expect(screen.getByRole('status')).toHaveTextContent('Only Hild still stands');
    // Nobody is left to leave, although the view still has the mark.
    expect(screen.getByRole('status')).not.toHaveTextContent('deserting');
    await user.click(screen.getByRole('button', { name: 'Return to town' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({ command_type: 'travel_to_town' });
  });

  it("offers no trip that the party can't make from where it stands", () => {
    const snapshot = only('Hild', 'exploring', 'player');
    if (snapshot.game) snapshot.game.view.can_travel_to_town = false;
    notice(snapshot);
    expect(buttons()).toEqual([]);
  });

  it('names only the dead whom the temple can raise, and leads to the temple', async () => {
    const snapshot = only('Hild', 'town', 'player');
    if (snapshot.game) snapshot.game.view.town_healing_funds_gp = 1500;
    const { user } = notice(snapshot);
    expect(screen.getByRole('status')).toHaveTextContent('The temple can raise Brenna, Osric, or Tamsin.');
    await user.click(screen.getByRole('button', { name: 'Go to the temple' }));
    expect(useTownUi.getState().section).toBe('temple');
    expect(screen.queryByRole('button', { name: 'Go to the temple' })).not.toBeInTheDocument();
  });

  it('shows once on the town square and on each of its pages', () => {
    for (const section of ['square', 'outfitter', 'temple', 'treasure', 'retainers'] as const) {
      const snapshot = only('Hild', 'town', 'player');
      // The helper makes everyone a player character, so this puts Hild’s terms back.
      const hild = snapshot.game?.view.party.find((member) => member.id === HILD);
      if (!hild) throw new Error('The fixture has no Hild.');
      const { kind, controller_id, ordered_by, retainer } = hild;
      const terms = { kind, controller_id, ordered_by, retainer };
      allowRetainers(snapshot);
      Object.assign(hild, terms);
      const { unmount } = renderWithTable(<TownStage />, { snapshot });
      act(() => useTownUi.getState().setSection(section));
      expect(useTownUi.getState().section).toBe(section);
      const onPage = document.querySelector('[data-town-page]') !== null;
      expect({ section, onPage }).toEqual({ section, onPage: section !== 'square' });
      expect(screen.getAllByText('Only Hild still stands')).toHaveLength(1);
      unmount();
    }
  });

  it("leaves the choice to the referee when the party can't pay the temple", async () => {
    const { unmount } = notice(only('Hild', 'town', 'player'));
    expect(screen.getByRole('status')).toHaveTextContent('The referee decides what happens next.');
    expect(buttons()).toEqual([]);
    unmount();
    const { user } = notice(only('Hild', 'town', 'referee'));
    expect(screen.getByRole('status')).toHaveTextContent('You decide what happens next.');
    await user.click(screen.getByRole('button', { name: 'View saves' }));
    expect(useTableUi.getState().savesOpen).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Set terms' }));
    expect(useRefereePerson.getState().request?.memberId).toBe(HILD);
  });

  it('says that the referee acts for the party when only their companion is left', () => {
    const { unmount } = notice(only('Mirel', 'exploring', 'player'));
    expect(screen.getByRole('status')).toHaveTextContent(
      "Only Mirel still standsThe referee gives Mirel's orders.",
    );
    expect(buttons()).toEqual([]);
    unmount();
    notice(only('Mirel', 'exploring', 'referee'));
    expect(screen.getByRole('status')).toHaveTextContent("You give Mirel's orders.");
    screen.getByRole('button', { name: 'Referee panel' }).click();
    expect(useRefereePerson.getState().request?.memberId).toBe(MIREL);
  });

  it('keeps the referee panel’s button for the lens, because the panel shows only then', () => {
    notice(only('Hild', 'exploring', 'referee'), { refereeLens: false });
    expect(buttons()).toEqual(['Return to town']);
  });

  it('draws nothing when a player orders the retainer who is left', () => {
    const snapshot = only('Hild', 'exploring', 'player');
    const hild = snapshot.game?.view.party.find((member) => member.id === HILD);
    if (!hild?.retainer) throw new Error('The fixture has no Hild.');
    hild.ordered_by = hild.retainer.employer_id;
    notice(snapshot);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('draws nothing while a player gives the orders of someone standing', () => {
    const snapshot = only('Hild', 'exploring', 'player');
    const wren = snapshot.game?.view.party[1];
    if (!wren) throw new Error('The fixture has no Wren.');
    wren.conditions = [];
    notice(snapshot);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('counts someone turned to stone as fallen', () => {
    const snapshot = only('Hild', 'exploring', 'player');
    const wren = snapshot.game?.view.party[1];
    if (!wren) throw new Error('The fixture has no Wren.');
    wren.conditions = ['petrified'];
    notice(snapshot);
    expect(screen.getByRole('status')).toHaveTextContent('Only Hild still stands');
  });
});

describe('LastStanding in a game with a map', () => {
  /** Only Hild stands, in the dungeon of an adventure with a map, on the way out or a square from it. */
  function inDungeon(atEntrance: boolean, rejections: Rejection[] = []): Snapshot {
    const snapshot = only('Hild', 'exploring', 'player');
    const { game } = snapshot;
    if (game === null) throw new Error('The fixture has no game.');
    game.view.can_travel_to_town = false;
    game.view.travel = travelView('0404', { leave_dungeon_rejections: rejections });
    game.commands.push({
      command_type: 'leave_dungeon',
      kind: 'play',
      class: 'party',
      member_field: null,
    });
    const entrance = game.view.explored[0]?.entrance;
    if (!entrance) throw new Error('The fixture has no entrance.');
    if (atEntrance) game.view.location.position = entrance;
    return snapshot;
  }

  it('walks to the exit of a dungeon, with nothing more to say', async () => {
    const { user, store } = notice(inDungeon(false));
    const walks = new Set<unknown>();
    store.subscribe(({ walk }) => void (walk !== null && walks.add(walk.to)));
    expect(screen.getByRole('status').textContent).toBe('Only Hild still standsWalk to exit');
    expect(buttons()).toEqual(['Walk to exit']);
    await user.click(screen.getByRole('button', { name: 'Walk to exit' }));
    expect([...walks]).toEqual([{ kind: 'way_out' }]);
  });

  it('offers no walk to an exit that the party knows no route to', () => {
    const snapshot = inDungeon(false);
    const [level] = snapshot.game?.view.explored ?? [];
    if (level === undefined) throw new Error('The fixture has no level.');
    level.edges = {};
    notice(snapshot);
    expect(screen.getByRole('status')).toHaveTextContent('Only Hild still stands');
    expect(buttons()).toEqual([]);
  });

  it('leaves the dungeon from its exit', async () => {
    const { api, user } = notice(inDungeon(true));
    expect(buttons()).toEqual(['Leave dungeon']);
    await user.click(screen.getByRole('button', { name: 'Leave dungeon' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({ command_type: 'leave_dungeon' });
  });

  it("disables the exit for the game's reason", () => {
    notice(inDungeon(true, [{ code: 'x', params: {} }]));
    expect(screen.getByRole('button', { name: 'Leave dungeon' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('has only the title on a hex, with the referee panel for the referee', () => {
    const onRoad = (role: FixtureRole) => {
      const snapshot = onHex(only('Hild', 'exploring', role), '0404');
      if (snapshot.game) snapshot.game.view.can_travel_to_town = false;
      return snapshot;
    };
    const { unmount } = notice(onRoad('player'));
    expect(screen.getByRole('status').textContent).toBe('Only Hild still stands');
    expect(buttons()).toEqual([]);
    unmount();
    notice(onRoad('referee'));
    expect(buttons()).toEqual(['Set terms']);
  });
});

describe('LastStanding in a game with no referee', () => {
  /** No player character stands, and the server says who does. */
  function left(
    who: 'Hild' | 'Mirel',
    reasons: Record<string, Rejection[]>,
    last: string[] | null,
    employer?: string,
  ) {
    const snapshot = only(who, 'exploring', 'player');
    const party = snapshot.game?.view.party ?? [];
    const hild = party.find((member) => member.id === HILD);
    const boss = party.find((member) => member.name === employer);
    if (hild?.retainer && boss) {
      hild.ordered_by = boss.id;
      hild.retainer.employer_id = boss.id;
    }
    if (snapshot.table) snapshot.table.kind = 'no_referee';
    if (snapshot.game) {
      snapshot.game.last_standing = last;
      snapshot.game.commands.push({
        command_type: 'promote_retainer',
        kind: 'play',
        class: 'member',
        member_field: 'member_id',
      });
      snapshot.game.view.promote_rejections = reasons;
    }
    return notice(snapshot);
  }

  it('plays on as a retainer, a deserting one too, through the dialog that makes them a player character', async () => {
    const { user } = left('Hild', { [HILD]: [] }, [HILD]);
    expect(screen.getByRole('status')).toHaveTextContent('No player character is standing');
    expect(buttons()).toEqual(['Play as Hild', 'Restore a save']);
    await user.click(screen.getByRole('button', { name: 'Play as Hild' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('plays on as a companion, who works for nobody', async () => {
    const { api, user, store } = left('Mirel', { [MIREL]: [] }, [MIREL]);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(accepted(game, []));
    await user.click(screen.getByRole('button', { name: 'Play as Mirel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Play as Mirel?' });
    // The dialog has the act and Cancel, and no third button.
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel', 'Play as Mirel']);
    await user.click(within(dialog).getByRole('button', { name: 'Play as Mirel' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'promote_retainer',
      member_id: MIREL,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(useTableUi.getState().sheetMemberId).toBeNull();
  });

  it("turns off the button of someone who can't take over, with the game's reason", () => {
    left('Hild', { [HILD]: [{ code: 'party.promote.employer_living', params: { character: HILD } }] }, [
      HILD,
    ]);
    const button = screen.getByRole('button', { name: 'Play as Hild' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription(/employer/);
  });

  it("turns off the button for a friend's retainer, and names the friend", () => {
    left('Hild', { [HILD]: [] }, [HILD], 'Osric');
    const button = screen.getByRole('button', { name: 'Play as Hild' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription(/^Hild takes orders from Osric, and \w+ plays Osric\.$/);
  });

  it('draws nothing while a player character stands', () => {
    left('Hild', {}, null);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
