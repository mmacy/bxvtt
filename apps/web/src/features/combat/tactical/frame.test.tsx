import type { TacticalView } from '@bxvtt/shared/bxapi';
import { osrlibDefaultRuleset } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShortcutLayer, useActionLine, useRefereeState, usePreferences, useTableUi } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { StoryProvider } from '@/features/feed/StoryState';
import { ShellActionBar } from '@/features/table/ShellActionBar';
import { BattleKeys } from './BattleKeys';
import { BattleSheet } from './BattleSheet';
import { BattleTab } from './BattleTab';
import { resetFrame, useFrame } from './frame';
import { OrderStrip } from './OrderStrip';
import { useTacticalSelection, useTacticalView } from './hooks';
import { useResetFrame } from './frameHooks';
import { resetPickState, usePickState, type Pick } from './pick';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';
import { TacticalShortcuts } from './TacticalShortcuts';

function viewOf(snapshot: Snapshot): TacticalView {
  const view = snapshot.game?.view.encounter?.tactical;
  if (!view) throw new Error('The fixture has no battle on the grid.');
  return view;
}

beforeEach(() => {
  resetTacticalUi();
  resetPickState();
  resetFrame();
});

/** The table plays one combatant at a time, so Acting singles out a member. */
function individually(snapshot: Snapshot): Snapshot {
  if (snapshot.table) snapshot.table.settings.ruleset.individual_initiative = true;
  return snapshot;
}

/** Gives the turn to these combatants, and nobody else has a preview of one. */
function actingAlone(snapshot: Snapshot, ids: string[]): void {
  viewOf(snapshot).acting = ids;
  const turns = snapshot.tactical?.turns ?? {};
  for (const id of Object.keys(turns)) if (!ids.includes(id)) delete turns[id];
}

describe('the order strip', () => {
  it('names the sides and the phases of the party turn, and marks the ones that are acting', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    renderWithTable(<OrderStrip view={viewOf(snapshot)} referee={null} />, { snapshot });
    const order = screen.getByRole('list', { name: 'Turn order, round 1' });
    const party = within(order).getByRole('listitem', { name: 'Party, acting' });
    expect(party).toHaveAttribute('aria-current', 'step');
    expect(within(order).getByRole('listitem', { name: 'Enemy' })).not.toHaveAttribute('aria-current');
    const phases = within(party).getByRole('list', { name: "Phases of the party's turn" });
    expect(
      within(phases)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Movement', 'Missile fire', 'Spells', 'Melee']);
    expect(within(phases).getByText('Movement')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText('Round 1')).toBeInTheDocument();
  });

  it('lists the combatants in the round order under individual initiative', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const view = viewOf(snapshot);
    if (snapshot.table) snapshot.table.settings.ruleset.individual_initiative = true;
    view.order = ['character-0002', 'character-0001'];
    view.acting = ['character-0002'];
    renderWithTable(<OrderStrip view={view} referee={null} />, { snapshot });
    const entries = within(screen.getByRole('list', { name: 'Turn order, round 1' })).getAllByRole(
      'listitem',
    );
    expect(entries.map((entry) => entry.getAttribute('aria-label'))).toEqual([
      'Wren, acting',
      'Brenna, waiting',
    ]);
    expect(entries[0]).toHaveAttribute('aria-current', 'step');
  });

  it('follows the rules that the game started with, whatever the next game at the table plays by', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    if (snapshot.game === null) throw new Error('The fixture has no game.');
    const rules = { ...osrlibDefaultRuleset(), combat_mode: 'tactical' } as const;
    // A referee restored an old save with side initiative at a table whose next game has individual initiative.
    snapshot.game.ruleset = rules;
    snapshot.table.settings.ruleset = {
      ...rules,
      individual_initiative: true,
      tactical_side_turns: 'combatants',
    };
    const view = viewOf(snapshot);
    renderWithTable(
      <>
        <OrderStrip view={view} referee={null} />
        <ActionBar aria-label="Battle">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot },
    );
    const party = screen.getByRole('listitem', { name: 'Party, acting' });
    expect(within(party).getByRole('list', { name: "Phases of the party's turn" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delay/ })).not.toBeInTheDocument();
  });

  it('keeps the round in progress on the strip', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    renderWithTable(<OrderStrip view={viewOf(snapshot)} referee={null} />, { snapshot });
    expect(screen.getByText('Round 1')).toBeInTheDocument();
  });

  it('keeps its height when the lens adds a monster that takes another line', () => {
    // Two places on a line of 30 pixels, as the browser would lay them out.
    vi.spyOn(HTMLLIElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const at = Array.from(this.parentElement?.children ?? []).indexOf(this);
      const top = Math.floor(at / 2) * 30;
      return { top, bottom: top + 28 } as DOMRect;
    });
    const snapshot = individually(fixtureSnapshot('tactical-round', 'referee'));
    const view = viewOf(snapshot);
    const round = snapshot.game?.referee?.battle?.grid?.round;
    if (!round) throw new Error('The fixture has no round for the referee.');
    // The party sees two combatants on one line. The referee also sees an invisible goblin, who needs a second line.
    const seen = ['character-0001', 'monster-0001'];
    round.order = [...seen, 'monster-0002'];
    view.order = seen;
    view.acting = seen.slice(0, 1);
    view.combatants = view.combatants.filter(({ id }) => seen.includes(id));
    renderWithTable(<LensedStrip />, { snapshot, preferences: { refereeLens: false } });
    const height = () => screen.getByRole('list', { name: /^Turn order/ }).parentElement?.style.height;
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(height()).toBe('28px');
    act(() => usePreferences.setState({ refereeLens: true }));
    expect(
      screen.getByRole('listitem', { name: /^Goblin 2, .*the party can't see it$/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(height()).toBe('28px');
    vi.restoreAllMocks();
  });

  it('shows the free round badge on the party segment', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const encounter = snapshot.game?.view.encounter;
    if (encounter) encounter.party_free_round = true;
    renderWithTable(<OrderStrip view={viewOf(snapshot)} referee={null} />, { snapshot });
    const party = screen.getByRole('listitem', { name: 'Party, acting' });
    expect(within(party).getByText('Free round')).toBeInTheDocument();
  });
});

