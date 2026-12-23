import type { DeclarationsState, FeedEntry } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ShortcutLayer, useCombatStage, type TableStore } from '@/app';
import { ActionBar, Dialog } from '@/ui';
import { BattleBoard, resolveNowText, roundStartNote } from './BattleBoard';
import { CombatActions } from './CombatActions';
import { BRENNA, HILD, MIREL, MIREL_HP, WREN, withCompany } from './company.fixtures';
import { resetJudgements } from './judge';
import { acceptAll } from './judge.fixtures';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { resetRowOrder } from './rowOrder';
import { resetCombatUi } from './state';
import { waitingNames } from './waiting';

function board(
  snapshot: Snapshot,
  preferences: NonNullable<Parameters<typeof renderWithTable>[1]>['preferences'] = {},
) {
  const api = createFakeApi();
  api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.rules.mockImplementation(async () => ({ abilities: [], thief_skills: [], progression: [] }) as never);
  return Object.assign(renderWithTable(<BattleBoard />, { snapshot, api, preferences }), { api });
}

function row(name: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByText(name, { exact: true }));
  if (!item) throw new Error(`No row for ${name}.`);
  return item;
}

function rowNames(): string[] {
  const names = ['Brenna', 'Wren', 'Hild', 'Mirel', 'Osric', 'Tamsin', 'Garrick'];
  return screen
    .getAllByRole('listitem')
    .flatMap((li) => names.find((name) => within(li).queryByText(name, { exact: true })) ?? []);
}

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetQuickActions();
  resetJudgements();
  resetRowOrder();
});

/** The declarations after a round, for the next one: nobody has declared, and these are the round's. */
function nextRound(
  declarations: DeclarationsState,
  previous: DeclarationsState['previous'],
): DeclarationsState {
  return {
    ...declarations,
    round: (declarations.round ?? 0) + 1,
    declared: [],
    declarations: {},
    refusals: [],
    previous,
  };
}

/** Receives round 1 as the server sends it: the feed entry, then the game and the declarations. */
function resolveRound(
  store: TableStore,
  snapshot: Snapshot,
  events: Array<Record<string, unknown>>,
  previous: DeclarationsState['previous'],
): void {
  const { game, declarations } = snapshot;
  if (!game || !declarations) throw new Error('The fixture has no battle.');
  const revision = game.revision + 1;
  const entry = {
    seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
    created_at: '2026-12-21T05:20:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'resolve_battle_round',
    revision,
    session_id: game.session_id,
    messages: [],
    events: [
      { event_type: 'battle_round', code: 'battle.round.started', round: 1 },
      ...events,
      {
        event_type: 'damage_dealt',
        code: 'combat.damage.dealt',
        target_id: BRENNA,
        attacker_id: 'monster-0001',
        amount: 1,
        rolls: [1],
        keys: [],
      },
    ].map((event) => ({ visibility: 'player', ...event })),
  } as unknown as FeedEntry;
  act(() => {
    store.getState().receive({ type: 'feed', entry });
    store.getState().receive({ type: 'game', game: { ...game, revision } });
    store.getState().receive({
      type: 'declarations',
      declarations: { ...nextRound(declarations, previous), revision },
    });
  });
}

