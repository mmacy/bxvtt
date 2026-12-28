import type { CommandResult, FeedEntry, GameState } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeRejection, type ParamMap } from '@bxvtt/shared/text';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer, useCombatStage, useGameMode } from '@/app';
import { useMapFeedback } from '@/features/explore';
import { ActionBar } from '@/ui';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { CombatActions, resolveRoundReason } from './CombatActions';
import { MIREL, withCompany } from './company.fixtures';
import { EncounterPanel } from './EncounterPanel';
import { EncounterEndAnnouncer, MeetingAnnouncer } from './encounterEnd';
import { spawnMissing } from './RefereeTools';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { acceptAll, judgeWith } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatUi, useCombatUi } from './state';

function stubRules(api: FakeApi) {
  // bxapi's preview accepts every quick action unless a test says otherwise.
  api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.rules.mockImplementation(async (path: string) => {
    if (path === 'classes/cleric') return { id: 'cleric', abilities: [{ tag: 'turn_undead' }] } as never;
    return { id: path, abilities: [] } as never;
  });
}

/** A refusal of a turning, as `EncounterView.turn_undead_rejections` gives it. */
const NOT_A_TURNER = [{ code: 'magic.turning.not_a_turner', params: { class: 'fighter' } }];

/** Sets bxapi's answer for a turning by each member: the clerics named in `turners` can turn, and nobody else. */
function turning(
  game: GameState,
  turners: Record<string, Array<{ code: string; params: Record<string, string> }>>,
) {
  const encounter = game.view.encounter;
  if (!encounter) throw new Error('No encounter in the fixture.');
  encounter.turn_undead_rejections = Object.fromEntries(
    game.view.party.map((m) => [m.id, turners[m.id] ?? NOT_A_TURNER]),
  );
}

function accepted(game: GameState): CommandResult {
  return {
    accepted: true,
    rejections: [],
    events: [],
    messages: [],
    mode: game.mode,
    ended: false,
    revision: game.revision,
    game,
  };
}

/** The action bar, which has the item actions. */
function ItemBar() {
  return (
    <ActionBar aria-label="Party actions">
      <CombatActions />
    </ActionBar>
  );
}

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetQuickActions();
  resetJudgements();
});