function LensedStrip() {
  const view = useTacticalView();
  const referee = useRefereeState();
  return view ? <OrderStrip view={view} referee={referee} /> : null;
}

describe('the strip between rounds', () => {
  function betweenRounds(round: number) {
    const snapshot = fixtureSnapshot('tactical-round', 'referee');
    if (snapshot.table) snapshot.table.settings.ruleset.individual_initiative = true;
    const view = viewOf(snapshot);
    view.round = round;
    view.round_open = false;
    view.order = [];
    view.acting = [];
    return snapshot;
  }

  it.each([
    ["shows the next round alone once a round has ended, beside the Battle tab's heading too", 18],
    ["shows the same before a battle's first round", 0],
  ])('%s', (_, round) => {
    const snapshot = betweenRounds(round);
    const view = viewOf(snapshot);
    // The view keeps the order of the round that ended.
    view.order = view.combatants.map(({ id }) => id);
    renderWithTable(
      <>
        <LensedStrip />
        <BattleTab />
      </>,
      { snapshot },
    );
    expect(screen.getByText(`Before round ${round + 1}`)).toBeVisible();
    expect(screen.queryByRole('list', { name: /^Turn order/ })).not.toBeInTheDocument();
  });

  it('clears the last battle when the stage mounts and when the game session changes', () => {
    function Reset() {
      useResetFrame();
      return null;
    }
    useFrame.getState().showAccount(['The goblins attacked twice and hit once.']);
    const { store } = renderWithTable(<Reset />, { snapshot: fixtureSnapshot('tactical-round', 'player') });
    expect(useFrame.getState().account).toBeNull();
    const game = store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    act(() => useFrame.getState().showAccount(['The goblins attacked twice and hit once.']));
    act(() => store.setState({ game: { ...game, session_id: 'another-session' } }));
    expect(useFrame.getState().account).toBeNull();
  });
});