describe('a companion whom the referee controls', () => {
  it("shows a player the wait for the referee, and none of the companion's hit points or actions", () => {
    board(withCompany('battle', 'player'));
    const mirel = within(row('Mirel'));
    expect(mirel.getByText('Waiting for the referee')).toBeInTheDocument();
    expect(mirel.queryByRole('button', { name: /Actions|Change/ })).not.toBeInTheDocument();
    expect(mirel.queryByRole('meter')).not.toBeInTheDocument();
    expect(mirel.queryByText(new RegExp(`${MIREL_HP.current}|${MIREL_HP.max}`))).not.toBeInTheDocument();
  });

  it('tells a player that the referee declared, and not what', () => {
    const snapshot = withCompany('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declared = [...declarations.declared, MIREL];
    board(snapshot);
    expect(row('Mirel')).not.toHaveTextContent('Waiting for');
    expect(row('Mirel')).not.toHaveTextContent('Declared:');
  });

  it('lets a referee with the lens on declare for them', async () => {
    const { api, user, store } = board(withCompany('battle', 'referee'));
    expect(row('Mirel')).toHaveTextContent(`${MIREL_HP.current}/${MIREL_HP.max}`);
    await user.click(within(row('Mirel')).getByRole('button', { name: 'Actions for Mirel' }));
    const composer = within(screen.getByRole('region', { name: 'Declare for Mirel' }));
    await user.click(composer.getByRole('radio', { name: 'Hold' }));
    await user.click(composer.getByRole('button', { name: 'Hold this round' }));
    await waitFor(() =>
      expect(api.declare).toHaveBeenCalledWith(
        store.getState().tableId,
        MIREL,
        expect.objectContaining({ action: 'hold' }),
        expect.any(Number),
      ),
    );
  });

  it("gives a referee with the lens off the players' row, and the reason they can't declare", () => {
    board(withCompany('battle', 'referee'), { refereeLens: false });
    const mirel = row('Mirel');
    expect(mirel).not.toHaveTextContent(String(MIREL_HP.max));
    expect(mirel).toHaveTextContent('Waiting for you');
    // The referee's own characters and the companion wait for the same person.
    expect(screen.getByRole('contentinfo')).toHaveTextContent('you (Osric, Tamsin, and Mirel)');
    expect(within(mirel).getByRole('button', { name: /Actions/ })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('a companion while a round plays back', () => {
  const HIDES = { [MIREL]: { action: 'hide' as const } };

  it.each([
    [false, false],
    [true, true],
  ])('tells a referee with the lens %s what the companion declared: %s', async (refereeLens, told) => {
    const snapshot = withCompany('battle', 'referee');
    const { store } = board(snapshot, { refereeLens, motion: 'full', playbackSpeed: 'slow' });
    resolveRound(store, snapshot, [], HIDES);
    expect(await screen.findByText('Round 1 begins.')).toBeInTheDocument();
    if (told) expect(row('Mirel')).toHaveTextContent('Declared: Hide in shadows');
    else expect(row('Mirel')).not.toHaveTextContent(/Declared|Hide/);
  });

  it("keeps the companion's conditions in the party panel with the beat on the board", async () => {
    const snapshot = withCompany('battle', 'player');
    const { store, user } = board(snapshot, { motion: 'full', playbackSpeed: 'slow' });
    const poisoned = {
      event_type: 'condition_gained',
      code: 'combat.condition.gained',
      target_id: MIREL,
      condition: 'paralysed',
    };
    resolveRound(store, snapshot, [poisoned], {});
    await screen.findByText('Round 1 begins.');
    expect(useCombatStage.getState().memberStates?.[MIREL]).toMatchObject({ conditions: [], dead: false });
    await user.click(screen.getByRole('button', { name: 'Step forward' }));
    expect(useCombatStage.getState().memberStates?.[MIREL]?.conditions).toEqual(['paralysed']);
  });
});

describe('the board of a table with people and companions', () => {
  it('gives the referee the avatar of their own name, as the top bar does', () => {
    board(withCompany('battle', 'player'));
    // Ruth plays Osric and Tamsin, and referees Mirel.
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      /RRuth \(Osric and Tamsin\)Rthe referee \(Mirel\)/,
    );
  });

  it('has no strip until a round has something to show', async () => {
    const snapshot = withCompany('battle', 'player');
    const { store } = board(snapshot, { motion: 'full', playbackSpeed: 'slow' });
    expect(screen.queryByRole('group', { name: /round/i })).not.toBeInTheDocument();
    expect(document.querySelector('[class*="stripSlot"]')).toBeNull();
    resolveRound(store, snapshot, [], {});
    await screen.findByText('Round 1 begins.');
    expect(document.querySelector('[class*="stripSlot"]')).not.toBeNull();
  });

  it('says that a deserter flees, as the button does', () => {
    const snapshot = withCompany('battle', 'player', { deserting: true });
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declared = [...new Set([...declarations.declared, HILD])];
    declarations.declarations[HILD] = { action: 'move', move: 'retreat', character_id: HILD } as never;
    board(snapshot);
    expect(row('Hild')).toHaveTextContent('Declared: Flee');
  });
});

describe('what the players see of a refused companion', () => {
  function refused(role: 'player' | 'referee') {
    const snapshot = withCompany('battle', role);
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declared = [...declarations.declared, MIREL];
    if (role === 'referee') {
      declarations.declarations[MIREL] = { action: 'hide', character_id: MIREL } as never;
      declarations.refusals = [
        { member_id: MIREL, code: 'battle.declaration.not_in_front_rank', params: { character: MIREL } },
      ];
    }
    return snapshot;
  }

  it('is the same with the lens off, in the style of the row too', () => {
    const { unmount } = board(refused('player'));
    const seen = row('Mirel').className;
    unmount();
    const withLens = board(refused('referee'));
    expect(row('Mirel')).toHaveTextContent("Won't work:");
    expect(row('Mirel').className).toMatch(/memberRefused/);
    withLens.unmount();
    board(refused('referee'), { refereeLens: false });
    expect(row('Mirel')).not.toHaveTextContent("Won't work:");
    expect(row('Mirel').className).toMatch(/memberMine/);
    expect(row('Mirel').className).not.toMatch(/memberRefused/);
    expect(seen).not.toMatch(/memberRefused/);
  });
});

describe('Declare all', () => {
  const HOLD = { action: 'hold' as const };

  /** Brenna and Wren's player, with three offers waiting: Brenna's, Wren's, and Hild's. */
  async function offers() {
    const snapshot = withCompany('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declared = [];
    declarations.declarations = {};
    declarations.refusals = [];
    declarations.previous = { [BRENNA]: HOLD, [WREN]: HOLD, [HILD]: HOLD };
    const shown = board(snapshot);
    const all = await screen.findByRole('button', { name: 'Declare all 3' });
    return { ...shown, declarations, all };
  }
  const declaredFor = (api: ReturnType<typeof createFakeApi>) => api.declare.mock.calls.map(([, id]) => id);

  it('skips a character who closed in and can attack now, and offers only their actions', async () => {
    const snapshot = withCompany('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declared = [];
    declarations.declarations = {};
    declarations.refusals = [];
    const close = { action: 'move' as const, move: 'close' as const, target_group_id: 'group-0001' };
    declarations.previous = { [BRENNA]: close, [WREN]: HOLD, [HILD]: HOLD };
    const api = createFakeApi();
    api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
    api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
    api.rules.mockImplementation(async () => ({ abilities: [], thief_skills: [], progression: [] }) as never);
    const { user } = renderWithTable(
      <>
        <BattleBoard />
        <ActionBar aria-label="Party actions">
          <CombatActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
    const footer = within(screen.getByRole('contentinfo'));
    const all = await footer.findByRole('button', { name: 'Declare all 2' });
    expect(within(row('Brenna')).queryByRole('button', { name: /^Close in/ })).not.toBeInTheDocument();
    expect(within(row('Brenna')).getByRole('button', { name: /^Actions/ })).toBeInTheDocument();
    // The action bar has it too.
    expect(screen.getAllByRole('button', { name: /^Actions for Brenna/ })).toHaveLength(2);
    await user.click(all);
    await waitFor(() => expect(declaredFor(api)).toEqual([WREN, HILD]));
  });

  it('stops when the round resolves halfway, and declares nothing for the next one', async () => {
    const { api, user, store, declarations, all } = await offers();
    api.declare.mockImplementation(async () => {
      const next = nextRound(declarations, {});
      store.getState().receiveDeclarations(next);
      return next;
    });
    await user.click(all);
    await waitFor(() => expect(store.getState().pendingDeclaration).toBe(false));
    expect(declaredFor(api)).toEqual([BRENNA]);
    expect(api.declare.mock.calls[0]?.[3]).toBe(declarations.round);
  });

  it('stops without a word when the server says that the round has gone', async () => {
    const { api, user, all } = await offers();
    api.declare.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        detail: '',
        code: 'revision_conflict',
      }),
    );
    await user.click(all);
    await waitFor(() => expect(all).not.toHaveAttribute('aria-busy', 'true'));
    expect(declaredFor(api)).toEqual([BRENNA]);
    expect(screen.queryByText('The table changed before you acted.')).not.toBeInTheDocument();
  });

  it('leaves out someone who has declared meanwhile', async () => {
    const { api, user, store, declarations, all } = await offers();
    api.declare.mockImplementation(async (_table, id) => {
      const now = store.getState().declarations ?? declarations;
      // The referee declares for Wren while Brenna's is on its way.
      return { ...now, declared: [...new Set([...now.declared, id, WREN])] };
    });
    await user.click(all);
    await waitFor(() => expect(declaredFor(api)).toEqual([BRENNA, HILD]));
  });

  it('goes on past an offer that the game refuses beside the others, and the row gives the reason', async () => {
    const { api, user, store, declarations, all } = await offers();
    api.declare.mockImplementation(async (_table, id) => {
      const now = store.getState().declarations ?? declarations;
      return {
        ...now,
        declared: [...now.declared, id],
        declarations: { ...now.declarations, [id]: { ...HOLD, character_id: id } as never },
        refusals:
          id === BRENNA
            ? now.refusals
            : [
                {
                  member_id: WREN,
                  code: 'battle.declaration.not_in_front_rank',
                  params: { character: WREN },
                },
              ],
      };
    });
    await user.click(all);
    await waitFor(() => expect(declaredFor(api)).toEqual([BRENNA, WREN, HILD]));
    await waitFor(() => expect(row('Wren')).toHaveTextContent("Won't work: Hold"));
    expect(row('Wren')).toHaveTextContent(/front rank/);
    expect(row('Hild')).toHaveTextContent('Declared: Hold');
  });
});

describe('the keys of the battle behind a dialog', () => {
  it('declare nothing until the dialog closes', async () => {
    const snapshot = withCompany('battle', 'player');
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.previous = { [WREN]: { action: 'hold' } };
    const api = createFakeApi();
    api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
    api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
    api.declare.mockResolvedValue(declarations);
    const screenWith = (open: boolean) => (
      <>
        <ShortcutLayer />
        <ActionBar aria-label="Party actions">
          <CombatActions />
        </ActionBar>
        <Dialog open={open} onOpenChange={() => {}} title="Wren">
          A character sheet
        </Dialog>
      </>
    );
    const { user, rerender } = renderWithTable(screenWith(true), { snapshot, api });
    await screen.findByRole('dialog', { name: 'Wren' });
    await user.keyboard('a');
    expect(api.declare).not.toHaveBeenCalled();
    rerender(screenWith(false));
    await screen.findByRole('button', { name: /^Declare for Wren/ });
    await user.keyboard('a');
    await waitFor(() => expect(api.declare).toHaveBeenCalled());
  });
});

describe("a companion's spells", () => {
  /** Mirel as a caster of a class, with one spell whose reverse has a name, and what the class's entry says. */
  function caster(classId: string, tag: string, { listed = true }: { listed?: boolean } = {}) {
    const snapshot = withCompany('battle', 'referee');
    const view = snapshot.game?.view;
    const sheet = snapshot.game?.referee?.party.members.find((member) => member.id === MIREL);
    if (!view || !sheet) throw new Error('The fixture has no Mirel.');
    Object.assign(sheet, { class_id: classId, level: 2, memorized_spells: [{ spell_id: 'light_c' }] });
    const usage = (key: string, label: string) => ({
      key,
      label,
      targeting: 'single',
      target_group: 'none',
      count: null,
      budget: null,
      eligibility: null,
      feature_target: null,
    });
    // The player view names a spell only when someone whose sheet the players see has it.
    if (listed) {
      view.spell_names = { ...view.spell_names, light_c: 'Light' };
      view.reversed_spell_names = { ...view.reversed_spell_names, light_c: 'Darkness' };
      view.spell_modes = { ...view.spell_modes, light_c: [usage('light', 'Light')] as never };
      view.reversed_spell_modes = {
        ...view.reversed_spell_modes,
        light_c: [usage('darkness', 'Darkness')] as never,
      };
    }
    const shown = board(snapshot);
    shown.api.rules.mockImplementation(
      async () =>
        ({
          abilities: [{ tag, params: {} }],
          thief_skills: [],
          progression: [{ level: 2, spell_slots: [1] }],
        }) as never,
    );
    const form = (key: string) => ({
      modes: [{ key, prose: `${key} fills the room.`, targeting: { mode: 'single' } }],
    });
    shown.api.fullCatalog.mockResolvedValue({
      catalog: 'spells',
      total: 1,
      items: [
        {
          id: 'light_c',
          name: 'Light',
          ...form('light'),
          reversed_form: { name: 'Darkness', ...form('darkness') },
        },
      ],
    } as never);
    return shown;
  }

  async function openCast(user: ReturnType<typeof board>['user']) {
    await user.click(within(row('Mirel')).getByRole('button', { name: 'Actions for Mirel' }));
    const composer = within(screen.getByRole('region', { name: 'Declare for Mirel' }));
    await user.click(composer.getByRole('radio', { name: 'Cast' }));
    await composer.findByText(/light fills the room\./);
    return composer;
  }

  it('offers the reverse to a cleric, who chooses the form as they cast', async () => {
    const { user } = caster('cleric', 'divine_magic');
    const composer = await openCast(user);
    expect(
      await composer.findByRole('checkbox', { name: 'Cast the reverse (Darkness)' }),
    ).toBeInTheDocument();
  });

  it('offers a spell that nobody else has, and its reverse by name', async () => {
    const { api, user } = caster('cleric', 'divine_magic', { listed: false });
    const composer = await openCast(user);
    await user.click(await composer.findByRole('checkbox', { name: 'Cast the reverse (Darkness)' }));
    expect(composer.getByText(/darkness fills the room\./)).toBeInTheDocument();
    await user.click(composer.getByRole('button', { name: 'Tamsin' }));
    await user.click(composer.getByRole('button', { name: 'Cast Darkness at Tamsin' }));
    await waitFor(() => expect(api.declare).toHaveBeenCalled());
    expect(api.declare.mock.calls[0]?.[2]).toMatchObject({
      spell_id: 'light_c',
      spell_mode: 'darkness',
      reversed: true,
      targets: ['character-0004'],
    });
  });

  it('offers no reverse to a magic-user, who chose the form when they memorized the spell', async () => {
    const { api, user } = caster('magic_user', 'arcane_magic');
    const composer = await openCast(user);
    await waitFor(() => expect(api.rules).toHaveBeenCalledWith('classes/magic_user'));
    expect(composer.queryByRole('checkbox', { name: /reverse/ })).not.toBeInTheDocument();
  });
});

describe('a retainer who deserts', () => {
  it('marks them, and offers only to flee', async () => {
    const { api, user, store } = board(withCompany('battle', 'player', { deserting: true }));
    const hild = within(row('Hild'));
    expect(hild.getByText('Deserting')).toBeInTheDocument();
    await user.click(await hild.findByRole('button', { name: /^Flee/ }));
    await waitFor(() =>
      expect(api.declare).toHaveBeenCalledWith(
        store.getState().tableId,
        HILD,
        expect.objectContaining({ move: 'retreat' }),
        expect.any(Number),
      ),
    );
  });

  it('offers a hold when the game refuses the retreat, because they can’t move', async () => {
    const snapshot = withCompany('battle', 'player', { deserting: true });
    const api = createFakeApi();
    api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
    api.checkDeclaration.mockResolvedValue({
      revision: 0,
      accepted: false,
      unavailable: false,
      rejections: [{ code: 'battle.declaration.immobile', params: { character: HILD } }],
    });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const hold = await within(row('Hild')).findByRole('button', { name: /^Hold/ });
    await user.hover(hold);
    expect(await screen.findByRole('tooltip')).toHaveTextContent("Hild wants to flee but can't move.");
    await user.click(hold);
    await waitFor(() =>
      expect(api.declare).toHaveBeenCalledWith(
        expect.any(String),
        HILD,
        { action: 'hold' },
        expect.any(Number),
      ),
    );
  });

  it('offers a loyal retainer the same actions as their employer', () => {
    board(withCompany('battle', 'player'));
    expect(within(row('Hild')).queryByText('Deserting')).not.toBeInTheDocument();
    expect(within(row('Hild')).getByRole('button', { name: 'Actions for Hild' })).toBeInTheDocument();
  });
});

describe('the order of the rows', () => {
  /** A party of seven, with a second retainer of Brenna's at the end of the marching order. */
  function seven(): Snapshot {
    const snapshot = withCompany('battle', 'player');
    const view = snapshot.game?.view;
    const hild = view?.party.find((member) => member.id === HILD);
    if (!view?.encounter || !hild || !snapshot.declarations) throw new Error('The fixture has no Hild.');
    view.party.push({ ...hild, id: 'character-0007', name: 'Garrick' });
    view.marching_order = [...view.marching_order, 'character-0007'];
    view.encounter.declarers.push('character-0007');
    snapshot.declarations.declarers.push('character-0007');
    return snapshot;
  }

  it('keeps the marching order for a party of six', () => {
    board(withCompany('battle', 'player'));
    expect(rowNames()).toEqual(['Brenna', 'Wren', 'Hild', 'Mirel', 'Osric', 'Tamsin']);
  });

  it("puts the viewer's own people first in a larger party", () => {
    board(seven());
    expect(rowNames()).toEqual(['Brenna', 'Wren', 'Hild', 'Garrick', 'Mirel', 'Osric', 'Tamsin']);
    expect(within(row('Hild')).getByRole('button', { name: 'Actions for Hild' })).toBeInTheDocument();
  });

  it('counts the employer’s retainers among those the table waits for', () => {
    const snapshot = withCompany('battle', 'player');
    board(snapshot);
    expect(snapshot.declarations?.declared).toEqual([BRENNA]);
    expect(screen.getByRole('contentinfo')).toHaveTextContent(/you \(Wren and Hild\)/);
  });
});

describe('what Resolve now does', () => {
  it('says who holds and who flees', () => {
    expect(resolveNowText(['Wren'], [])).toBe("Wren hasn't declared and will hold this round.");
    expect(resolveNowText([], ['Hild'])).toBe("Hild hasn't declared and will flee this round.");
    expect(resolveNowText(['Wren', 'Osric'], ['Hild'])).toBe(
      "Wren and Osric haven't declared and will hold this round. Hild will flee.",
    );
  });

  it('says what the round waits for, and nothing once it plays', () => {
    const facts = { auto: true, everyone: false, refused: false, canResolve: true, caller: null };
    expect(roundStartNote(facts)).toBe('The round resolves when everyone has declared.');
    expect(roundStartNote({ ...facts, everyone: true })).toBeNull();
    expect(roundStartNote({ ...facts, everyone: true, refused: true })).toBe(
      "One action won't work. Change it.",
    );
  });

  it('counts the people past the first few', () => {
    const all = ['Wren', 'Pim', 'Ysolde', 'Wat', 'Aldous', 'Mirel'];
    expect(waitingNames(all.slice(0, 2))).toBe('Wren and Pim');
    expect(waitingNames(all)).toBe('Wren, Pim, and 4 more');
  });
});