describe('EncounterPanel', () => {
  it('names the monsters, their distance, and their bearing', () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<EncounterPanel />, { snapshot: fixtureSnapshot('encounter', 'player'), api });
    expect(screen.getByRole('heading', { name: 'The party meets' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Groups the party meets' })).toHaveTextContent('Goblins×3');
    expect(screen.getByText(/30 feet away/)).toBeInTheDocument();
    expect(screen.getByText('Indifferent')).toBeInTheDocument();
    // The badge says the mood, and nothing beside a choice explains it.
    const choices = screen.getByRole('list', { name: 'Encounter actions' });
    expect([...choices.querySelectorAll('[data-button-label]')].map((label) => label.textContent)).toEqual([
      'Talk',
      'Wait',
      'Flee',
      'Fight',
    ]);
    expect(
      within(choices)
        .getAllByRole('listitem')
        .map((item) => item.children.length),
    ).toEqual([1, 1, 1, 1]);
  });

  it('starts with the author’s line, and has no paper without one', () => {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const encounter = snapshot.game?.view.encounter;
    if (!encounter) throw new Error('No encounter in the fixture.');
    encounter.description = 'Three goblins roll dice for a boot.';
    const { unmount } = renderWithTable(<EncounterPanel />, { snapshot });
    const line = screen.getByText('Three goblins roll dice for a boot.');
    const groups = screen.getByRole('list', { name: 'Groups the party meets' });
    expect(line.compareDocumentPosition(groups)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    unmount();
    encounter.description = ' ';
    renderWithTable(<EncounterPanel />, { snapshot });
    expect(document.querySelector('[data-surface="paper"]')).toBeNull();
  });

  it.each([
    ['indifferent', null, true],
    ['friendly', null, true],
    ['uncertain', null, false],
    ['hostile', null, false],
    ['friendly', 60, false],
  ] as const)('offers Part ways with a mood of %s and a pursuit of %s: %s', async (stance, gap, offered) => {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    if (!game.view.encounter) throw new Error('No encounter in the fixture.');
    Object.assign(game.view.encounter, { stance, pursuit_gap_feet: gap });
    game.commands.push({ ...(game.commands[0] as object), command_type: 'part_ways' } as never);
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(accepted(game));
    const { user, store } = renderWithTable(<EncounterPanel />, { snapshot, api });
    const button = screen.queryByRole('button', { name: 'Part ways' });
    expect(button !== null).toBe(offered);
    if (button === null) return;
    await user.click(button);
    expect(api.sendCommand).toHaveBeenCalledWith(
      store.getState().tableId,
      { command_type: 'part_ways' },
      game.revision,
    );
  });

  it('says that both sides are surprised', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    snapshot.feed.entries.push({
      kind: 'game',
      seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
      created_at: '2026-11-22T05:20:00Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      command_type: 'move_party',
      revision: game.revision,
      session_id: game.session_id,
      events: [
        {
          event_type: 'encounter_started',
          code: 'encounter.started',
          visibility: 'player',
          monster_name: 'goblin',
          count: 3,
          distance_feet: 30,
          party_surprised: true,
          monsters_surprised: true,
        } as never,
      ],
      messages: [],
    });
    renderWithTable(<EncounterPanel />, { snapshot, api });
    expect(screen.getByText('Both sides are surprised')).toBeInTheDocument();
  });

  it.each([
    [false, true, 'The goblins are surprised'],
    [true, false, 'The goblins surprise the party'],
  ])(
    'names the groups when one side is surprised (party %s, monsters %s)',
    (partySurprised, monstersSurprised, title) => {
      const api = createFakeApi();
      stubRules(api);
      const snapshot = fixtureSnapshot('encounter', 'player');
      const game = snapshot.game as GameState;
      snapshot.feed.entries.push({
        kind: 'game',
        seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
        created_at: '2026-11-22T05:20:00Z',
        user_id: null,
        visibility: 'everyone',
        to: [],
        command_type: 'move_party',
        revision: game.revision,
        session_id: game.session_id,
        events: [
          {
            event_type: 'encounter_started',
            code: 'encounter.started',
            visibility: 'player',
            monster_name: 'goblin',
            count: 3,
            distance_feet: 30,
            party_surprised: partySurprised,
            monsters_surprised: monstersSurprised,
          } as never,
        ],
        messages: [],
      });
      renderWithTable(<EncounterPanel />, { snapshot, api });
      expect(screen.getByText(title)).toBeInTheDocument();
    },
  );

  it('gives the referee the rolls for surprise in the words of the story', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'referee');
    renderWithTable(<EncounterPanel />, { snapshot, api });
    expect(
      screen.getByText(/^The party is not surprised\. Surprise roll · 4\. Surprise on 1 to 3\.$/),
    ).toBeInTheDocument();
  });

  it('makes Fight the primary button only when the group is hostile', () => {
    const classOf = (stance: string) => {
      const snapshot = fixtureSnapshot('encounter', 'player');
      if (snapshot.game?.view.encounter) snapshot.game.view.encounter.stance = stance as never;
      const api = createFakeApi();
      stubRules(api);
      const { unmount } = renderWithTable(<EncounterPanel />, { snapshot, api });
      const { className } = screen.getByRole('button', { name: 'Fight' });
      unmount();
      return className;
    };
    const calm = classOf('indifferent');
    expect(classOf('friendly')).toBe(calm);
    expect(classOf('uncertain')).toBe(calm);
    expect(classOf('hostile')).not.toBe(calm);
    expect(classOf('hostile')).toMatch(/primary/);
  });

  it('says what a wait did when the result arrives before the panel mounts (#29)', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    /** The panel mounts on demand, as it does when its code loads after the snapshot. */
    function Later() {
      const [shown, setShown] = useState(false);
      return shown ? <EncounterPanel /> : <button onClick={() => setShown(true)}>Show the panel</button>;
    }
    const { user, store } = renderWithTable(<Later />, { snapshot, api });
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: {
          kind: 'game',
          seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
          created_at: '2026-11-22T05:20:00Z',
          user_id: null,
          visibility: 'everyone',
          to: [],
          command_type: 'wait',
          revision: game.revision + 1,
          session_id: game.session_id,
          events: [
            {
              event_type: 'encounter_round_passed',
              code: 'encounter.round.passed',
              visibility: 'player',
              round: 1,
              stance: 'indifferent',
              monster_ids: [],
            },
          ],
          messages: ['A round passes.'],
        },
      });
      store.getState().receive({ type: 'game', game: { ...game, revision: game.revision + 1 } });
    });
    await user.click(screen.getByRole('button', { name: 'Show the panel' }));
    expect(await screen.findByText(/^The party waits a round\./)).toBeInTheDocument();
  });

  it('plays a round only on the card over the map, and never again when the window crosses the phone width', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const seq = snapshot.feed.entries.at(-1)?.seq ?? 0;
    /** The panel as the page column or the stage has it: a new one each time the width crosses. */
    function Crossing() {
      const [docked, setDocked] = useState(false);
      return (
        <>
          <button onClick={() => setDocked(!docked)}>Cross</button>
          <EncounterPanel key={String(docked)} docked={docked} />
        </>
      );
    }
    const { user, store } = renderWithTable(<Crossing />, { snapshot, api });
    const wait = (step: number) =>
      act(() => {
        const revision = game.revision + step;
        store.getState().receive({
          type: 'feed',
          entry: {
            kind: 'game',
            seq: seq + step,
            created_at: '2026-11-22T05:20:00Z',
            user_id: null,
            visibility: 'everyone',
            to: [],
            command_type: 'wait',
            revision,
            session_id: game.session_id,
            events: [],
            messages: [],
          },
        });
        store.getState().receive({ type: 'game', game: { ...game, revision } });
      });
    wait(1);
    expect(await screen.findByText(/^The party waits a round\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByText('Result')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cross' }));
    expect(screen.queryByText(/^The party waits/)).not.toBeInTheDocument();
    // In the page column the story above tells the round, and the card doesn't play it later either.
    wait(2);
    expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cross' }));
    expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();
    wait(3);
    expect(await screen.findByText(/^The party waits a round\./)).toBeInTheDocument();
  });

  it('reads the result of a round once', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const { store } = renderWithTable(<EncounterPanel />, {
      snapshot,
      api,
      preferences: { playbackSpeed: 'fastest' },
    });
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: {
          kind: 'game',
          seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
          created_at: '2026-11-22T05:20:00Z',
          user_id: null,
          visibility: 'everyone',
          to: [],
          command_type: 'wait',
          revision: game.revision + 1,
          session_id: game.session_id,
          events: [],
          messages: [],
        },
      });
      store.getState().receive({ type: 'game', game: { ...game, revision: game.revision + 1 } });
    });
    const beat = await screen.findByText(/^The party waits a round\./);
    expect(beat.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
    await screen.findByText('Result', undefined, { timeout: 5000 });
    expect(screen.getByText(/^The party waits a round\./).closest('[aria-live]')).toHaveAttribute(
      'aria-live',
      'off',
    );
  });

  it('starts a battle', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    const { user, store } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Fight' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      store.getState().tableId,
      { command_type: 'engage_battle' },
      snapshot.game?.revision,
    );
  });

  it('talks with the speaker the player picks', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Talk' }));
    await user.click(await screen.findByRole('option', { name: /Wren/ }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      { command_type: 'parley', character_id: 'character-0002' },
      expect.any(Number),
    );
  });

  it('leaves a deserter out of those who can speak for the party', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<EncounterPanel />, {
      snapshot: withCompany('encounter', 'player', { deserting: true }),
      api,
    });
    await user.click(screen.getByRole('button', { name: 'Talk' }));
    expect(await screen.findByRole('option', { name: /Wren/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Hild/ })).not.toBeInTheDocument();
  });

  it('gives the reason on Talk when nobody can speak', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    if (snapshot.game?.view.encounter) snapshot.game.view.encounter.declarers = [];
    renderWithTable(<EncounterPanel />, { snapshot, api });
    const talk = screen.getByRole('button', { name: 'Talk' });
    expect(talk).toHaveAttribute('aria-disabled', 'true');
    expect(talk).toHaveAccessibleDescription('No one in the party can act.');
  });

  it('lets a referee with the lens on speak through the companion they control', async () => {
    const snapshot = withCompany('encounter', 'referee');
    const api = createFakeApi();
    stubRules(api);
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    const { user, unmount } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Talk' }));
    await user.click(await screen.findByRole('option', { name: 'Mirel' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({ command_type: 'parley', character_id: MIREL });
    unmount();
    const other = renderWithTable(<EncounterPanel />, {
      snapshot: withCompany('encounter', 'referee'),
      preferences: { refereeLens: false },
    });
    await other.user.click(screen.getByRole('button', { name: 'Talk' }));
    expect(await screen.findByRole('option', { name: /Wren/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Mirel' })).not.toBeInTheDocument();
  });

  it('gives each choice the reason for a player who is not the caller, and leaves the sentence to the row above the actions', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const ruth = snapshot.table?.members.find((m) => m.role === 'referee')?.user_id ?? null;
    if (snapshot.table) snapshot.table.settings.caller_user_id = ruth;
    renderWithTable(<EncounterPanel />, { snapshot, api });
    expect(screen.queryByText('Ruth is the caller.', { ignore: '[hidden]' })).not.toBeInTheDocument();
    const fight = screen.getByRole('button', { name: 'Fight' });
    expect(fight).toHaveAttribute('aria-disabled', 'true');
    expect(fight).toHaveAccessibleDescription('Ruth is the caller.');
  });

  it('leaves out turn undead when bxapi says nobody in the party turns undead', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    turning(snapshot.game as GameState, {});
    renderWithTable(<EncounterPanel />, { snapshot, api });
    await screen.findByRole('button', { name: 'Fight' });
    expect(screen.queryByRole('button', { name: 'Turn undead' })).not.toBeInTheDocument();
  });

  it('leaves out turn undead when the party faces no undead', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    turning(snapshot.game as GameState, { 'character-0003': [] });
    renderWithTable(<EncounterPanel />, { snapshot, api });
    await screen.findByRole('button', { name: 'Fight' });
    expect(screen.queryByRole('button', { name: 'Turn undead' })).not.toBeInTheDocument();
  });
});

describe('the choices with friends in a game with no referee', () => {
  /** The encounter with Osric played by a friend, and Tamsin by one whom `away` may name. */
  function friends(away: boolean) {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const { table, game } = snapshot;
    if (!table || !game) throw new Error('No game in the fixture.');
    const viewer = snapshot.user.id;
    const friend = table.members.find((member) => member.user_id !== viewer);
    if (!friend) throw new Error('No friend in the fixture.');
    (table as { kind: string }).kind = 'no_referee';
    for (const member of table.members) member.role = 'player';
    table.settings.party_control = 'anyone';
    game.seats = game.seats.map((seat) => ({
      ...seat,
      user_id: seat.member_id === 'character-0003' ? friend.user_id : viewer,
    }));
    game.commands = game.commands.map((command) =>
      command.command_type === 'parley'
        ? { ...command, class: 'member', member_field: 'character_id' }
        : command,
    );
    snapshot.presence.away = away
      ? [{ user_id: friend.user_id, since: '2026-12-23T10:00:00Z', stepped_away: false }]
      : [];
    return { snapshot, friend };
  }

  it("puts the reader's own members first and a friend's under the friend's name", async () => {
    const api = createFakeApi();
    stubRules(api);
    const { snapshot, friend } = friends(false);
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Talk' }));
    const list = await screen.findByRole('listbox', { name: 'Choose a speaker' });
    expect(
      within(list)
        .getAllByRole('group')
        .map((group) => group.getAttribute('aria-label')),
    ).toEqual(['Your characters', friend.name]);
    const theirs = within(list).getByRole('group', { name: friend.name });
    expect(within(theirs).getAllByRole('option')).toHaveLength(1);
    expect(within(theirs).getByRole('option', { name: /Osric/ })).toHaveTextContent(/Reaction/);
    // Osric's word is the friend's to give, so the reader asks.
    expect(within(theirs).getByText(`Ask ${friend.name}`)).toBeInTheDocument();
    const mine = within(list).getByRole('group', { name: 'Your characters' });
    expect(within(mine).queryByText(/^Ask/)).toBeNull();
    await user.click(within(theirs).getByRole('option', { name: /Osric/ }));
    expect(api.sendCommand).not.toHaveBeenCalled();
    expect(api.askOrder.mock.calls[0]?.[1]).toEqual({
      command_type: 'parley',
      character_id: 'character-0003',
    });
  });

  it("turns a friend's member off, with the reason, for someone who stepped away", async () => {
    const api = createFakeApi();
    stubRules(api);
    const { snapshot } = friends(false);
    snapshot.presence.away = [
      { user_id: snapshot.user.id, since: '2026-12-23T10:00:00Z', stepped_away: true },
    ];
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Talk' }));
    const osric = await screen.findByRole('option', { name: /Osric/ });
    expect(osric).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText(/^Ask/)).toBeNull();
  });

  it('has no headings when the friend is away', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<EncounterPanel />, { snapshot: friends(true).snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Talk' }));
    const list = await screen.findByRole('listbox', { name: 'Choose a speaker' });
    expect(within(list).queryByRole('group')).not.toBeInTheDocument();
    expect(within(list).getAllByRole('option')).toHaveLength(4);
  });

  it.each([
    ['offers only the door spells of the members the reader orders', false, ['Brenna']],
    ['offers the door spell of a friend who is away too', true, ['Brenna', 'Osric']],
  ])('%s', async (_name, away, casters) => {
    const api = createFakeApi();
    const { snapshot } = friends(away);
    const game = snapshot.game as GameState;
    const { encounter } = game.view;
    if (!encounter) throw new Error('No encounter in the fixture.');
    for (const command of game.commands)
      if (command.command_type === 'evade') command.member_field = 'caster_id';
    game.view.door_targets = [{ ref: 'door-north', direction: 'north', door_open: true }];
    encounter.evade_rejections = {};
    encounter.declarers = game.view.party.map((member) => member.id);
    for (const member of game.view.party)
      member.memorized_spells = ['Brenna', 'Osric'].includes(member.name)
        ? [{ spell_id: 'hold_portal' }]
        : [];
    const door = { kind: 'door', params: { door_effect: 'hold_portal' } };
    stubRules(api);
    const items = [{ id: 'hold_portal', name: 'Hold portal', level: 1, modes: [{ effect: door }] }];
    api.fullCatalog.mockResolvedValue({ catalog: 'spells', total: 1, items } as never);
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Flee' }));
    const rows = await screen.findAllByRole('option', { name: /^Hold portal/i });
    expect(rows.map((row) => /\((.*)\)/.exec(row.textContent)?.[1])).toEqual(casters);
  });
});

