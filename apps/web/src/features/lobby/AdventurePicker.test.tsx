import type { AdventureListing, AdventureProblem, AdventureValidation, Health } from '@bxvtt/shared/protocol';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { AdventurePicker } from './AdventurePicker';

const SENTENCE_ONE = 'cellar.json has a problem.';
const SENTENCE_MANY = 'cellar.json has problems.';
const ENGINE =
  "The document isn't a valid adventure. dungeons.0.levels.0.name: Input should be a valid string";

const INFO = {
  name: 'The Lamplighter’s Cellar',
  description: '',
  hooks: [],
  party: { min_level: 1, max_level: 2, min_size: 3, max_size: 6 },
  town: { name: 'Wickmoor', description: '' },
  dungeons: [],
  id: null,
  builtin: false,
  created_at: null,
} as unknown as Extract<AdventureValidation, { valid: true }>['adventure'];

/** `count` problems, each at its own room. */
function problems(count: number): AdventureProblem[] {
  return Array.from({ length: count }, (_, index) => ({
    place: `The Cellar, level 1, room ${index + 1}`,
    message: `Problem ${index + 1}`,
  }));
}

/** Renders the picker, checks a file with `verdict`, and returns the banner that answers. */
async function check(verdict: AdventureValidation) {
  const api = createFakeApi();
  api.validateAdventure.mockResolvedValue(verdict);
  const rendered = renderWithTable(
    <AdventurePicker
      tableId="table-1"
      adventures={[]}
      error={null}
      selectedId={null}
      onSelect={vi.fn()}
      onChanged={vi.fn(() => Promise.resolve())}
    />,
    { api, snapshot: fixtureSnapshot('lobby', 'referee') },
  );
  const input = rendered.container.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('No file input.');
  const file = new File([JSON.stringify({ kind: 'adventure' })], 'cellar.json', { type: 'application/json' });
  await rendered.user.upload(input, file);
  let titleText = `${INFO.name} is a valid adventure`;
  if (!verdict.valid) {
    titleText =
      verdict.code === 'version_unsupported'
        ? 'This file needs a newer game service'
        : "This file isn't a valid adventure";
  }
  const title = await screen.findByText(titleText);
  const banner = title.closest('[role="alert"], [role="status"]');
  if (!(banner instanceof HTMLElement)) throw new Error('No banner.');
  return { ...rendered, banner };
}

/** A refusal with `count` listed problems and `more` that bxapi counted and didn't list. */
function refusal(count: number, more = 0): Extract<AdventureValidation, { valid: false }> {
  return {
    valid: false,
    code: 'content_invalid',
    detail: "This adventure file isn't valid.",
    engine_detail: ENGINE,
    problems: problems(count),
    problems_more: more,
  };
}

