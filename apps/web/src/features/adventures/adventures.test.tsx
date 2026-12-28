import { BxvttProblemError } from '@bxvtt/shared/client';
import {
  LIMITS,
  type AdventureCheck,
  type Health,
  type PlayableAdventure,
  type Problem,
  type User,
} from '@bxvtt/shared/protocol';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { setApi, useIdentity } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, type FakeApi } from '@/app/testing/renderWithTable';
import { KitProvider } from '@/ui';
import { AdventurePage } from './AdventurePage';
import { addProblem, readAdventureFile, rollProblem } from './addProblems';
import { Shelf } from './Shelf';

function refusal(problem: Partial<Problem> & Pick<Problem, 'code'>): BxvttProblemError {
  return new BxvttProblemError({ type: 'about:blank', title: '', status: 422, detail: '', ...problem });
}

const reeds = {
  id: 'sample:reeds',
  source: 'included',
  name: 'The Lantern in the Reeds',
  description: 'A lantern burns every night.',
  hooks: ['The eel catchers pay for a quiet marsh.'],
  party: { min_level: 1, max_level: 1, min_size: 1, max_size: 4 },
  size: 'small',
  author: '',
  based_on: '',
  license_notice: '',
  document_version: '',
  town: { name: 'Sallow End', description: 'Nine houses on stilts.' },
  map_name: null,
  added_at: null,
  ignored_fields: 0,
  wins_on_return: false,
  check: null,
} satisfies PlayableAdventure;
const nobody: User = {
  id: 'usr_bbbbbbbbbbbbbbbbbbbbbb',
  name: '',
  color: '#3fa7d6',
  created_at: '2026-11-22T05:00:00Z',
};
const health: Health = {
  status: 'ok',
  version: '0.24.0',
  uptime_seconds: 1,
  host_key_required: false,
  bxapi: { reachable: true, outdated: false, meta: null, error: null },
};
const { table } = fixtureSnapshot('lobby', 'player');
const created = { ...table, id: 'tbl_new', invite_code: 'ABCDE-FGHJK-MNPQR-STVWX' };

let api: FakeApi;
beforeEach(() => {
  localStorage.clear();
  api = createFakeApi();
  setApi(api);
  api.health.mockResolvedValue(health);
  api.listPlayableAdventures.mockResolvedValue({ items: [reeds] });
  api.getPlayableAdventure.mockResolvedValue(reeds);
  api.listTables.mockResolvedValue({ items: [] });
  api.createUser.mockResolvedValue({ user: nobody, token: 'bxt_new' });
  useIdentity.setState({ status: 'anonymous', user: null, token: null, notice: null, lastName: null });
});

function TableStub() {
  return <p>At table {useParams().tableId}</p>;
}

function renderAt(path: string) {
  render(
    <KitProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<Shelf playing={new Set()} />} />
          <Route path="/adventures/:adventureId" element={<AdventurePage />} />
          <Route path="/tables/:tableId" element={<TableStub />} />
        </Routes>
      </MemoryRouter>
    </KitProvider>,
  );
  return userEvent.setup();
}
const PAGE = `/adventures/${encodeURIComponent(reeds.id)}`;