describe('turn undead with two turners (#30)', () => {
  /** The encounter with undead, a cleric of Ruth's first in the marching order, and the viewer's cleric last. */
  function twoClerics() {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const viewer = snapshot.user.id;
    const tamsin = game.view.party.find((m) => m.id === 'character-0004');
    if (tamsin) tamsin.class_id = 'cleric';
    for (const seat of game.seats) if (seat.member_id === 'character-0004') seat.user_id = viewer;
    for (const group of game.view.encounter?.groups ?? []) group.categories = ['undead'];
    turning(game, { 'character-0003': [], 'character-0004': [] });
    return snapshot;
  }

  it('turns undead with the one cleric the viewer plays, without asking who', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = twoClerics();
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    const turn = await screen.findByRole('button', { name: 'Turn undead' });
    expect(turn).not.toHaveAttribute('aria-disabled', 'true');
    await user.click(turn);
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      { command_type: 'turn_undead', character_id: 'character-0004' },
      expect.any(Number),
    );
  });

  it('lets a viewer who plays both clerics choose who turns', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = twoClerics();
    const game = snapshot.game as GameState;
    for (const seat of game.seats) if (seat.member_id === 'character-0003') seat.user_id = snapshot.user.id;
    const turn = async () => {
      await user.click(await screen.findByRole('button', { name: 'Turn undead' }));
    };
    api.sendCommand.mockResolvedValue(accepted(game));
    const { user, unmount } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await turn();
    await user.click(await screen.findByRole('option', { name: /Tamsin/ }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      { command_type: 'turn_undead', character_id: 'character-0004' },
      expect.any(Number),
    );
    unmount();
  });

  it('gives bxapi’s reason when no cleric can turn now, and never names a class', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = twoClerics();
    const game = snapshot.game as GameState;
    const asleep = [
      { code: 'session.command.member_incapacitated', params: { character: 'character-0004' } },
    ];
    turning(game, {
      'character-0003': asleep.map((r) => ({ ...r, params: { character: 'character-0003' } })),
      'character-0004': asleep,
    });
    renderWithTable(<EncounterPanel />, { snapshot, api });
    const turn = await screen.findByRole('button', { name: 'Turn undead' });
    expect(turn).toHaveAttribute('aria-disabled', 'true');
    expect(turn).toHaveAccessibleDescription(/Osric/);
    expect(turn).not.toHaveAccessibleDescription(/cleric/i);
  });

  it('does not list a cleric who is dead', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = twoClerics();
    const game = snapshot.game as GameState;
    const tamsin = game.view.party.find((m) => m.id === 'character-0004');
    if (tamsin) tamsin.conditions = ['dead'];
    const encounter = game.view.encounter;
    if (encounter) encounter.declarers = encounter.declarers.filter((id) => id !== 'character-0004');
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    const turn = await screen.findByRole('button', { name: 'Turn undead' });
    await user.click(turn);
    expect(screen.queryByRole('option', { name: /Tamsin/ })).not.toBeInTheDocument();
  });

  it('keeps the button unavailable, with a reason, for a viewer who plays neither cleric', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = twoClerics();
    const game = snapshot.game as GameState;
    const ruth = snapshot.table?.members.find((m) => m.role === 'referee')?.user_id ?? null;
    for (const seat of game.seats) if (seat.member_id === 'character-0004') seat.user_id = ruth;
    renderWithTable(<EncounterPanel />, { snapshot, api });
    const turn = await screen.findByRole('button', { name: 'Turn undead' });
    expect(turn).toHaveAttribute('aria-disabled', 'true');
    expect(turn).toHaveAccessibleDescription(/Osric/);
  });
});

