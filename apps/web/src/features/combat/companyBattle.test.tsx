import type { DeclarationsState } from '@bxvtt/shared/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { BattleBoard, resolveNowText, roundStartNote, waitingNames } from './BattleBoard';
import { BRENNA, HILD, MIREL, MIREL_HP, withCompany } from './company.fixtures';
import { resetJudgements } from './judge';
import { acceptAll } from './judge.fixtures';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { resetRowOrder } from './rowOrder';
import { resetCombatUi } from './state';

function board(snapshot: Snapshot, preferences: { refereeLens?: boolean } = {}) {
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
    await user.click(within(row('Mirel')).getByRole('button', { name: 'Actions' }));
    const composer = within(screen.getByRole('region', { name: 'Declare for Mirel' }));
    await user.click(composer.getByRole('radio', { name: 'Hold' }));
    await user.click(composer.getByRole('button', { name: 'Hold this round' }));
    await waitFor(() =>
      expect(api.declare).toHaveBeenCalledWith(
        store.getState().tableId,
        MIREL,
        expect.objectContaining({ action: 'hold' }),
      ),
    );
  });

  it("gives a referee with the lens off the players' row, and the reason they can't declare", () => {
    board(withCompany('battle', 'referee'), { refereeLens: false });
    const mirel = row('Mirel');
    expect(mirel).not.toHaveTextContent(String(MIREL_HP.max));
    expect(within(mirel).getByRole('button', { name: /Actions/ })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe("a companion's spells", () => {
  /** Mirel as a caster of a class, with one spell whose reverse has a name, and what the class's entry says. */
  function caster(classId: string, tag: string) {
    const snapshot = withCompany('battle', 'referee');
    const view = snapshot.game?.view;
    const sheet = snapshot.game?.referee?.party.members.find((member) => member.id === MIREL);
    if (!view || !sheet) throw new Error('The fixture has no Mirel.');
    Object.assign(sheet, { class_id: classId, level: 2, memorized_spells: [{ spell_id: 'light_c' }] });
    view.spell_names = { ...view.spell_names, light_c: 'Light' };
    view.spell_levels = { ...view.spell_levels, light_c: 1 };
    view.reversed_spell_names = { ...view.reversed_spell_names, light_c: 'Darkness' };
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
    view.spell_modes = { ...view.spell_modes, light_c: [usage('light', 'Light')] as never };
    view.reversed_spell_modes = {
      ...view.reversed_spell_modes,
      light_c: [usage('darkness', 'Darkness')] as never,
    };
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
    await user.click(within(row('Mirel')).getByRole('button', { name: 'Actions' }));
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
      ),
    );
  });

  it('offers a loyal retainer the same actions as their employer', () => {
    board(withCompany('battle', 'player'));
    expect(within(row('Hild')).queryByText('Deserting')).not.toBeInTheDocument();
    expect(within(row('Hild')).getByRole('button', { name: 'Actions' })).toBeInTheDocument();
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
    expect(within(row('Hild')).getByRole('button', { name: 'Actions' })).toBeInTheDocument();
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
    expect(resolveNowText(['Wren'], [])).toBe("Wren hasn't declared yet and will hold this round.");
    expect(resolveNowText([], ['Hild'])).toBe("Hild hasn't declared yet and will flee this round.");
    expect(resolveNowText(['Wren', 'Osric'], ['Hild'])).toBe(
      "Wren and Osric haven't declared yet and will hold this round. Hild will flee.",
    );
  });

  it('mentions fleeing only while a deserter has not declared', () => {
    const facts = {
      auto: true,
      everyone: false,
      refused: false,
      canResolve: true,
      early: true,
      caller: null,
    };
    expect(roundStartNote(facts)).toMatch(/hasn't declared holds\.$/);
    expect(roundStartNote({ ...facts, deserter: true })).toMatch(/flee/);
  });

  it('counts the people past the first few', () => {
    const all = ['Wren', 'Pim', 'Ysolde', 'Wat', 'Aldous', 'Mirel'];
    expect(waitingNames(all.slice(0, 2))).toBe('Wren and Pim');
    expect(waitingNames(all)).toBe('Wren, Pim, and 4 more');
  });
});