describe('addProblem', () => {
  const words = (error: unknown) => {
    const { title, text } = addProblem(error, 'reeds.json');
    return title === undefined ? text : `${title} / ${text}`;
  };
  it.each<[Partial<Problem> & Pick<Problem, 'code'>, string]>([
    [{ code: 'bad_request' }, 'This file is damaged.'],
    [{ code: 'content_too_large' }, 'This file is larger than 8 MB.'],
    [{ code: 'content_invalid', reason: 'not_adventure' }, "This file isn't an adventure."],
    [
      { code: 'content_invalid', reason: 'problems', problem_count: 4 },
      "This adventure can't be played / It has 4 problems. To see them, add the file at a table you referee.",
    ],
    [
      { code: 'content_invalid', reason: 'problems', problem_count: 1 },
      "This adventure can't be played / It has 1 problem. To see it, add the file at a table you referee.",
    ],
    [{ code: 'content_invalid', reason: 'name_empty' }, "This adventure can't be added / It has no name."],
    [
      { code: 'content_invalid', reason: 'name_too_long', limit: 80 },
      "This adventure can't be added / Its name is longer than 80 characters.",
    ],
    [
      { code: 'content_invalid', reason: 'description_too_long', limit: 10_000 },
      "This adventure can't be added / Its description is longer than 10,000 characters.",
    ],
    [
      { code: 'content_invalid', reason: 'too_many_hooks', limit: 20 },
      "This adventure can't be added / It has more than 20 lines under Why go.",
    ],
    [
      { code: 'content_invalid', reason: 'hook_too_long', limit: 10_000 },
      "This adventure can't be added / A line under Why go is longer than 10,000 characters.",
    ],
    [
      { code: 'content_invalid', reason: 'town_too_long', limit: 10_000 },
      "This adventure can't be added / Its town's name or description is longer than 10,000 characters.",
    ],
    [
      { code: 'version_unsupported' },
      'reeds.json was made for a newer version of the game service. Ask the server host to update it.',
    ],
    [{ code: 'forbidden' }, "You can't keep more adventures. Remove one first."],
  ])('words %o', (problem, text) => {
    expect(words(refusal(problem))).toBe(text);
  });

  it("never shows the game service's own message", () => {
    const text = JSON.stringify(
      ['not_adventure', 'problems', undefined].map((reason) =>
        addProblem(refusal({ code: 'content_invalid', reason, engine_detail: 'dungeons.0: bad' }), 'a.json'),
      ),
    );
    expect(text).not.toContain('dungeons.0');
  });
});

describe('rollProblem', () => {
  it('says that the game refused its own dungeon', () => {
    expect(rollProblem(refusal({ code: 'content_invalid' })).text).toBe(
      "The game rolled a dungeon it can't play.",
    );
  });
});

describe('readAdventureFile', () => {
  const file = (text: string) => new File([text], 'a.json');
  it('stops a file that is too large, cut short, or something else', async () => {
    const large = file('{}');
    Object.defineProperty(large, 'size', { value: LIMITS.adventureBodyBytes + 1 });
    expect(await readAdventureFile(large)).toMatchObject({
      ok: false,
      problem: { text: /larger than 8 MB/ },
    });
    expect(await readAdventureFile(file('{"kind": "adv'))).toMatchObject({
      ok: false,
      problem: { text: 'This file is damaged.' },
    });
    expect(await readAdventureFile(file('[1]'))).toMatchObject({
      ok: false,
      problem: { text: "This file isn't an adventure." },
    });
  });
});

describe('adding an adventure', () => {
  it('makes no profile for a file that the browser refuses, and one for a file that it sends', async () => {
    const user = renderAt('/');
    const input = screen.getByLabelText<HTMLInputElement>('Add an adventure', { selector: 'input' });
    await user.upload(input, new File(['{"kind'], 'cut.json', { type: 'application/json' }));
    expect(await screen.findByText('This file is damaged.')).toBeInTheDocument();
    expect(api.createUser).not.toHaveBeenCalled();

    const added = { ...reeds, id: 'adv_1', source: 'added' as const, added_at: '2026-12-01T10:00:00Z' };
    api.addPlayableAdventure.mockResolvedValue({ adventure: added, added: true });
    api.getPlayableAdventure.mockResolvedValue(added);
    await user.upload(input, new File(['{"kind":"adventure"}'], 'ok.json', { type: 'application/json' }));
    expect(await screen.findByRole('heading', { level: 1, name: reeds.name })).toBeInTheDocument();
    expect(api.createUser).toHaveBeenCalledTimes(1);
    expect(api.createUser).toHaveBeenCalledWith(undefined);
    expect(api.addPlayableAdventure).toHaveBeenCalledWith({ kind: 'adventure' }, undefined);
  });
});