describe('the end of an encounter', () => {
  /** The stage's part in the end of an encounter: the panel while the encounter lasts, and the announcer. */
  function Host() {
    const mode = useGameMode();
    return (
      <main tabIndex={-1}>
        {mode === 'encounter' && <EncounterPanel />}
        <EncounterEndAnnouncer />
      </main>
    );
  }

  const STARTED = {
    event_type: 'encounter_started',
    monster_name: 'goblin',
    count: 2,
    distance_feet: 30,
    party_surprised: false,
    monsters_surprised: false,
  };

  /** A game entry with these events, at the game's revision or at `revision`. */
  function entry(
    game: GameState,
    seq: number,
    events: Array<Record<string, unknown>>,
    revision = game.revision,
  ): FeedEntry {
    return {
      seq,
      created_at: '2026-12-13T18:46:00Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'parley',
      revision,
      session_id: game.session_id,
      events: events.map((event) => ({ code: 'test', visibility: 'player', ...event })),
      messages: [],
    } as unknown as FeedEntry;
  }

  /**
   * Renders the panel over an encounter whose feed already holds one game entry for each list of `history`, then
   * ends the encounter with `end`: the game state arrives first, so the panel closes as it does on the stage, and
   * the entry follows.
   */
  function endEncounter(
    history: Array<Array<Record<string, unknown>>>,
    end: Array<Record<string, unknown>> | null,
    focusPanel = false,
    own = false,
    command = 'parley',
  ) {
    useCombatStage.getState().closeAftermath();
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    // The viewer ended it, in a game with no referee.
    if (own) snapshot.table.kind = 'no_referee';
    let seq = snapshot.feed.entries.at(-1)?.seq ?? 0;
    for (const events of history) {
      seq += 1;
      snapshot.feed.entries.push(entry(game, seq, events));
    }
    const rendered = renderWithTable(<Host />, { snapshot });
    if (focusPanel) screen.getByRole('button', { name: 'Talk' }).focus();
    act(() =>
      rendered.store.getState().receiveGame({ ...game, mode: 'exploring', revision: game.revision + 1 }),
    );
    if (end !== null)
      act(() =>
        rendered.store.getState().receive({
          type: 'feed',
          entry: {
            ...entry(game, seq + 1, end, game.revision + 1),
            command_type: command,
            ...(own ? { user_id: snapshot.user.id } : {}),
          } as FeedEntry,
        }),
      );
    return rendered;
  }

  const region = () => document.querySelector('[aria-live="polite"]');

  it('closes with no summary after a parley, says once how it ended, and moves focus to the stage', async () => {
    endEncounter([[STARTED]], [{ event_type: 'encounter_ended', outcome: 'parley' }], true);
    expect(useCombatStage.getState().aftermath).toBeNull();
    expect(screen.queryByRole('region', { name: 'Encounter' })).toBeNull();
    expect(region()?.textContent).toMatch(/^The party and .+ come to terms\.$/);
    await waitFor(() => expect(document.activeElement?.tagName).toBe('MAIN'));
  });

  it('says it on the line beside the actions, and nowhere else, to the person who ended it in a game with no referee', () => {
    useMapFeedback.setState({ message: null });
    endEncounter([[STARTED]], [{ event_type: 'encounter_ended', outcome: 'evaded' }], false, true);
    expect(useMapFeedback.getState().message?.text).toMatch(/^The party gets away from .+\.$/);
    expect(region()?.textContent ?? '').toBe('');
    useMapFeedback.setState({ message: null });
  });

  it('leaves the end to that line in the card that closes, and still says what else an act did', () => {
    useMapFeedback.setState({ message: null });
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    snapshot.table.kind = 'no_referee';
    const seq = snapshot.feed.entries.at(-1)?.seq ?? 0;
    snapshot.feed.entries.push(entry(game, seq + 1, [STARTED]));
    const { store } = renderWithTable(<EncounterPanel />, { snapshot });
    const receive = (at: number, outcome: string | null, user_id: string) =>
      act(() =>
        store.getState().receive({
          type: 'feed',
          entry: {
            ...entry(
              game,
              seq + at,
              outcome === null
                ? [{ event_type: 'light', code: 'exploration.light.expired', source: 'torch' }]
                : [{ event_type: 'encounter_ended', outcome }],
              game.revision + at,
            ),
            command_type: 'part_ways',
            user_id,
          } as FeedEntry,
        }),
      );
    // The entry comes a moment before the game that closes the card.
    receive(2, 'departed', snapshot.user.id);
    expect(screen.queryByText(/^The party leaves /)).toBeNull();
    receive(3, null, snapshot.user.id);
    expect(screen.getAllByText(/The torch burns out/).length).toBeGreaterThan(0);
  });

  it('leaves the line to a thing whose trap carried the party away, which says the end in its place', () => {
    useMapFeedback.setState({ message: null });
    const end = [{ event_type: 'encounter_ended', outcome: 'departed' }];
    endEncounter([[STARTED]], end, false, true, 'use_feature');
    expect(useMapFeedback.getState().message).toBeNull();
    expect(region()?.textContent ?? '').toBe('');
    endEncounter([[STARTED]], end, false, true, 'part_ways');
    expect(useMapFeedback.getState().message?.text).toMatch(/^The party leaves .+\.$/);
    useMapFeedback.setState({ message: null });
  });

  it('shows the summary of a battle that turned into a chase the party escaped, and announces nothing', () => {
    endEncounter(
      [
        [STARTED],
        [{ event_type: 'battle_started' }],
        [{ event_type: 'battle_round', round: 1 }],
        [{ event_type: 'battle_ended', code: 'battle.ended.fled' }],
      ],
      [{ event_type: 'encounter_ended', outcome: 'evaded' }],
    );
    expect(useCombatStage.getState().aftermath).not.toBeNull();
    expect(region()?.textContent).toBe('');
    act(() => useCombatStage.getState().closeAftermath());
  });

  it('shows the summary of a battle that began and ended in the command that ended the encounter', () => {
    endEncounter(
      [[STARTED]],
      [
        { event_type: 'battle_started' },
        { event_type: 'battle_ended', code: 'battle.ended.victory' },
        { event_type: 'encounter_ended', outcome: 'victory' },
      ],
    );
    expect(useCombatStage.getState().aftermath).not.toBeNull();
    expect(region()?.textContent).toBe('');
    act(() => useCombatStage.getState().closeAftermath());
  });

  it('closes with no summary after an escape from a chase with no battle, and says the party escapes', () => {
    endEncounter(
      [[STARTED]],
      [
        { event_type: 'pursuit', code: 'encounter.pursuit.blocked', round: 2, gap_feet: 40 },
        { event_type: 'encounter_ended', outcome: 'escaped' },
      ],
    );
    expect(useCombatStage.getState().aftermath).toBeNull();
    expect(region()?.textContent).toBe('The party gets away from the goblins.');
  });

  it('closes with no summary when the battle ended before a round resolved, and says how it ended', async () => {
    endEncounter(
      [[STARTED], [{ event_type: 'battle_started' }]],
      [
        { event_type: 'battle_ended', code: 'battle.ended.fled' },
        { event_type: 'encounter_ended', outcome: 'departed' },
      ],
      true,
    );
    expect(useCombatStage.getState().aftermath).toBeNull();
    expect(region()?.textContent).toMatch(/^The party and .+ part ways\.$/);
    await waitFor(() => expect(document.activeElement?.tagName).toBe('MAIN'));
  });

  it('shows the summary of a victory with no battle fought, and announces nothing', () => {
    endEncounter([[STARTED]], [{ event_type: 'encounter_ended', outcome: 'victory' }]);
    expect(useCombatStage.getState().aftermath).not.toBeNull();
    expect(region()?.textContent).toBe('');
    act(() => useCombatStage.getState().closeAftermath());
  });

  it('never counts a battle from an earlier encounter', () => {
    endEncounter(
      [[STARTED], [{ event_type: 'battle_ended', code: 'battle.ended.victory' }], [STARTED]],
      [{ event_type: 'encounter_ended', outcome: 'departed' }],
    );
    expect(useCombatStage.getState().aftermath).toBeNull();
    expect(region()?.textContent).toMatch(/^The party and .+ part ways\.$/);
  });

  it('announces a turning with no battle, and leaves focus alone when it was outside the panel', () => {
    endEncounter([[STARTED]], [{ event_type: 'encounter_ended', outcome: 'turned' }]);
    expect(region()?.textContent).toBe('The party drives off the undead.');
    expect(document.activeElement).toBe(document.body);
  });
});

describe('CombatActions', () => {
  it('fights with the F key', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
    renderWithTable(
      <>
        <ShortcutLayer />
        <ActionBar aria-label="Party actions">
          <CombatActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
    fireEvent.keyDown(window, { key: 'f' });
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'engage_battle' },
        expect.any(Number),
      ),
    );
  });

  it('offers Actions for the next member on the action bar when there is nothing to repeat or suggest', async () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot: fixtureSnapshot('battle', 'player'), api },
    );
    expect(await screen.findByRole('button', { name: /^Actions for Wren/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Declare for Wren:/ })).not.toBeInTheDocument();
  });

  it('shows last round’s action on the action bar disabled, with bxapi’s reason, when bxapi refuses it', async () => {
    const api = createFakeApi();
    stubRules(api);
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(candidates, () => ({
        code: 'battle.declaration.unknown_group',
        params: { character: 'character-0002', group: 'group-0001' },
      })),
    );
    const snapshot = fixtureSnapshot('battle', 'player');
    if (snapshot.declarations)
      snapshot.declarations.previous = {
        'character-0002': { character_id: 'character-0002', action: 'attack', target_group_id: 'group-0001' },
      };
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    const offer = await screen.findByRole('button', { name: /^Declare for Wren: Attack the goblins/ });
    await waitFor(() => expect(offer).toHaveAttribute('aria-disabled', 'true'));
  });

  it('declares the next member’s attack from the action bar in a battle', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    api.declare.mockResolvedValue(snapshot.declarations as never);
    const { user } = renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api, preferences: { suggestActions: true } },
    );
    await user.click(await screen.findByRole('button', { name: /^Declare for Wren:/ }));
    expect(api.declare).toHaveBeenCalledWith(
      expect.any(String),
      'character-0002',
      expect.objectContaining({ target_group_id: 'group-0001' }),
      expect.any(Number),
    );
  });

  it('says who the round waits for only while the board, which says it too, is collapsed', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const declarations = snapshot.declarations;
    if (declarations) {
      declarations.declared = ['character-0001', 'character-0002'];
      declarations.declarations['character-0002'] = {
        action: 'hold',
        character_id: 'character-0002',
      } as never;
    }
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    expect(screen.queryByText(/^Waiting for/)).not.toBeInTheDocument();
    act(() => useCombatUi.setState({ collapsed: true }));
    expect(screen.getByText('Waiting for Ruth (Osric and Tamsin).')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Declare for/ })).not.toBeInTheDocument();
  });

  it("keeps Resolve round unavailable while a declared action won't work", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    if (snapshot.table) snapshot.table.settings.auto_resolve = false;
    const declarations = snapshot.declarations;
    if (!declarations) throw new Error('No declarations in the fixture.');
    declarations.declared = [...declarations.declarers];
    for (const id of declarations.declarers)
      declarations.declarations[id] ??= { action: 'hold', character_id: id } as never;
    declarations.refusals = [
      {
        member_id: 'character-0001',
        code: 'combat.attack.out_of_reach',
        params: { character: 'character-0001', distance_feet: 30 },
      },
    ];
    const { user } = renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    const resolve = screen.getByRole('button', { name: 'Resolve round' });
    expect(resolve).toHaveAttribute('aria-disabled', 'true');
    expect(resolve).toHaveAccessibleDescription(/Brenna needs a different action first\./);
    await user.click(resolve);
    expect(api.resolveRound).not.toHaveBeenCalled();
  });

  it("says the round waits for a changed action, not that it resolves now, when one won't work", () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    if (snapshot.table) snapshot.table.settings.auto_resolve = true;
    const declarations = snapshot.declarations;
    if (!declarations) throw new Error('No declarations in the fixture.');
    declarations.declared = [...declarations.declarers];
    for (const id of declarations.declarers)
      declarations.declarations[id] ??= { action: 'hold', character_id: id } as never;
    declarations.refusals = [
      {
        member_id: 'character-0002',
        code: 'battle.declaration.hide_in_front_rank',
        params: { character: 'character-0002' },
      },
    ];
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    act(() => useCombatUi.setState({ collapsed: true }));
    expect(
      screen.getByText('Wren needs a different action before the round can resolve.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The round resolves now/)).not.toBeInTheDocument();
  });

  it('offers Resolve round when a refusal names a member who can no longer act', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    if (snapshot.table) snapshot.table.settings.auto_resolve = false;
    const declarations = snapshot.declarations;
    if (!declarations) throw new Error('No declarations in the fixture.');
    // Tamsin fell, so she isn't a declarer any more, and a stale refusal still names her. The board agrees.
    declarations.declarers = declarations.declarers.filter((id) => id !== 'character-0004');
    declarations.declared = [...declarations.declarers];
    for (const id of declarations.declarers)
      declarations.declarations[id] ??= { action: 'hold', character_id: id } as never;
    declarations.refusals = [
      {
        member_id: 'character-0004',
        code: 'combat.attack.out_of_reach',
        params: { character: 'character-0004', distance_feet: 30 },
      },
    ];
    renderWithTable(
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>,
      { snapshot, api },
    );
    const resolve = screen.getByRole('button', { name: 'Resolve round' });
    expect(resolve).not.toHaveAttribute('aria-disabled');
  });
});