describe('the monsters account', () => {
  it('shows at the top of the Battle tab, and closes with its button', async () => {
    useFrame.getState().showAccount(['The goblins attacked twice and missed every time.']);
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const { user } = renderWithTable(<BattleTab />, { snapshot });
    const account = screen.getByRole('region', { name: 'Enemy actions' });
    expect(within(account).getByRole('heading', { name: 'Enemy actions' })).toBeInTheDocument();
    expect(
      within(account).getByText('The goblins attacked twice and missed every time.'),
    ).toBeInTheDocument();
    await user.click(within(account).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Enemy actions' })).not.toBeInTheDocument();
  });
});

describe('members and spectators', () => {
  it.each([
    ['dungeon', 'Waiting to enter', 'Left the battle'],
    ['wilderness', 'Awaiting entry', 'Left battle'],
  ])('shows a waiting member and a member who left in the %s', (place, waiting, left) => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    if (place === 'wilderness' && snapshot.game) snapshot.game.view.location = { kind: 'wilderness' };
    const view = viewOf(snapshot);
    view.waiting = ['character-0003'];
    view.left = ['character-0004'];
    view.combatants = view.combatants.filter((c) => c.id !== 'character-0003' && c.id !== 'character-0004');
    view.acting = ['character-0001'];
    useTacticalUi.setState({ selected: 'character-0001' });
    renderWithTable(<BattleTab />, { snapshot: individually(snapshot) });
    const party = screen.getByRole('region', { name: 'Party' });
    expect(within(party).getByText(waiting)).toBeInTheDocument();
    expect(within(party).getByText(left)).toBeInTheDocument();
    expect(within(party).getAllByText('Acting')).toHaveLength(1);
  });

  it('shows only Done on a row while the party acts in phases, and Acting under individual initiative', () => {
    const phases = fixtureSnapshot('tactical-round', 'player');
    const view = viewOf(phases);
    view.acting = ['character-0001', 'character-0002'];
    const done = view.combatants.find((c) => c.id === 'character-0003');
    if (done) done.turn_over = true;
    const first = renderWithTable(<BattleTab />, { snapshot: phases });
    const party = within(screen.getByRole('region', { name: 'Party' }));
    expect(party.queryByText(/^(Acting|Waiting)$/)).not.toBeInTheDocument();
    expect(party.getByText('Done')).toBeInTheDocument();
    expect(party.getByRole('button', { name: 'Brenna' })).toBeInTheDocument();
    first.unmount();

    renderWithTable(<BattleTab />, { snapshot: individually(phases) });
    expect(within(screen.getByRole('region', { name: 'Party' })).getAllByText('Acting')).toHaveLength(2);
  });

  it('says a person with no character has none', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    for (const seat of snapshot.game?.seats ?? []) seat.user_id = 'someone-else';
    renderWithTable(<BattleTab />, { snapshot });
    expect(screen.getByText("You don't have a character in this battle.")).toBeInTheDocument();
    // They can still read anyone's card, which has nothing to press.
    act(() => useTacticalUi.getState().setSelected('character-0002'));
    const card = within(screen.getByRole('region', { name: "Wren's turn" }));
    expect(card.getByRole('heading', { name: 'Wren' })).toBeInTheDocument();
    expect(card.queryByRole('button')).not.toBeInTheDocument();
  });

  describe('with the selection of the stage', () => {
    /** The Battle tab with the hook that the stage runs to keep a member selected. */
    function Screen() {
      useTacticalSelection();
      return (
        <>
          <ShortcutLayer />
          <TacticalShortcuts />
          <BattleTab />
        </>
      );
    }
    const row = (name: string) =>
      within(screen.getByRole('region', { name: 'Party' })).getByRole('button', {
        name: new RegExp(`^${name}(,|$)`),
      });
    /** Takes a member off the field: dead, or gone by an exit. */
    function without(snapshot: Snapshot, id: string, how: 'dead' | 'left'): Snapshot {
      const next = structuredClone(snapshot);
      const view = viewOf(next);
      view.combatants = view.combatants.filter((combatant) => combatant.id !== id);
      view.acting = view.acting.filter((entry) => entry !== id);
      if (how === 'left') view.left = [...view.left, id];
      const member = next.game?.view.party.find((entry) => entry.id === id);
      if (how === 'dead' && member) Object.assign(member, { current_hp: 0, conditions: ['dead'] });
      return next;
    }

    it.each(['dead', 'left'] as const)(
      'opens the card of a %s member under their row, with nothing to press',
      async (how) => {
        const snapshot = without(fixtureSnapshot('tactical-round', 'player'), 'character-0002', how);
        const { user } = renderWithTable(<Screen />, { snapshot });
        expect(useTacticalUi.getState().selected).toBe('character-0001');
        await user.click(row('Wren'));
        expect(row('Wren')).toHaveAttribute('aria-expanded', 'true');
        const card = within(screen.getByRole('group', { name: 'Wren' }));
        expect(card.getByRole('meter', { name: "Wren's hit points" })).toBeInTheDocument();
        expect(card.queryByRole('button')).not.toBeInTheDocument();
        // The row says so already.
        expect(card.queryByText(/^(Dead|Left the battle)$/)).not.toBeInTheDocument();
        expect(useTacticalUi.getState().selected).toBe('character-0001');
      },
    );

    it('moves on from the selected member when they fall', () => {
      const snapshot = fixtureSnapshot('tactical-round', 'player');
      const { store } = renderWithTable(<Screen />, { snapshot });
      expect(useTacticalUi.getState().selected).toBe('character-0001');
      const after = without(snapshot, 'character-0001', 'dead');
      act(() => store.setState({ game: after.game }));
      expect(useTacticalUi.getState().selected).not.toBeNull();
      expect(useTacticalUi.getState().selected).not.toBe('character-0001');
    });
  });

  it("lists the dead last, and lets a person whose characters are all dead read a friend's card", async () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const view = viewOf(snapshot);
    const party = snapshot.game?.view.party ?? [];
    const userId = snapshot.user?.id;
    const dead = party.filter((member) =>
      snapshot.game?.seats.some((seat) => seat.member_id === member.id && seat.user_id === userId),
    );
    const living = party.filter((member) => !dead.includes(member));
    expect(party.indexOf(dead[0] as (typeof party)[number])).toBe(0);
    for (const member of dead) Object.assign(member, { current_hp: 0, conditions: ['dead'] });
    const fell = new Set(dead.map((member) => member.id));
    view.combatants = view.combatants.filter((combatant) => !fell.has(combatant.id));
    view.acting = view.acting.filter((id) => !fell.has(id));
    const { user } = renderWithTable(<BattleTab />, { snapshot });
    expect(screen.queryByText("You don't have a character in this battle.")).not.toBeInTheDocument();
    const list = within(screen.getByRole('region', { name: 'Party' }));
    expect(
      list
        .getAllByRole('button', { name: /character sheet$/ })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([...living, ...dead].map((member) => `Open ${member.name}'s character sheet`));
    const friend = living[0]?.name ?? '';
    await user.click(list.getByRole('button', { name: new RegExp(`^${friend}`) }));
    const card = within(screen.getByRole('region', { name: `${friend}'s turn` }));
    expect(card.getByRole('heading', { name: friend })).toBeInTheDocument();
    expect(card.queryByRole('button')).not.toBeInTheDocument();
  });

  it('has no row of chips, and each Party row selects its member with the status badge on the row', async () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    useTacticalUi.setState({ selected: 'character-0001' });
    const { user } = renderWithTable(<BattleTab />, { snapshot: individually(snapshot) });
    expect(screen.queryByRole('group', { name: 'Characters who can act' })).not.toBeInTheDocument();
    const party = screen.getByRole('region', { name: 'Party' });
    const brenna = within(party).getByRole('button', { name: 'Brenna, acting' });
    expect(brenna).toHaveAttribute('aria-pressed', 'true');
    expect(within(brenna.closest('li') as HTMLElement).getByText('Acting')).toBeInTheDocument();
    const wren = within(party).getByRole('button', { name: /^Wren, / });
    expect(wren).toHaveAttribute('aria-pressed', 'false');
    await user.click(wren);
    expect(useTacticalUi.getState().selected).toBe('character-0002');
    expect(wren).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens the character sheet from a separate button at the end of the row, and a row names a member with no status by name', async () => {
    const { user } = renderWithTable(<BattleTab />, {
      snapshot: fixtureSnapshot('tactical-declare', 'player'),
    });
    const party = screen.getByRole('list', { name: 'Declare round 1' });
    expect(within(party).getByRole('button', { name: 'Brenna' })).toBeInTheDocument();
    expect(within(party).queryByText('On the field')).not.toBeInTheDocument();
    await user.click(within(party).getByRole('button', { name: "Open Wren's character sheet" }));
    expect(useTableUi.getState().sheetMemberId).toBe('character-0002');
  });

  it('reaches each row and its sheet button from the keyboard, and leaves the selected card with no status badge', async () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    useTacticalUi.setState({ selected: 'character-0001' });
    const { user } = renderWithTable(<BattleTab />, { snapshot: individually(snapshot) });
    const card = screen.getByRole('region', { name: "Brenna's turn" });
    expect(within(card).queryByText('Acting')).not.toBeInTheDocument();
    const party = screen.getByRole('region', { name: 'Party' });
    const names = within(party)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'));
    expect(names.slice(0, 2)).toEqual(['Brenna, acting', "Open Brenna's character sheet"]);
    within(party).getByRole('button', { name: 'Brenna, acting' }).focus();
    await user.tab();
    expect(within(party).getByRole('button', { name: "Open Brenna's character sheet" })).toHaveFocus();
    await user.tab();
    expect(within(party).getByRole('button', { name: /^Wren/ })).toHaveFocus();
  });

  it('says a member waiting off the field waits, when selected between rounds', () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const view = viewOf(snapshot);
    view.waiting = ['character-0002'];
    view.combatants = view.combatants.filter((c) => c.id !== 'character-0002');
    useTacticalUi.setState({ selected: 'character-0002' });
    renderWithTable(<BattleTab />, { snapshot });
    expect(screen.getByText(/waiting/i, { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Waiting to enter')).toBeInTheDocument();
  });

  it('says the choices did not load between rounds', () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    if (snapshot.tactical) {
      snapshot.tactical.unavailable = true;
      snapshot.tactical.options = null;
    }
    renderWithTable(<BattleTab />, { snapshot });
    expect(screen.getByText("The choices for round 1 didn't load. Trying again.")).toBeInTheDocument();
    expect(screen.queryByText(/This turn's choices/)).not.toBeInTheDocument();
  });
});

describe('the battle sheet', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = (query: string): MediaQueryList =>
      ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('peeks with the heading and the selected member, and expands to the Battle content', async () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    useTacticalUi.setState({ selected: 'character-0001' });
    const { user } = renderWithTable(<BattleSheet />, { snapshot });
    const sheet = screen.getByRole('region', { name: 'Battle' });
    // The order strip names the round, so the sheet doesn't.
    expect(within(sheet).queryByRole('heading')).not.toBeInTheDocument();
    expect(within(sheet).queryByText(/Round 1/)).not.toBeInTheDocument();
    expect(within(sheet).getByText('Brenna')).toBeInTheDocument();
    expect(within(sheet).getByText(/^Select a highlighted square to move\./)).toBeInTheDocument();
    expect(within(sheet).queryByRole('region', { name: "Brenna's turn" })).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Expand' }));
    expect(within(sheet).getByRole('region', { name: "Brenna's turn" })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');
  });

  /** The fixture's round with one member acting, and the sheet's text beside their name. */
  const peekOn = (acting: string, change: (snapshot: Snapshot) => void = () => undefined) => {
    const snapshot = individually(fixtureSnapshot('tactical-round', 'player'));
    actingAlone(snapshot, [acting]);
    change(snapshot);
    useTacticalUi.setState({ selected: 'character-0001' });
    renderWithTable(<BattleSheet />, { snapshot });
    return within(screen.getByRole('region', { name: 'Battle' }));
  };
  const turnOf = (snapshot: Snapshot) => {
    const turn = snapshot.tactical?.turns['character-0001'];
    if (!turn) throw new Error('The fixture has no turn for Brenna.');
    return turn;
  };

  it("never peeks with the monsters' account", () => {
    useFrame.getState().showAccount(['The goblins attacked.']);
    const sheet = peekOn('character-0003');
    expect(sheet.queryByText('The goblins attacked.')).not.toBeInTheDocument();
    expect(sheet.getByText('Waiting for Ruth (Osric).')).toBeInTheDocument();
  });

  it.each(['attacks', 'body_attacks'] as const)(
    'says that attacking ends the turn when it lists %s',
    (list) => {
      const sheet = peekOn('character-0001', (snapshot) => {
        turnOf(snapshot)[list] = [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' }] as never;
      });
      expect(sheet.getByText('Attacking ends the turn.')).toBeInTheDocument();
      expect(sheet.queryByText(/highlighted square/)).not.toBeInTheDocument();
    },
  );

  it("peeks with a pick's heading over the turn's line, and with a refusal over both", () => {
    const sheet = peekOn('character-0001', (snapshot) => {
      turnOf(snapshot).attacks = [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' }] as never;
    });
    act(() =>
      usePickState.setState({
        pick: { kind: 'target', memberId: 'character-0001', name: 'Charm Person' } as Pick,
      }),
    );
    expect(sheet.getByText('Choose a target for Charm Person')).toBeInTheDocument();
    expect(sheet.queryByRole('alert')).not.toBeInTheDocument();
    act(() => useTacticalUi.getState().setRefusal("Brenna isn't in the front rank."));
    expect(sheet.getByRole('alert')).toHaveTextContent("Brenna isn't in the front rank.");
    expect(sheet.queryByText('Choose a target for Charm Person')).not.toBeInTheDocument();
    // The next command clears the refusal.
    act(() => useTacticalUi.getState().setRefusal(null));
    expect(sheet.queryByRole('alert')).not.toBeInTheDocument();
    act(() => usePickState.getState().cancelPick());
    expect(sheet.getByText('Attacking ends the turn.')).toBeInTheDocument();
  });

  it('keeps "Ends the turn" above the target prompt in the open sheet, and not in the folded one', () => {
    const sheet = peekOn('character-0001');
    act(() =>
      usePickState.setState({
        pick: {
          kind: 'target',
          memberId: 'character-0001',
          name: 'Charm Person',
          option: {},
          candidates: [],
          standing: [],
          picks: [],
        } as unknown as Pick,
      }),
    );
    expect(sheet.queryByText('Ends the turn')).not.toBeInTheDocument();
    act(() => sheet.getByRole('button', { name: 'Expand' }).click());
    const group = within(sheet.getByRole('group', { name: 'Ends the turn' }));
    expect(group.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'Ends the turn',
      'Choose a target for Charm Person',
    ]);
  });

  it('alerts to a refusal once, whether the sheet opens or folds after it', () => {
    const sheet = peekOn('character-0001');
    const words = "Brenna isn't in the front rank.";
    act(() => useTacticalUi.getState().setRefusal(words));
    expect(sheet.getByRole('alert')).toHaveTextContent(words);
    act(() => sheet.getByRole('button', { name: 'Expand' }).click());
    expect(sheet.getByText(words)).toBeInTheDocument();
    expect(sheet.queryByRole('alert')).not.toBeInTheDocument();
    // The same words refused again are a new refusal, first in the open sheet.
    act(() => useTacticalUi.getState().setRefusal(words));
    expect(sheet.getByRole('alert')).toHaveTextContent(words);
    act(() => sheet.getByRole('button', { name: 'Collapse' }).click());
    expect(sheet.getByText(words)).toBeInTheDocument();
    expect(sheet.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens expanded between rounds for a person who has something to declare', () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const option = snapshot.tactical?.options?.members[0];
    if (option) option.spells = [{ spell_id: 'sleep', reversed: false } as never];
    renderWithTable(<BattleSheet />, { snapshot });
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
  });

  it('renders nothing where the dock sits beside the stage', () => {
    window.matchMedia = realMatchMedia;
    renderWithTable(<BattleSheet />, { snapshot: fixtureSnapshot('tactical-round', 'player') });
    expect(screen.queryByRole('region', { name: 'Battle' })).not.toBeInTheDocument();
  });
});

describe('the result of acting last', () => {
  const FOLLOWS = 'Brenna follows Goblin 4 in the order.';
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    vi.useFakeTimers();
    window.matchMedia = (query: string): MediaQueryList =>
      ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /**
   * Lays the strip out 300 pixels wide, with a label of 80 pixels and a place of 60 by 24 pixels. On a phone it has one
   * line. Elsewhere it wraps 3 places to a line, and 4 lines show. The strip scrolls to the acting place only when it's
   * asked to, so the test reads what it will show and not where it is.
   */
  function layOut(places: number): void {
    const wraps = window.matchMedia === realMatchMedia;
    const size = (name: 'clientWidth' | 'clientHeight' | 'scrollHeight', value: number) =>
      vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(value);
    size('clientWidth', 300);
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const list = this.querySelector<HTMLElement>('[data-strip-places]');
      return wraps ? 300 : 80 + 60 * places + (Number.parseFloat(list?.style.marginInlineEnd ?? '') || 0);
    });
    size('clientHeight', wraps ? 4 * 24 : 24);
    size('scrollHeight', wraps ? Math.ceil(places / 3) * 24 : 24);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(24);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-strip-label') ? 80 : 60;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const list = this.closest('li') === this ? this.parentElement : null;
      if (list === null) return new DOMRect(0, 0, 300, wraps ? 4 * 24 : 24);
      const at = Array.from(list.children).indexOf(this);
      return wraps
        ? new DOMRect(80 + 60 * (at % 3), 24 * Math.floor(at / 3), 60, 24)
        : new DOMRect(80 + 60 * at, 0, 60, 24);
    });
    HTMLElement.prototype.scrollTo = () => undefined;
  }

  interface Delay {
    /** How many combatants are in the order. */
    places: number;
    /** Where in the order the turn is. */
    acting?: number;
    /** Whether Brenna is first in the order, and not last. */
    first?: boolean;
    api?: ReturnType<typeof createFakeApi>;
  }

  /** Brenna has acted last. */
  function delayedIn({ places, acting = 0, first = false, api }: Delay) {
    layOut(places);
    const snapshot = individually(fixtureSnapshot('tactical-round', 'player'));
    const view = viewOf(snapshot);
    const others = [
      'character-0003',
      'character-0002',
      'character-0004',
      ...view.combatants.map(({ id }) => id),
    ];
    view.order = [...new Set(others)].filter((id) => id !== 'character-0001').slice(0, places - 1);
    while (view.order.length < places - 1) {
      const id = `monster-00${50 + view.order.length}`;
      const [like] = view.combatants.filter((combatant) => combatant.id.startsWith('monster-'));
      if (like) view.combatants.push({ ...like, id });
      view.order.push(id);
    }
    if (first) view.order.unshift('character-0001');
    else view.order.push('character-0001');
    // Wren, second in the order, has a target in reach.
    const { turns = {} } = snapshot.tactical ?? {};
    const [wren, tamsin] = [turns['character-0002'], turns['character-0004']];
    if (wren && tamsin) wren.attacks = tamsin.attacks;
    actingAlone(snapshot, view.order.slice(acting, acting + 1));
    view.delayed = ['character-0001'];
    const rendered = renderWithTable(
      <>
        <OrderStrip view={view} referee={null} />
        <BattleSheet />
        <StoryProvider visible>
          <ShellActionBar />
        </StoryProvider>
      </>,
      { snapshot, ...(api === undefined ? {} : { api }) },
    );
    act(() => useTacticalUi.getState().setResult({ memberId: 'character-0001', text: FOLLOWS }));
    const sheet = screen.queryByRole('region', { name: 'Battle' });
    return { snapshot, view: rendered, sheet: within(sheet ?? document.body) };
  }

  /** On a phone, Brenna acts last in an order of so many, and the one at `acting` in it has the turn. */
  const delayed = (places: number, acting = 0) => delayedIn({ places, acting }).sheet;

  /** The line above the bar. */
  const notice = () => {
    const line = document.querySelector('[data-status-line]');
    if (!(line instanceof HTMLElement)) throw new Error('There is no line above the bar.');
    return line;
  };

  it("says above the bar whom the member follows for 5 seconds when the strip doesn't show the new place", () => {
    const sheet = delayed(8);
    expect(notice()).toHaveTextContent(FOLLOWS);
    // The board's own announcement says it, so the line isn't read out a second time.
    expect(within(notice()).getByRole('status')).toBeEmptyDOMElement();
    // The folded sheet keeps its line for the turn.
    expect(sheet.getByText('Waiting for Ruth (Osric).')).toBeInTheDocument();
    // The selection moves on to the next member by itself, which is no command.
    act(() => useTacticalUi.getState().setSelected('character-0002'));
    act(() => void vi.advanceTimersByTime(4900));
    expect(notice()).toHaveTextContent(FOLLOWS);
    act(() => void vi.advanceTimersByTime(200));
    expect(notice()).toHaveTextContent(/^$/);
  });

  it('shows what an attack costs while the notice is up', () => {
    const sheet = delayed(8, 1);
    act(() => useTacticalUi.getState().setSelected('character-0002'));
    expect(notice()).toHaveTextContent(FOLLOWS);
    expect(sheet.getByText('Attacking ends the turn.')).toBeInTheDocument();
  });

  it.each([
    ['accepts', true],
    ['refuses', false],
  ])('takes the notice away at the next attack, which the game %s', async (_name, accepts) => {
    const api = createFakeApi();
    let answer: () => void = () => undefined;
    api.sendCommand.mockImplementation(
      (_tableId) =>
        new Promise((resolve) => {
          answer = () =>
            resolve({
              accepted: accepts,
              rejections: accepts ? [] : [{ code: 'tactical.turn.not_yours', params: {} }],
              events: [],
              messages: [],
              mode: 'battle',
              ended: false,
              revision: 1,
              game: snapshot.game,
            } as never);
        }),
    );
    const { snapshot, sheet } = delayedIn({ places: 8, acting: 1, api });
    act(() => useTacticalUi.getState().setSelected('character-0002'));
    fireEvent.click(sheet.getByRole('button', { name: 'Expand' }));
    expect(notice()).toHaveTextContent(FOLLOWS);
    fireEvent.click(sheet.getAllByRole('button', { name: /^(Attack|Throw|Shoot)/ })[0] as HTMLElement);
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
      command_type: 'take_tactical_action',
      action: { action: 'attack', character_id: 'character-0002' },
    });
    expect(screen.queryByText(FOLLOWS)).not.toBeInTheDocument();
    await act(async () => {
      answer();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.queryByText(FOLLOWS)).not.toBeInTheDocument();
    expect(sheet.queryAllByRole('alert')).toHaveLength(accepts ? 0 : 1);
  });

  it('leaves a newer notice on the line at the next command', () => {
    delayed(8);
    act(() => useActionLine.getState().setNotice('Sam acted first.'));
    act(() => useTacticalUi.getState().setRefusal(null));
    expect(notice()).toHaveTextContent('Sam acted first.');
  });

  describe('beside the dock, where the strip wraps', () => {
    beforeEach(() => {
      window.matchMedia = realMatchMedia;
    });

    it('says whom the member follows when the new place is below the lines that show', () => {
      delayedIn({ places: 20 });
      expect(notice()).toHaveTextContent(FOLLOWS);
    });

    it('says it when the new place is above the lines that show', () => {
      delayedIn({ places: 20, acting: 19, first: true });
      expect(notice()).toHaveTextContent(FOLLOWS);
    });

    it('says nothing when the strip scrolls to the new place, or shows every line', () => {
      const { view } = delayedIn({ places: 20, acting: 17 });
      expect(screen.queryByText(FOLLOWS)).not.toBeInTheDocument();
      view.unmount();
      delayedIn({ places: 8 });
      expect(screen.queryByText(FOLLOWS)).not.toBeInTheDocument();
    });
  });

  it('says nothing when the strip shows the whole new place', () => {
    delayed(3);
    expect(screen.queryByText(FOLLOWS)).not.toBeInTheDocument();
  });

  it('says nothing when the strip scrolls and ends at the new place', () => {
    // The strip can't scroll far enough to put the fourth of 5 places in the middle, so its end is in view.
    delayed(5, 3);
    expect(screen.queryByText(FOLLOWS)).not.toBeInTheDocument();
  });
});

describe('the key list', () => {
  it('lists every key of the battle once in the shortcuts dialog, with 1 to 9 as one entry', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    renderWithTable(
      <>
        <ShortcutLayer />
        <BattleKeys />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot, api: createFakeApi() },
    );
    act(() => useTableUi.getState().setShortcutsOpen(true));
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const labels = [
      'Select a character by marching order',
      'Select your next character with something to do',
      'Go to the board',
      "Move the board's cursor",
      'Move or attack at the cursor, or cast',
      'Show every choice at the cursor',
      'Next creature to attack or choose',
      'Previous creature to attack or choose',
      'Choose or unchoose a target',
      "End the selected character's turn",
      "End the party's turn",
      'Act last with the selected character',
      'Declare nothing',
      'Start the round',
      'Cancel, or skip ahead',
      'Pan the board',
      'Zoom in, zoom out',
      'Show the whole battlefield',
      'Centre on the selected character',
      'Follow the fight',
    ];
    for (const label of labels) expect(within(dialog).getAllByText(label)).toHaveLength(1);
    expect(within(dialog).getByText('1 to 9')).toBeInTheDocument();
  });
});