describe('the size and the credit', () => {
  it('are on the page as the file states them', async () => {
    api.getPlayableAdventure.mockResolvedValue({
      ...reeds,
      size: 'medium',
      author: 'Produced by the Sallow End Players',
      based_on: 'A song of the eel catchers',
      license_notice: 'Keep this notice.\nCopy the rest.',
      document_version: '1.2',
    });
    renderAt(PAGE);
    expect(await screen.findByText('A medium adventure')).toBeInTheDocument();
    expect(screen.getByText('Produced by the Sallow End Players')).toBeInTheDocument();
    const about = within(screen.getByRole('region', { name: 'About' }));
    expect(about.getAllByRole('term').map((term) => term.textContent)).toEqual([
      'Based on',
      'Licence',
      'Version',
    ]);
    expect(about.getByText(/Keep this notice\.\s+Copy the rest\./)).toBeInTheDocument();
  });

  it('shows the map even when an included adventure has no credits', async () => {
    api.getPlayableAdventure.mockResolvedValue({ ...reeds, map_name: 'The Grey Marsh' });
    renderAt(PAGE);
    const about = within(await screen.findByRole('region', { name: 'About' }));
    expect(about.getByRole('term')).toHaveTextContent('Map');
    expect(about.getByRole('definition')).toHaveTextContent('The Grey Marsh');
  });

  it('leave out what the file lacks', async () => {
    api.getPlayableAdventure.mockResolvedValue({ ...reeds, size: null, document_version: '3' });
    renderAt(PAGE);
    const about = within(await screen.findByRole('region', { name: 'About' }));
    expect(about.getAllByRole('term').map((term) => term.textContent)).toEqual(['Version']);
    expect(screen.queryByText(/^A .* adventure$/)).toBeNull();
  });

  it('show no block for a file with none', async () => {
    renderAt(PAGE);
    expect(await screen.findByText('A small adventure')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'About' })).toBeNull();
  });

  it('say when an added adventure is won only at home, and nothing when it is won on the spot', async () => {
    const line = /ends the game only when the party is home/;
    api.getPlayableAdventure.mockResolvedValue({ ...reeds, source: 'added', wins_on_return: true });
    renderAt(PAGE);
    expect(await screen.findByText(line)).toBeInTheDocument();
    cleanup();
    api.getPlayableAdventure.mockResolvedValue({ ...reeds, source: 'added' });
    renderAt(PAGE);
    expect(await screen.findByText('A small adventure')).toBeInTheDocument();
    expect(screen.queryByText(line)).toBeNull();
  });

  it('are on the card too', async () => {
    api.listPlayableAdventures.mockResolvedValue({ items: [{ ...reeds, author: 'Produced by Nobody' }] });
    renderAt('/');
    expect(await screen.findByRole('link', { name: reeds.name })).toHaveAccessibleDescription(
      /characters of level 1 A small adventure/,
    );
    expect(screen.getByText('Produced by Nobody')).toBeInTheDocument();
  });
});