describe('resolveRoundReason', () => {
  const allowed = { allowed: true, reason: null };
  const early = { allowed: false, reason: 'Only a referee can resolve the round sooner.' };

  it('passes on the permission reason when the user may not resolve the round', () => {
    const denied = { allowed: false, reason: 'Sam is the caller.' };
    expect(resolveRoundReason({ canResolve: denied, canResolveEarly: early, auto: false, waiting: [] })).toBe(
      denied.reason,
    );
  });

  it("names who needs a different action when one won't work", () => {
    expect(
      resolveRoundReason({
        canResolve: allowed,
        canResolveEarly: early,
        auto: false,
        waiting: [],
        refused: ['Brenna'],
      }),
    ).toBe('Brenna needs a different action first.');
    expect(
      resolveRoundReason({
        canResolve: allowed,
        canResolveEarly: early,
        auto: false,
        waiting: [],
        refused: ['Brenna', 'Wren'],
      }),
    ).toBe('Brenna and Wren need different actions first.');
  });

  it('says what the round waits for with automatic resolution on', () => {
    expect(
      resolveRoundReason({ canResolve: allowed, canResolveEarly: early, auto: true, waiting: ['Wren'] }),
    ).toBe('Not everyone has declared.');
  });

  it('tells a caller to wait, and a referee to resolve now, while someone has not declared', () => {
    expect(
      resolveRoundReason({ canResolve: allowed, canResolveEarly: early, auto: false, waiting: ['Wren'] }),
    ).toBe(early.reason);
    expect(
      resolveRoundReason({
        canResolve: allowed,
        canResolveEarly: allowed,
        auto: false,
        waiting: ['character-0003', 'character-0004'],
      }),
    ).toBe('Not everyone has declared.');
  });

  it('gives no reason once everyone has declared', () => {
    expect(
      resolveRoundReason({ canResolve: allowed, canResolveEarly: early, auto: false, waiting: [] }),
    ).toBeNull();
  });
});

describe('spawnMissing', () => {
  it('names the first value the form lacks', () => {
    expect(spawnMissing(null, null, null)).toBe('Choose a monster to add.');
    expect(spawnMissing('goblin', null, null)).toBe('Enter how many monsters to add.');
    expect(spawnMissing('goblin', 2, null)).toBe('Enter how far away the monsters appear.');
    expect(spawnMissing('goblin', 2, 40)).toBeNull();
  });
});

describe('Give items', () => {
  const ruth = 'usr_TiMm-VfZAE76oq3tfbEp1w';

  async function options(user: { click: (el: Element) => Promise<void> }, name: string): Promise<string[]> {
    await user.click(screen.getByRole('combobox', { name }));
    const list = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    return list;
  }

  it('starts From on the one character the player controls and leaves that character out of To', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    game.seats = game.seats.map((s) => (s.member_id === 'character-0001' ? { ...s, user_id: ruth } : s));
    const { user } = renderWithTable(<ItemBar />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Give items' }));
    expect(screen.getByRole('combobox', { name: 'From' })).toHaveTextContent('Wren');
    expect(await options(user, 'To')).toEqual(['Brenna', 'Osric', 'Tamsin']);
  });

  it('follows the characters the player controls when the seats change after the panel opens', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const { user, store } = renderWithTable(<ItemBar />, { snapshot, api });
    act(() => {
      store.getState().receive({
        type: 'game',
        game: {
          ...game,
          seats: game.seats.map((s) => (s.member_id === 'character-0001' ? { ...s, user_id: ruth } : s)),
        },
      });
    });
    await user.click(screen.getByRole('button', { name: 'Give items' }));
    expect(screen.getByRole('combobox', { name: 'From' })).toHaveTextContent('Wren');
    expect(await options(user, 'To')).toEqual(['Brenna', 'Osric', 'Tamsin']);
  });

  it.each(['To', 'From'] as const)('asks for another member when the one in %s falls', async (field) => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'referee');
    const { user, store } = renderWithTable(<ItemBar />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Give items' }));
    const choose = async (name: string, member: string) => {
      await user.click(screen.getByRole('combobox', { name }));
      await user.click(await screen.findByRole('option', { name: member }));
    };
    await choose('From', 'Wren');
    await choose('To', 'Osric');
    const gold = screen.getByRole('spinbutton', { name: 'Gold pieces' });
    await user.clear(gold);
    await user.type(gold, '1');
    const give = screen.getByRole('button', { name: 'Give' });
    await waitFor(() => expect(give).toBeEnabled());

    const after = structuredClone(snapshot.game as GameState);
    const id = after.view.party.find((m) => m.name === (field === 'To' ? 'Osric' : 'Wren'))?.id;
    const encounter = after.view.encounter;
    if (!encounter) throw new Error('No encounter in the fixture.');
    encounter.declarers = encounter.declarers.filter((entry) => entry !== id);
    act(() => store.setState({ game: after }));
    expect(screen.getByRole('combobox', { name: field })).toHaveTextContent('Choose a party member');
    expect(give).toHaveAttribute('aria-disabled', 'true');
    expect(give).toHaveAccessibleDescription('Choose a party member.');
    await user.click(give);
    expect(api.sendCommand).not.toHaveBeenCalled();
  });
});