describe('the banner for a refused file', () => {
  it('says the file has a problem and names its place, with the full message closed', async () => {
    const { banner } = await check({
      ...refusal(0),
      problems: [{ place: 'The Cellar, level 1', message: 'Input should be a valid string' }],
    });
    expect(within(banner).getByText(SENTENCE_ONE)).toBeVisible();
    const list = within(banner).getByRole('list', { name: 'Problems' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['The Cellar, level 1: Input should be a valid string']);
    expect(within(banner).getByRole('button', { name: 'Full message' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(banner).not.toHaveTextContent(ENGINE);
  });

  it('prints a problem with the adventure as a whole without a place', async () => {
    const { banner } = await check({
      ...refusal(0),
      problems: [{ place: null, message: 'roster ids must be unique' }],
    });
    expect(within(banner).getByRole('listitem')).toHaveTextContent(/^roster ids must be unique$/);
  });

  it('lists up to 8 problems with no toggle', async () => {
    const { banner } = await check(refusal(8));
    expect(within(banner).getByText(SENTENCE_MANY)).toBeVisible();
    expect(within(banner).getAllByRole('listitem')).toHaveLength(8);
    expect(within(banner).queryByRole('button', { name: /^Show/ })).not.toBeInTheDocument();
  });

  it('shows 8 of more problems until the referee asks for all of them', async () => {
    const { banner, user } = await check(refusal(12));
    expect(within(banner).getAllByRole('listitem')).toHaveLength(8);
    const toggle = within(banner).getByRole('button', { name: 'Show all 12' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(within(banner).getAllByRole('listitem')).toHaveLength(12);
    expect(toggle).toHaveAccessibleName('Show fewer');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(within(banner).getAllByRole('listitem')).toHaveLength(8);
  });

  it('counts the problems the game service left out, under a short list', async () => {
    const { banner } = await check(refusal(3, 1));
    expect(within(banner).getByText(SENTENCE_MANY)).toBeVisible();
    expect(within(banner).getAllByRole('listitem')).toHaveLength(3);
    expect(within(banner).getByText("1 more problem isn't listed.")).toBeVisible();
  });

  it('says a single listed problem has company when the game service counted more', async () => {
    const { banner } = await check(refusal(1, 4));
    expect(within(banner).getByText(SENTENCE_MANY)).toBeVisible();
    expect(within(banner).getByText("4 more problems aren't listed.")).toBeVisible();
  });

  it('counts the problems left out of a long list only while the list is open', async () => {
    const { banner, user } = await check(refusal(20, 5));
    const toggle = within(banner).getByRole('button', { name: 'Show first 20' });
    expect(within(banner).queryByText("5 more problems aren't listed.")).not.toBeInTheDocument();
    await user.click(toggle);
    expect(within(banner).getAllByRole('listitem')).toHaveLength(20);
    expect(within(banner).getByText("5 more problems aren't listed.")).toBeVisible();
    expect(toggle).toHaveAccessibleName('Show fewer');
  });

  it('counts one problem left out of a long list in the singular, once the list is open', async () => {
    const { banner, user } = await check(refusal(10, 1));
    expect(within(banner).queryByText("1 more problem isn't listed.")).not.toBeInTheDocument();
    await user.click(within(banner).getByRole('button', { name: 'Show first 10' }));
    expect(within(banner).getByText("1 more problem isn't listed.")).toBeVisible();
  });

  it('isolates a place, so a right-to-left name in it cannot reorder the message', async () => {
    const place = 'The Cellar, level 1, room “\u05D0\u05D1”';
    const { banner } = await check({
      ...refusal(0),
      problems: [{ place, message: 'Input should be a valid string' }],
    });
    const isolated = within(banner).getByText(place);
    expect(isolated.tagName).toBe('BDI');
    expect(within(banner).getByRole('listitem')).toHaveTextContent(
      `${place}: Input should be a valid string`,
    );
  });

  it('opens the full message when the game service listed no problems', async () => {
    const engine =
      "adventure validation failed:\ncellar level 1: area 'stair' references unknown monster 'no_such'";
    const { banner } = await check({ ...refusal(0), engine_detail: engine, problems_more: 0 });
    expect(banner).not.toHaveTextContent('cellar.json');
    expect(within(banner).queryByRole('list', { name: 'Problems' })).not.toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'Full message' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(within(banner).getByText(/unknown monster/).textContent).toBe(engine);
  });
});

describe('the banner for a file made for a newer game service', () => {
  it('asks for the server host, not the author, with the game service message closed', async () => {
    const engine = 'document schema_version 99 is newer than the supported 4';
    const { banner } = await check({
      valid: false,
      code: 'version_unsupported',
      detail:
        'This adventure file was made for a newer version of the game service. Ask the server host to update it.',
      engine_detail: engine,
    });
    expect(within(banner).getByText('Ask the server host to update it.')).toBeVisible();
    expect(banner).not.toHaveTextContent('schema_version');
    const full = within(banner).getByRole('button', { name: 'Full message' });
    expect(full).toHaveAttribute('aria-expanded', 'false');
    expect(within(banner).queryByRole('list', { name: 'Problems' })).not.toBeInTheDocument();
  });
});

describe('the banner for a valid file', () => {
  const valid = (
    extra: Partial<Extract<AdventureValidation, { valid: true }>> = {},
  ): AdventureValidation => ({
    valid: true,
    adventure: INFO,
    ...extra,
  });

  it('shows the party line and the count of the referee text, and nothing more', async () => {
    const { banner } = await check(
      valid({ referee_text: { sections: 1, npcs: 1, factions: 1, rooms: 2, rooms_with_notes: 1 } }),
    );
    const lines = Array.from(banner.querySelectorAll('p')).map((line) => line.textContent);
    expect(lines).toEqual([
      `${INFO.name} is a valid adventure`,
      'For 3 to 6 characters of levels 1 to 2',
      'Referee text: 1 section, 1 NPC, 1 faction, notes on 1 of 2 rooms.',
    ]);
  });

  it('shows no party line without a recommendation, and no count line without referee text', async () => {
    const { banner } = await check(
      valid({
        adventure: { ...INFO, party: null },
        referee_text: { sections: 0, npcs: 0, factions: 0, rooms: 2, rooms_with_notes: 0 },
      }),
    );
    const lines = Array.from(banner.querySelectorAll('p')).map((line) => line.textContent);
    expect(lines).toEqual([`${INFO.name} is a valid adventure`]);
  });
});

describe('choosing a file', () => {
  it('says that a file cut short is damaged, and never sends it to be checked', async () => {
    const api = createFakeApi();
    const { container, user } = renderWithTable(
      <AdventurePicker
        tableId="table-1"
        adventures={[]}
        error={null}
        selectedId={null}
        onSelect={vi.fn()}
        onChanged={vi.fn(() => Promise.resolve())}
      />,
      { api, snapshot: fixtureSnapshot('lobby', 'referee') },
    );
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error('No file input.');
    await user.upload(input, new File(['{"kind": "adventure", "payl'], 'cellar.json'));
    const banner = await screen.findByRole('alert');
    expect(Array.from(banner.querySelectorAll('p')).map((line) => line.textContent)).toEqual([
      'This file is damaged',
    ]);
    expect(api.validateAdventure).not.toHaveBeenCalled();
  });

  it('asks for the host key when the server needs one, and sends it with the check and the upload', async () => {
    localStorage.clear();
    const api = createFakeApi();
    api.health.mockResolvedValue({ status: 'ok', host_key_required: true } as Health);
    api.validateAdventure.mockResolvedValue({ valid: true, adventure: INFO });
    api.uploadAdventure.mockResolvedValue({ id: 'adv_1' } as AdventureListing);
    const { container, user } = renderWithTable(
      <AdventurePicker
        tableId="table-1"
        adventures={[]}
        error={null}
        selectedId={null}
        onSelect={vi.fn()}
        onChanged={vi.fn(() => Promise.resolve())}
      />,
      { api, snapshot: fixtureSnapshot('lobby', 'referee') },
    );
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error('No file input.');
    const file = () => new File(['{"kind": "adventure"}'], 'cellar.json');

    await user.upload(input, file());
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Host key' })).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.validateAdventure).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Upload an adventure' })).toBeEnabled();

    await user.upload(input, file());
    const dialog = await screen.findByRole('dialog', { name: 'Host key' });
    await user.type(within(dialog).getByLabelText('Host key'), 'right{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Add adventure' }));
    await waitFor(() =>
      expect(api.uploadAdventure).toHaveBeenCalledWith('table-1', { kind: 'adventure' }, 'right'),
    );
    expect(api.validateAdventure).toHaveBeenCalledWith('table-1', { kind: 'adventure' }, 'right');
    localStorage.clear();
  });

  it('has one button to upload a file and another to add the checked one', async () => {
    await check({ valid: true, adventure: INFO });
    expect(screen.getAllByRole('button', { name: /upload/i })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add adventure' })).toBeEnabled();
  });
});

describe('an adventure card', () => {
  it('names its radio by the adventure and its badges, and describes it with the rest of the card', () => {
    const listing: AdventureListing = {
      id: 'cellar',
      source: 'uploaded',
      info: {
        ...INFO,
        description: 'A cellar under the lamplighter’s shop.',
        hooks: ['The lamps went out.'],
      },
      map_name: null,
      uploaded_by: null,
      uploaded_at: null,
      unread: true,
    };
    renderWithTable(
      <AdventurePicker
        tableId="table-1"
        adventures={[listing]}
        error={null}
        selectedId="cellar"
        onSelect={vi.fn()}
        onChanged={vi.fn(() => Promise.resolve())}
      />,
      { snapshot: fixtureSnapshot('lobby', 'referee') },
    );
    const radio = screen.getByRole('radio', { name: `${INFO.name} Uploaded Unread` });
    expect(radio).toHaveAccessibleDescription(
      /^For .*A cellar under the lamplighter’s shop\..*The lamps went out\.$/,
    );
  });
});

describe('the button that reads an adventure', () => {
  const NONE = { sections: 0, npcs: 0, factions: 0, rooms: 3, rooms_with_notes: 0 };
  const listing = (over: Partial<AdventureListing>): AdventureListing => ({
    id: 'adv_1',
    source: 'uploaded',
    info: INFO,
    map_name: null,
    uploaded_by: null,
    uploaded_at: null,
    ...over,
  });
  const offered = (over: Partial<AdventureListing>) => {
    const { unmount } = renderWithTable(
      <AdventurePicker
        tableId="table-1"
        adventures={[listing(over)]}
        error={null}
        selectedId={null}
        onSelect={vi.fn()}
        onChanged={vi.fn(() => Promise.resolve())}
      />,
      { snapshot: fixtureSnapshot('lobby', 'referee') },
    );
    const button = screen.queryByRole('button', { name: `Read ${INFO.name}` });
    unmount();
    return button !== null;
  };

  it('is there until the server says that there is nothing to read', () => {
    expect(offered({ referee_text: { ...NONE, sections: 1 } })).toBe(true);
    expect(offered({})).toBe(true);
    expect(offered({ referee_text: NONE })).toBe(false);
    expect(offered({ referee_text: NONE, info: { ...INFO, description: 'A cellar.' } })).toBe(true);
    expect(offered({ source: 'rolled' })).toBe(false);
  });
});