describe('the check of an adventure', () => {
  const gaps = 'need a referee. The game goes on without them.';
  const large = 'The adventure is too large to check in full.';
  it.each<[AdventureCheck, string, string]>([
    [{ verdict: 'unfinishable' }, 'Unfinishable', 'No party can complete a quest that ends this adventure.'],
    [{ verdict: 'not_checked', needs_referee: 0 }, 'Not checked', large],
    [{ verdict: 'not_checked', needs_referee: 2 }, 'Not checked', `${large} 2 things ${gaps}`],
    [{ verdict: 'some_gaps', needs_referee: 3 }, 'Some gaps', `3 things ${gaps}`],
    [
      { verdict: 'some_gaps', needs_referee: 1 },
      'Some gaps',
      '1 thing needs a referee. The game goes on without it.',
    ],
  ])('words %o on the page, and leaves Play on', async (check, badge, text) => {
    api.getPlayableAdventure.mockResolvedValue({ ...reeds, check });
    renderAt(PAGE);
    expect(await screen.findByText(badge)).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
  });

  it.each<[AdventureCheck, string, string]>([
    [{ verdict: 'unfinishable' }, 'Unfinishable', ''],
    [{ verdict: 'not_checked', needs_referee: 2 }, 'Not checked', `${large} 2 things need a referee.`],
    [{ verdict: 'some_gaps', needs_referee: 1 }, 'Some gaps', '1 thing needs a referee.'],
  ])('gives no cause or assurance for a map with %o', async (check, badge, reason) => {
    api.getPlayableAdventure.mockResolvedValue({ ...reeds, map_name: 'The Grey Marsh', check });
    renderAt(PAGE);
    expect(await screen.findByText(badge)).toBeInTheDocument();
    if (reason) expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.queryByText(/No party can complete|The game goes on/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
  });

  it('is on the card as a badge alone, and on neither when there is nothing to say', async () => {
    api.listPlayableAdventures.mockResolvedValue({
      items: [
        { ...reeds, check: 'unfinishable' },
        { ...reeds, id: 'sample:marsh', name: 'The Marsh', check: 'not_checked' },
        { ...reeds, id: 'sample:mill', name: 'The Mill' },
      ],
    });
    renderAt('/');
    const link = (name: string) => screen.findByRole('link', { name });
    expect(await link(reeds.name)).toHaveAccessibleDescription(/ Unfinishable$/);
    expect(await link('The Marsh')).toHaveAccessibleDescription(/ Not checked$/);
    expect(await link('The Mill')).not.toHaveAccessibleDescription(/Unfinishable|Not checked/);
  });
});

describe('Play', () => {
  it('makes a profile with no name and opens the game', async () => {
    api.createTable.mockResolvedValue(created);
    const user = renderAt(PAGE);
    const play = await screen.findByRole('button', { name: 'Play' });
    expect(api.createUser).not.toHaveBeenCalled();
    await user.click(play);
    expect(await screen.findByText('At table tbl_new')).toBeInTheDocument();
    expect(api.createUser).toHaveBeenCalledTimes(1);
    expect(api.createTable).toHaveBeenCalledWith({ kind: 'no_referee', adventure_id: reeds.id });
  });

  it('asks for the host key, asks again after a wrong one, and keeps the right one', async () => {
    api.health.mockResolvedValue({ ...health, host_key_required: true });
    api.createTable
      .mockRejectedValueOnce(refusal({ code: 'host_key_required', status: 403 }))
      .mockResolvedValue(created);
    const user = renderAt(PAGE);
    await user.click(await screen.findByRole('button', { name: 'Play' }));
    const dialog = await screen.findByRole('dialog', { name: 'Host key' });
    expect(api.createTable).not.toHaveBeenCalled();
    expect(api.createUser).not.toHaveBeenCalled();
    const field = within(dialog).getByLabelText('Host key');
    await user.type(field, 'wrong{Enter}');
    expect(
      await within(dialog).findByText("That host key isn't right. Check it with the server host."),
    ).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, 'right{Enter}');
    expect(await screen.findByText('At table tbl_new')).toBeInTheDocument();
    expect(api.createTable).toHaveBeenLastCalledWith({
      kind: 'no_referee',
      adventure_id: reeds.id,
      host_key: 'right',
    });
    expect(localStorage.getItem('bxvtt.host.key')).toBe('"right"');
  });

  it('starts nothing when the person closes the host key dialog', async () => {
    api.health.mockResolvedValue({ ...health, host_key_required: true });
    const user = renderAt(PAGE);
    await user.click(await screen.findByRole('button', { name: 'Play' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
    expect(api.createTable).not.toHaveBeenCalled();
  });

  it('says that an adventure is not among yours', async () => {
    api.getPlayableAdventure.mockRejectedValue(refusal({ code: 'not_found', status: 404 }));
    renderAt('/adventures/adv_gone');
    expect(await screen.findByRole('heading', { name: 'Adventure not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
  });

  it('says so when the adventure left the list while its page was open', async () => {
    api.getPlayableAdventure.mockResolvedValue({
      ...reeds,
      source: 'added',
      added_at: '2026-12-01T10:00:00Z',
    });
    const gone = refusal({ code: 'not_found', status: 404 });
    api.createTable.mockRejectedValue(gone);
    api.removePlayableAdventure.mockRejectedValue(gone);
    const user = renderAt(PAGE);
    await user.click(await screen.findByRole('button', { name: 'Play' }));
    expect(await screen.findByText('Adventure not found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `More actions for ${reeds.name}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove adventure' }));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    // The first page shows, because the adventure is gone as the person asked.
    expect(await screen.findByRole('heading', { name: 'Adventures' })).toBeInTheDocument();
  });
});