describe('fleeing', () => {
  const noFood = { code: 'encounter.evade.nothing_to_drop', params: { drop: 'food' } };
  const stuck = {
    code: 'encounter.evade.cannot_move',
    params: { character: 'character-0001', reason: 'entangled' },
  };
  const overloaded = {
    code: 'encounter.evade.cannot_move',
    params: { character: 'character-0002', reason: 'overloaded' },
  };

  type Rejections = NonNullable<GameState['view']['encounter']>['evade_rejections'];
  type Rejection = NonNullable<Rejections[string]>[number];

  function withRejections(rejections: Rejections) {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const encounter = snapshot.game?.view.encounter;
    if (!encounter) throw new Error('No encounter in the fixture.');
    encounter.evade_rejections = rejections;
    return snapshot;
  }

  function text(rejection: Rejection, snapshot: ReturnType<typeof withRejections>) {
    const view = snapshot.game?.view;
    if (!view) throw new Error('No view.');
    return describeRejection(
      { code: rejection.code, params: rejection.params as ParamMap },
      contextFromPlayerView(view),
    );
  }

  it('disables only the drops that bxapi would refuse, with the reason', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withRejections({ none: [], treasure: [], food: [noFood] });
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Flee' }));
    const menu = await screen.findByRole('listbox', { name: 'How to flee' });
    const food = within(menu).getByRole('option', { name: /Drop food/ });
    expect(food).toHaveAttribute('aria-disabled', 'true');
    expect(food).toHaveTextContent(text(noFood, snapshot));
    const coins = within(menu).getByRole('option', { name: 'Scatter every coin' });
    expect(coins).not.toHaveAttribute('aria-disabled', 'true');
    expect(within(menu).getByRole('option', { name: /Run/ })).not.toHaveAttribute('aria-disabled', 'true');
  });

  function withBar(snapshot: ReturnType<typeof withRejections>) {
    const api = createFakeApi();
    stubRules(api);
    return renderWithTable(
      <>
        <ShortcutLayer />
        <EncounterPanel />
        <ActionBar aria-label="Party actions">
          <CombatActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
  }

  it('keeps Flee available while a drop works, and has none of the party’s choices on the action bar', async () => {
    const snapshot = withRejections({ none: [overloaded], treasure: [], food: [overloaded] });
    const { user } = withBar(snapshot);
    const bar = screen.getByRole('toolbar', { name: 'Party actions' });
    for (const name of [/^Talk/, /^Wait/, /^Flee/, /^Fight/])
      expect(within(bar).queryByRole('button', { name })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Flee' }));
    const menu = await screen.findByRole('listbox', { name: 'How to flee' });
    expect(within(menu).getByRole('option', { name: /Run/ })).toHaveTextContent(text(overloaded, snapshot));
  });

  it('opens the list of speakers from the T key', async () => {
    withBar(withRejections({}));
    fireEvent.keyDown(window, { key: 't' });
    expect(await screen.findByRole('listbox', { name: 'Choose a speaker' })).toBeInTheDocument();
  });

  it('opens the same menu from the Shift+F key', async () => {
    const snapshot = withRejections({ none: [overloaded], treasure: [], food: [overloaded] });
    withBar(snapshot);
    fireEvent.keyDown(window, { key: 'F', shiftKey: true });
    expect(await screen.findByRole('listbox', { name: 'How to flee' })).toBeInTheDocument();
  });

  it('disables Flee with the reason when no way to flee works', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withRejections({ none: [stuck], treasure: [stuck], food: [stuck, noFood] });
    renderWithTable(<EncounterPanel />, { snapshot, api });
    const flee = screen.getByRole('button', { name: 'Flee' });
    expect(flee).toHaveAttribute('aria-disabled', 'true');
    expect(flee).toHaveAccessibleDescription(text(stuck, snapshot));
  });

  describe('through an open door', () => {
    function withDoor() {
      const api = createFakeApi();
      stubRules(api);
      const snapshot = withRejections({});
      const game = snapshot.game as GameState;
      game.view.door_targets = [
        { ref: 'door-north', direction: 'north', door_open: true },
        { ref: 'door-east', direction: 'east', door_open: false },
      ];
      api.sendCommand.mockResolvedValue(accepted(game));
      return { api, snapshot, game };
    }

    it('offers a door only while it is open, and sends the choice with the direction', async () => {
      const { api, snapshot, game } = withDoor();
      const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
      await user.click(screen.getByRole('button', { name: 'Flee' }));
      const menu = await screen.findByRole('listbox', { name: 'How to flee' });
      const door = within(menu).getByRole('group', { name: 'Through the north door' });
      expect(within(menu).queryByRole('group', { name: 'Through the east door' })).toBeNull();
      expect(within(door).getAllByRole('option')).toHaveLength(2);
      await user.click(within(door).getByRole('option', { name: 'Close it' }));
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'evade', drop: 'none', through: 'north' },
        game.revision,
      );
    });

    it('wedges the door shut with a spike', async () => {
      const { api, snapshot, game } = withDoor();
      const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
      await user.click(screen.getByRole('button', { name: 'Flee' }));
      await user.click(await screen.findByRole('option', { name: 'Wedge it shut' }));
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'evade', drop: 'none', through: 'north', spike: true },
        game.revision,
      );
    });

    it('lists no door when none stands open', async () => {
      const api = createFakeApi();
      stubRules(api);
      const snapshot = withRejections({});
      const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
      await user.click(screen.getByRole('button', { name: 'Flee' }));
      const menu = await screen.findByRole('listbox', { name: 'How to flee' });
      expect(within(menu).queryByRole('group')).toBeNull();
      expect(within(menu).getAllByRole('option')).toHaveLength(3);
    });

    it('keeps the door rows enabled when a way to run is refused', async () => {
      const { api, snapshot } = withDoor();
      const encounter = snapshot.game?.view.encounter;
      if (!encounter) throw new Error('No encounter.');
      encounter.evade_rejections = { none: [], treasure: [], food: [noFood] };
      const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
      await user.click(screen.getByRole('button', { name: 'Flee' }));
      const menu = await screen.findByRole('listbox', { name: 'How to flee' });
      const door = within(menu).getByRole('group', { name: 'Through the north door' });
      for (const option of within(door).getAllByRole('option'))
        expect(option).not.toHaveAttribute('aria-disabled', 'true');
    });
  });

  it('refuses nothing from an empty map', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withRejections({});
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Flee' }));
    const menu = await screen.findByRole('listbox', { name: 'How to flee' });
    for (const option of within(menu).getAllByRole('option'))
      expect(option).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('names the member who is carrying too much, or held, in the flee menu', async () => {
    const api = createFakeApi();
    stubRules(api);
    // osrlib 2.14.0 names the member with either reason.
    const heavy = {
      code: 'encounter.evade.cannot_move',
      params: { character: 'character-0002', reason: 'overloaded' },
    };
    const held = {
      code: 'encounter.evade.cannot_move',
      params: { character: 'character-0001', reason: 'entangled' },
    };
    const snapshot = withRejections({ none: [heavy], treasure: [], food: [held] });
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Flee' }));
    const menu = await screen.findByRole('listbox', { name: 'How to flee' });
    expect(within(menu).getByRole('option', { name: /Run/ })).toHaveTextContent(
      'Wren is carrying too much to run.',
    );
    expect(within(menu).getByRole('option', { name: /Drop food/ })).toHaveTextContent('Brenna is held.');
  });
});

describe('the chase names its pursuers', () => {
  type Group = NonNullable<GameState['view']['encounter']>['groups'][number];

  /** The encounter fixture in a chase, with the goblins and the groups a test adds after them. */
  function chase(goblins: Partial<Group>, ...others: Array<Partial<Group>>) {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const encounter = snapshot.game?.view.encounter;
    const [first] = encounter?.groups ?? [];
    if (!encounter || !first) throw new Error('No goblins in the fixture.');
    encounter.pursuit_gap_feet = 60;
    encounter.evade_rejections = {};
    encounter.groups = [
      { ...first, ...goblins },
      ...others.map((other, i) => ({ ...first, id: `group-000${i + 2}`, members: [], ...other })),
    ];
    return snapshot;
  }

  const ogre: Partial<Group> = { label: 'ogre', label_plural: 'ogres', count: 1, distance_feet: 80 };

  function heading(snapshot: ReturnType<typeof chase>) {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<EncounterPanel />, { snapshot, api });
    return screen.getByRole('heading', { level: 2 });
  }

  it('names one pursuing group, with the verb its count takes', () => {
    expect(heading(chase({ pursuing: true }))).toHaveTextContent('The goblins give chase');
  });

  it('names a single monster and a named one with gives', () => {
    expect(heading(chase({ pursuing: true, count: 1 }))).toHaveTextContent('The goblin gives chase');
  });

  it('names a monster with a proper name without an article', () => {
    expect(
      heading(chase({ pursuing: true, label: 'Gashnak One-Ear', label_plural: 'Gashnak One-Ear', count: 1 })),
    ).toHaveTextContent('Gashnak One-Ear gives chase');
  });

  it('names every pursuing group', () => {
    expect(heading(chase({ pursuing: true }, { ...ogre, pursuing: true }))).toHaveTextContent(
      'The goblins and the ogre give chase',
    );
  });

  it('keeps today’s heading, and shows nobody left behind, on a view that lacks the field', () => {
    const snapshot = chase({});
    for (const group of snapshot.game?.view.encounter?.groups ?? [])
      delete (group as { pursuing?: boolean }).pursuing;
    expect(heading(snapshot)).toHaveTextContent('The party flees');
    expect(screen.queryByText('Left behind')).not.toBeInTheDocument();
  });

  it('marks a group that stopped pursuing as left behind, with its distance, and leaves the pursuers unmarked', () => {
    const snapshot = chase({ pursuing: false, distance_feet: 160 }, { ...ogre, pursuing: true });
    expect(heading(snapshot)).toHaveTextContent('The ogre gives chase');
    const [goblins, theOgre] = within(
      screen.getByRole('list', { name: 'Groups the party meets' }),
    ).getAllByRole('listitem');
    expect(goblins).toHaveTextContent(/Goblins.*Left behind.*160 feet away/);
    expect(theOgre).not.toHaveTextContent('Left behind');
  });

  it('marks nobody left behind outside a chase', () => {
    const snapshot = chase({ pursuing: false });
    const encounter = snapshot.game?.view.encounter;
    if (encounter) encounter.pursuit_gap_feet = null;
    expect(heading(snapshot)).toHaveTextContent(/^The party meets$/);
    expect(screen.queryByText('Left behind')).not.toBeInTheDocument();
  });

  it('shows the chase as it stood before a round until that round’s playback rests (C-14)', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = chase({ pursuing: true }, { ...ogre, pursuing: true });
    const game = snapshot.game as GameState;
    const { user, store } = renderWithTable(<EncounterPanel />, { snapshot, api });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'The goblins and the ogre give chase',
    );
    const encounter = game.view.encounter;
    if (!encounter) throw new Error('No encounter.');
    const after = {
      ...encounter,
      pursuit_gap_feet: 70,
      groups: encounter.groups.map((g) =>
        g.id === 'group-0001' ? { ...g, pursuing: false, distance_feet: 160 } : { ...g, distance_feet: 70 },
      ),
    };
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: {
          kind: 'game',
          seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
          created_at: '2026-11-28T05:20:00Z',
          user_id: null,
          visibility: 'everyone',
          to: [],
          command_type: 'wait',
          revision: game.revision + 1,
          session_id: game.session_id,
          events: [
            {
              event_type: 'group_moved',
              code: 'battle.group.moved',
              visibility: 'player',
              group_id: 'group-0002',
              label: 'goblin',
              label_plural: 'goblins',
              count: 2,
              distance_feet: 70,
              ranks: [],
              front_rank: [],
              group_front_ranks: {},
            },
          ],
          messages: ['The ogre is 70 feet away.'],
        },
      });
      store.getState().receive({
        type: 'game',
        game: { ...game, revision: game.revision + 1, view: { ...game.view, encounter: after } },
      });
    });
    // The round is playing: the heading, the cards, and the banner still show the round before.
    const skip = await screen.findByRole('button', { name: 'Skip' });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'The goblins and the ogre give chase',
    );
    expect(screen.queryByText('Left behind')).not.toBeInTheDocument();
    expect(screen.getByText('The pursuers are 60 feet behind')).toBeInTheDocument();
    await user.click(skip);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('The ogre gives chase');
    expect(screen.getByText('Left behind')).toBeInTheDocument();
    expect(screen.getByText('The pursuers are 70 feet behind')).toBeInTheDocument();
  });
});

describe('holding the view through a playback', () => {
  type Group = NonNullable<GameState['view']['encounter']>['groups'][number];

  /** The game entry for a round in which the ogre moves, which gives the playback one beat. */
  function roundEntry(snapshot: ReturnType<typeof fixtureSnapshot>, game: GameState, offset: number) {
    return {
      type: 'feed' as const,
      entry: {
        kind: 'game' as const,
        seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + offset,
        created_at: '2026-11-28T05:20:00Z',
        user_id: null,
        visibility: 'everyone' as const,
        to: [],
        command_type: 'wait',
        revision: game.revision + offset,
        session_id: game.session_id,
        events: [
          {
            event_type: 'group_moved',
            code: 'battle.group.moved',
            visibility: 'player',
            group_id: 'group-0002',
            distance_feet: 70,
          },
        ] as never,
        messages: ['The ogre is 70 feet away.'],
      },
    };
  }

  it('holds the round before for a second round that lands in the same render as the first (#B-6)', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const encounter = game.view.encounter;
    const [goblins] = encounter?.groups ?? [];
    if (!encounter || !goblins) throw new Error('No goblins in the fixture.');
    const ogre: Group = { ...goblins, id: 'group-0002', label: 'ogre', label_plural: 'ogres', count: 1 };
    const stage = (goblinsPursue: boolean, ogrePursues: boolean, gap: number) => ({
      ...encounter,
      pursuit_gap_feet: gap,
      evade_rejections: {},
      groups: [
        { ...goblins, pursuing: goblinsPursue },
        { ...ogre, pursuing: ogrePursues },
      ],
    });
    game.view.encounter = stage(true, true, 60);
    const { user, store } = renderWithTable(<EncounterPanel />, { snapshot, api });
    const title = () => screen.getByRole('heading', { level: 2 });
    expect(title()).toHaveTextContent('The goblins and the ogre give chase');
    // Two rounds arrive together: the goblins stop in the first, and the ogre stops in the second.
    act(() => {
      store.getState().receive(roundEntry(snapshot, game, 1));
      store.getState().receive({
        type: 'game',
        game: {
          ...game,
          revision: game.revision + 1,
          view: { ...game.view, encounter: stage(false, true, 70) },
        },
      });
      store.getState().receive(roundEntry(snapshot, game, 2));
      store.getState().receive({
        type: 'game',
        game: {
          ...game,
          revision: game.revision + 2,
          view: { ...game.view, encounter: stage(false, false, 80) },
        },
      });
    });
    // The first round plays: the view from before it.
    await screen.findByRole('button', { name: 'Skip' });
    expect(title()).toHaveTextContent('The goblins and the ogre give chase');
    // The second round plays next: the view from before it, which is after the first round.
    await user.click(screen.getByRole('button', { name: 'Step forward' }));
    expect(title()).toHaveTextContent('The ogre gives chase');
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(title()).toHaveTextContent('The party flees');
  });

  it('holds the referee’s monster roster with the cards while a round plays, and releases it at rest', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'referee');
    const game = snapshot.game as GameState;
    const encounter = game.view.encounter;
    const referee = game.referee;
    const [goblins] = encounter?.groups ?? [];
    if (!encounter || !referee?.encounter || !goblins) throw new Error('No goblins in the fixture.');
    const ogre: Group = { ...goblins, id: 'group-0002', label: 'ogre', label_plural: 'ogres', count: 1 };
    game.view.encounter = { ...encounter, groups: [goblins, { ...ogre, distance_feet: 20 }] };
    const ogreMonster = referee.monsters[0];
    if (!ogreMonster) throw new Error('No monsters in the fixture.');
    game.referee = {
      ...referee,
      encounter: {
        ...referee.encounter,
        groups: [
          ...referee.encounter.groups,
          {
            ...referee.encounter.groups[0],
            id: 'group-0002',
            label: 'ogre',
            label_plural: 'ogres',
            monster_ids: ['monster-0009'],
            distance_feet: 20,
          },
        ] as typeof referee.encounter.groups,
      },
      monsters: [...referee.monsters, { ...ogreMonster, id: 'monster-0009', current_hp: 9, max_hp: 9 }],
    };
    const { user, store } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByText('Monsters and referee tools'));
    const roster = () => screen.getByLabelText('Referee monster roster');
    const ogreHead = () => within(roster()).getByText(/^Ogre$/i).parentElement;
    expect(ogreHead()).toHaveTextContent("20'");
    const after = game.view.encounter;
    const afterReferee = game.referee;
    act(() => {
      store.getState().receive(roundEntry(snapshot, game, 1));
      store.getState().receive({
        type: 'game',
        game: {
          ...game,
          revision: game.revision + 1,
          view: {
            ...game.view,
            encounter: {
              ...after,
              groups: after.groups.map((g) => (g.id === 'group-0002' ? { ...g, distance_feet: 70 } : g)),
            },
          },
          referee: {
            ...afterReferee,
            monsters: afterReferee.monsters.map((m) =>
              m.id === 'monster-0009' ? { ...m, current_hp: 0 } : m,
            ),
          },
        },
      });
    });
    // The round plays: the roster still shows where the ogre stood and that it stood.
    const skip = await screen.findByRole('button', { name: 'Skip' });
    expect(ogreHead()).toHaveTextContent("20'");
    expect(roster().querySelectorAll('[data-dead]')).toHaveLength(0);
    await user.click(skip);
    expect(ogreHead()).toHaveTextContent("70'");
    expect(roster().querySelectorAll('[data-dead]')).toHaveLength(1);
  });
});

describe('Use an item', () => {
  it('never sends a target chosen for another item', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const wren = game.view.party.find((m) => m.id === 'character-0002');
    if (!wren) throw new Error('No Wren.');
    wren.inventory = {
      ...wren.inventory,
      items: [
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0001',
          display: 'a wand',
          template_id: 'wand_of_fire_balls',
          quantity: 1,
        },
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0002',
          display: 'a potion',
          template_id: 'potion_of_healing',
          quantity: 1,
        },
      ],
    };
    game.seats = game.seats.map((s) =>
      s.member_id === 'character-0001' ? { ...s, user_id: 'someone-else' } : s,
    );
    api.sendCommand.mockResolvedValue(accepted(game));
    const { user } = renderWithTable(<ItemBar />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Use an item' }));
    // Aim the wand at the goblins, then switch to the potion.
    await user.click(screen.getByRole('combobox', { name: 'Target' }));
    await user.click(await screen.findByRole('option', { name: /^At the goblins/ }));
    await user.click(screen.getByRole('combobox', { name: 'Item' }));
    await user.click(await screen.findByRole('option', { name: /potion/i }));
    await user.click(screen.getByRole('button', { name: /^Use a potion/ }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        command_type: 'use_item',
        item_id: 'magic-item-0002',
        target_id: 'character-0002',
      }),
      expect.any(Number),
    );
  });
});

describe('Drop items', () => {
  it('never sends an item that has left the pack while the popover is open', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const torch = { instance_type: 'item', quantity: 1, template: { id: 'torch', name: 'Torch' } };
    const rope = { instance_type: 'item', quantity: 1, template: { id: 'rope_50ft', name: 'Rope' } };
    const withItems = (items: unknown[]) =>
      game.view.party.map((m) =>
        m.id === 'character-0002' ? { ...m, inventory: { ...m.inventory, items } } : m,
      );
    game.view.party = withItems([torch, rope]);
    game.seats = game.seats.map((s) =>
      s.member_id === 'character-0001' ? { ...s, user_id: 'someone-else' } : s,
    );
    api.sendCommand.mockResolvedValue(accepted(game));
    const { user, store } = renderWithTable(<ItemBar />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Drop items' }));
    await user.click(screen.getByRole('checkbox', { name: /torch/i }));
    await user.click(screen.getByRole('checkbox', { name: /rope/i }));
    // The torch is given away while the popover is open.
    act(() => {
      store
        .getState()
        .receive({ type: 'game', game: { ...game, view: { ...game.view, party: withItems([rope]) } } });
    });
    await user.click(screen.getByRole('button', { name: 'Drop' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ command_type: 'drop_items', item_ids: ['rope_50ft'] }),
      expect.any(Number),
    );
  });
});

describe('a choice that goes away while its popover is open', () => {
  const potion = (id: string) => ({
    instance_type: 'magic_item',
    instance_id: id,
    display: 'a potion',
    template_id: 'potion_of_healing',
    quantity: 1,
  });

  /** The encounter with a potion on Wren and one on Brenna, whom a referee acts for. */
  function open() {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'referee');
    const game = snapshot.game as GameState;
    for (const [id, item] of [
      ['character-0001', 'magic-item-0001'],
      ['character-0002', 'magic-item-0002'],
    ] as const) {
      const member = game.view.party.find((m) => m.id === id);
      if (member) member.inventory = { ...member.inventory, items: [potion(item)] as never };
    }
    const view = renderWithTable(<ItemBar />, { snapshot, api });
    const change = (edit: (next: GameState) => void) => {
      const next = structuredClone(view.store.getState().game as GameState);
      edit(next);
      act(() => view.store.setState({ game: next }));
    };
    const fall = (id: string) =>
      change((next) => {
        const encounter = next.view.encounter;
        if (encounter) encounter.declarers = encounter.declarers.filter((entry) => entry !== id);
      });
    const choose = async (field: string, name: RegExp) => {
      await view.user.click(screen.getByRole('combobox', { name: field }));
      await view.user.click(await screen.findByRole('option', { name }));
    };
    return { ...view, api, change, fall, choose };
  }

  it.each(['Use an item', 'Drop items'])('asks who acts again when the member falls, in %s', async (name) => {
    const { user, api, fall, choose } = open();
    await user.click(screen.getByRole('button', { name }));
    await choose('Who', /^Wren$/);
    if (name === 'Drop items') await user.click(screen.getByRole('checkbox', { name: /potion/i }));
    fall('character-0002');
    expect(screen.getByRole('combobox', { name: 'Who' })).toHaveTextContent('Choose a party member');
    const drop = screen.queryByRole('button', { name: 'Drop' });
    if (name === 'Drop items') expect(drop).toHaveAccessibleDescription('Choose a party member.');
    expect(screen.queryByRole('button', { name: /^Use a potion/ })).not.toBeInTheDocument();
    expect(api.sendCommand).not.toHaveBeenCalled();
    await choose('Who', /^Brenna$/);
    if (name === 'Use an item') expect(screen.getByRole('button', { name: /^Use a potion/ })).toBeEnabled();
    else expect(screen.getByRole('checkbox', { name: /potion/i })).not.toBeChecked();
  });

  it('asks for another target when the one who would drink falls', async () => {
    const { user, api, fall, choose } = open();
    await user.click(screen.getByRole('button', { name: 'Use an item' }));
    await choose('Who', /^Wren$/);
    await choose('Who drinks it', /^Give it to Brenna$/);
    fall('character-0001');
    expect(screen.getByRole('combobox', { name: 'Who drinks it' })).toHaveTextContent('Choose a target');
    const use = screen.getByRole('button', { name: /^Use a potion/ });
    expect(use).toHaveAttribute('aria-disabled', 'true');
    expect(use).toHaveAccessibleDescription('Choose a target.');
    await user.click(use);
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('asks for another item when the one on screen leaves the pack', async () => {
    const { user, change, choose } = open();
    change((next) => {
      const wren = next.view.party.find((m) => m.id === 'character-0002');
      (wren?.inventory.items as unknown[]).push(potion('magic-item-0003'));
    });
    await user.click(screen.getByRole('button', { name: 'Use an item' }));
    await choose('Who', /^Wren$/);
    change((next) => {
      const wren = next.view.party.find((m) => m.id === 'character-0002');
      (wren?.inventory.items as unknown[]).shift();
    });
    expect(screen.getByRole('combobox', { name: 'Item' })).toHaveTextContent('Choose an item');
    expect(screen.getByRole('button', { name: /^Use/, description: 'Choose an item.' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

describe('the announcement of a meeting', () => {
  function meeting(seq: number, userId: string | null, text: string, type = 'encounter_started'): FeedEntry {
    return {
      seq,
      created_at: '2026-12-13T18:46:00Z',
      user_id: userId,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'move_party',
      revision: 1,
      session_id: 'session',
      events: [
        {
          event_type: type,
          code: 'test',
          visibility: 'player',
          monster_name: 'goblin',
          count: 3,
          distance_feet: 30,
          party_surprised: false,
          monsters_surprised: false,
          outcome: 'departed',
        },
        {
          event_type: 'journal_entry_added',
          code: 'test',
          visibility: 'player',
          rounds: 1,
          text,
          speaker: null,
        },
      ],
      messages: [],
    } as unknown as FeedEntry;
  }

  it("is read once to the player whose move met the creatures, with the journal's entry, and an older one isn't read", () => {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const last = snapshot.feed.entries.at(-1)?.seq ?? 0;
    snapshot.feed.entries.push(meeting(last + 1, null, 'An old meeting.'));
    const { container, store } = renderWithTable(<MeetingAnnouncer />, { snapshot });
    const region = container.querySelector('[aria-live="polite"]');
    expect(region).toBeEmptyDOMElement();
    const self = store.getState().user?.id ?? null;
    act(() =>
      store
        .getState()
        .receive({ type: 'feed', entry: meeting(last + 2, self, 'The heap of rags breathes.') }),
    );
    expect(region).toHaveTextContent(
      /^The party meets 3 goblins, 30 feet away\. Journal entry\. The heap of rags breathes\.$/,
    );
    act(() =>
      store
        .getState()
        .receive({ type: 'feed', entry: meeting(last + 3, self, 'The rags lie still.', 'encounter_ended') }),
    );
    expect(region).not.toHaveTextContent('The rags lie still.');
  });
});

describe('focus as an encounter begins', () => {
  /** A room's button that the encounter takes away, and the panel that the encounter brings. */
  function Screen({ keep = false }: { keep?: boolean }) {
    const met = useGameMode() === 'encounter';
    return (
      <>
        <MeetingAnnouncer />
        {(keep || !met) && <button>Go through</button>}
        {met && <EncounterPanel />}
      </>
    );
  }

  function begin(keep: boolean) {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const met = snapshot.game as GameState;
    snapshot.game = { ...met, mode: 'exploring', revision: met.revision - 1 };
    const { store } = renderWithTable(<Screen keep={keep} />, { snapshot, api });
    screen.getByRole('button', { name: 'Go through' }).focus();
    act(() => store.getState().receive({ type: 'game', game: met }));
  }

  it('moves to the heading when the control that had it is gone', async () => {
    begin(false);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'The party meets' })).toHaveFocus());
  });

  it('stays on a control that is still there', async () => {
    begin(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByRole('button', { name: 'Go through' })).toHaveFocus();
  });

  it('stays where it is on a page that loads into an encounter', async () => {
    const api = createFakeApi();
    stubRules(api);
    renderWithTable(<Screen />, { snapshot: fixtureSnapshot('encounter', 'player'), api });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.body).toHaveFocus();
  });
});

describe('focus as an encounter closes from a list that the panel opened', () => {
  /** The panel while the encounter lasts, the room's title, and a control outside both. */
  function Screen() {
    const met = useGameMode() === 'encounter';
    return (
      <>
        <button>Zoom in</button>
        <h2 tabIndex={-1} data-scene-title="">
          Gatehouse stair
        </h2>
        {met && <EncounterPanel />}
      </>
    );
  }

  /** Opens **Flee**, does `before`, and ends the encounter while the list is still in the page. */
  async function runAway(before: () => void) {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = fixtureSnapshot('encounter', 'player');
    const game = snapshot.game as GameState;
    const { store } = renderWithTable(<Screen />, { snapshot, api });
    fireEvent.click(screen.getByRole('button', { name: 'Flee' }));
    const run = await screen.findByRole('option', { name: 'Run' });
    act(() => run.focus());
    act(before);
    const seq = (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1;
    const ended = {
      seq,
      created_at: '2026-12-13T18:46:00Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'evade',
      revision: game.revision + 1,
      session_id: game.session_id,
      events: [{ code: 'test', visibility: 'player', event_type: 'encounter_ended', outcome: 'evaded' }],
      messages: [],
    } as unknown as FeedEntry;
    act(() => {
      store.getState().receiveGame({ ...game, mode: 'exploring', revision: game.revision + 1 });
      store.getState().receive({ type: 'feed', entry: ended });
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  }

  it('moves to the room when the list still had it', async () => {
    await runAway(() => {});
    expect(screen.getByRole('heading', { name: 'Gatehouse stair' })).toHaveFocus();
  });

  it('moves to the room when the list had closed and the button had not taken it back', async () => {
    await runAway(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(screen.getByRole('heading', { name: 'Gatehouse stair' })).toHaveFocus();
  });

  it('stays on a control outside the panel that the reader has moved to', async () => {
    await runAway(() => screen.getByRole('button', { name: 'Zoom in' }).focus());
    expect(screen.getByRole('button', { name: 'Zoom in' })).toHaveFocus();
  });
});
