import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CampaignAdventure, CampaignState, CampaignQuestion } from '@bxvtt/shared/protocol';
import { act, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { saveGroups } from '@/features/saves/visitSaves';
import { GameLost } from '@/features/table/GameLost';
import { CampaignGame } from './CampaignGame';
import { CarryOn } from './CarryOn';
import { GoingOnQuestion } from './Question';
import { adventuresPath } from './useCampaign';
import { blocked, destinations, lossLine } from './choices';

const well: CampaignAdventure = {
  listing: {
    id: 'well',
    source: 'included',
    name: 'The Old Well',
    description: 'The bucket holds a silver key.',
    hooks: [],
    party: null,
    size: 'small',
    author: '',
    based_on: '',
    document_version: '',
    town: { name: '', description: '' },
    map_name: null,
    added_at: null,
    ignored_fields: 0,
    wins_on_return: null,
    check: null,
  },
  status: 'new',
  current: false,
  starts_over: false,
  added_by: null,
  private: false,
  journal: false,
  version: 'v1',
  losses: [{ code: 'leaves', adventure: 'The Bell', resumes: true }],
};
const question: CampaignQuestion = {
  id: 'question',
  kind: 'go_on',
  asker: 'Cy',
  ends_at: '2026-12-31T01:00:00Z',
  waiting: ['Ben'],
  title: well.listing.name,
  added_by: 'Cy',
  version: well.version,
  losses: well.losses,
  agreed: false,
};
const state: CampaignState = {
  game_number: 7,
  lasting: false,
  visit: null,
  going_on: { can: true, leave: [], version: 'v1', losses: [] },
  may_ask: true,
  asker: null,
  act: null,
  carry_on: null,
  question: null,
  adventures: [well],
};

function open(campaign = state, list = true) {
  const snapshot = fixtureSnapshot('exploring', 'player');
  snapshot.table.kind = 'no_referee';
  snapshot.table.campaign = campaign;
  const api = createFakeApi();
  const post = vi.spyOn(api, 'request');
  const result = renderWithTable(
    <CampaignGame end={undefined}>
      <GoingOnQuestion />
    </CampaignGame>,
    {
      snapshot,
      api,
      route: list ? adventuresPath(snapshot.table.id) : undefined,
    },
  );
  const update = (campaign: CampaignState) =>
    act(() => result.store.getState().receive({ type: 'campaign', campaign }));
  return { ...result, post, update };
}

it('loads the destinations when a player opens the list', async () => {
  const snapshot = fixtureSnapshot('exploring', 'player');
  snapshot.table.kind = 'no_referee';
  snapshot.table.campaign = { ...state, adventures: [], adventures_pending: true };
  const api = createFakeApi();
  api.getTable.mockResolvedValue({ ...snapshot.table, campaign: state });
  const game = <CampaignGame end={undefined}>{null}</CampaignGame>;
  const play = renderWithTable(game, { snapshot, api });
  expect(api.getTable).not.toHaveBeenCalled();
  play.unmount();
  renderWithTable(game, { snapshot, api, route: adventuresPath(snapshot.table.id) });
  expect(screen.getByText('Loading')).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Begin The Old Well' })).toBeEnabled();
  expect(screen.queryByText('Loading')).toBeNull();
  expect(api.getTable).toHaveBeenCalledWith(snapshot.table.id, { campaign: 'adventures' });
});

it('keeps a refused proposal open and shows the new losses before another press', async () => {
  const { user, post, snapshot } = open();
  await user.click(screen.getByRole('button', { name: 'Begin The Old Well' }));
  const dialog = within(screen.getByRole('dialog'));
  const refreshed = { ...well, version: 'v2', losses: [...well.losses, { code: 'autosaves' as const }] };
  post.mockResolvedValueOnce({ ...snapshot.table, campaign: { ...state, adventures: [refreshed] } });
  await user.click(dialog.getByRole('button', { name: 'Go on' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('The question changed.');
  expect(dialog.getByText("The party loses this visit's autosaves.")).toBeVisible();
  post.mockRejectedValueOnce(
    new BxvttProblemError({
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      code: 'question_pending',
      detail: 'Ben already asked to go on.',
      no_referee: true,
    }),
  );
  await user.click(dialog.getByRole('button', { name: 'Go on' }));
  expect(post).toHaveBeenLastCalledWith('POST', expect.stringContaining('/campaign/go-on'), {
    body: { game_number: 7, version: 'v2', adventure: 'well' },
  });
  expect(await dialog.findByRole('alert')).toHaveTextContent('Ben already asked to go on.');
});

it("replaces the proposed action only and keeps a destination's own reason", async () => {
  const other = {
    ...well,
    listing: { ...well.listing, id: 'tower', name: 'The Tower' },
    leave: ["The expedition isn't over."],
  };
  const { user, post, update } = open({
    ...state,
    question,
    adventures: [{ ...well, proposed: true }, other],
  });
  expect(screen.queryByRole('button', { name: 'Begin The Old Well' })).toBeNull();
  const tower = screen.getByRole('button', { name: 'Begin The Tower' });
  expect(tower).toHaveAccessibleDescription("The expedition isn't over.");
  await user.click(tower);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(post.mock.calls.some(([method]) => method === 'POST')).toBe(false);
  update(state);
  expect(screen.getByRole('button', { name: 'Begin The Old Well' })).toBeEnabled();
});

it('shows only the public question, then asks for fresh agreement after a change', async () => {
  const { user, post, update } = open({ ...state, question, adventures: [] }, false);
  const card = within(screen.getByRole('group', { name: /Asked by Cy.*The Old Well/ }));
  expect(card.getByText('Added by Cy')).toBeVisible();
  expect(screen.queryByText(/silver key/)).toBeNull();
  post.mockResolvedValueOnce({});
  await user.click(card.getByRole('button', { name: 'Go on' }));
  expect(post).toHaveBeenCalledWith('POST', expect.stringContaining('/questions/question/answers'), {
    body: { version: 'v1', game_number: 7, answer: 'agree' },
  });
  update({ ...state, question: { ...question, agreed: true, waiting: ['Ana'] } });
  expect(screen.getByText('Waiting for Ana to agree.')).toBeVisible();
  update(state);
  update({ ...state, question: { ...question, id: 'replacement', version: 'v2' } });
  expect(screen.getByText('The question changed after you answered.')).toBeVisible();
});

it('shows the cause to an asker who can no longer leave and still lets them withdraw', async () => {
  const mine = { ...question, adventure: 'well', confirmed: false };
  const { user, post } = open(
    { ...state, question: mine, adventures: [{ ...well, leave: ["The expedition isn't over."] }] },
    false,
  );
  expect(screen.getByText('The question changed after you asked.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Go on' })).toHaveAccessibleDescription(
    "The expedition isn't over.",
  );
  post.mockResolvedValueOnce({});
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(post).toHaveBeenCalledWith('POST', expect.any(String), {
    body: { game_number: 7, version: 'v1', answer: 'withdraw' },
  });
});

it('puts previous visits before private adventures, separates matching titles and skips the current game', () => {
  const added = { name: 'Cy', at: '2026-12-12T10:00:00Z', source: 'rolled' as const };
  const first = { ...well, private: true, added_by: added };
  const old = { ...well, status: 'won' as const, added_by: { ...added, at: '2026-12-12T11:00:00Z' } };
  const choices = destinations([well, first, { ...well, current: true }, old]);
  expect(choices.map((c) => c.choice)).toEqual([old, first, well]);
  expect(choices[0]?.date).not.toEqual(choices[1]?.date);
  expect(choices[2]?.date).toBe('');
});

it('uses the supplied loss and the first applicable cause even with an open question', () => {
  expect(lossLine({ code: 'waiting', characters: ['Pim', 'Wren'], town: 'Millford' })).toBe(
    'Pim and Wren stay in Millford.',
  );
  const pending = 'Cy already asked to go on.';
  expect(blocked({ ...state, may_ask: false }, true, pending)).toBe('You stepped away.');
  expect(blocked({ ...state, may_ask: false }, false, pending)).toBe(
    'You have no living character in the party.',
  );
  expect(blocked(state, false, pending, { ...well, cause: 'other_map', fits: false })).toBe(
    'This adventure is on another map.',
  );
  expect(blocked(state, false, pending, well)).toBe(pending);
});

it('shows a refused first departure once on its card and asks again with the new losses', async () => {
  const mine = { ...question, confirmed: true, adventure: well.listing.id };
  const { rerender, update, user, post } = open({ ...state, question: mine });
  const detail = 'The party would lose its progress in The Bell.';
  update({
    ...state,
    adventures: [
      { ...well, version: 'party-only', losses: [{ code: 'starts_over', adventure: 'The Bell' }] },
    ],
  });
  rerender(
    <CampaignGame end={{ question: mine, ended: { reason: 'failed', id: mine.id, detail } }}>
      <GoingOnQuestion />
    </CampaignGame>,
  );
  expect(within(screen.getByRole('article')).getByRole('alert')).toHaveTextContent(detail);
  expect(screen.getAllByText(detail)).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Begin The Old Well' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('The Bell starts over if the party returns.');
  expect(screen.queryByText(detail)).toBeNull();
  expect(post.mock.calls.some(([method]) => method === 'POST')).toBe(false);
});

it('names who can ask to carry on even when the waiting character is yours', async () => {
  const snapshot = fixtureSnapshot('exploring', 'player');
  const game = snapshot.game;
  if (!game) throw new Error('Missing game');
  const candidate = { id: 'waiting', name: 'Wenna', starter: true };
  game.view.away = [
    {
      id: candidate.id,
      town_name: 'Hollin Ferry',
      name: candidate.name,
      class_id: 'cleric',
      class_name: 'Cleric',
      kind: 'player_character',
      conditions: [],
      dead: false,
    },
  ];
  game.waiting = [{ member_id: candidate.id, name: candidate.name, user_id: snapshot.user.id }];
  snapshot.table.kind = 'no_referee';
  snapshot.table.campaign = {
    ...state,
    may_ask: false,
    asker: 'Dan',
    carry_on: {
      status: 'ready',
      revision: game.revision,
      looking: false,
      leaving: ['Varek'],
      groups: [{ town: null, candidates: [candidate] }],
    },
  };
  const { user } = renderWithTable(<CarryOn />, { snapshot });
  const carry = screen.getByRole('button', { name: 'Carry on' });
  expect(carry).toHaveAccessibleDescription('Dan can ask.');
  await user.click(carry);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows the party at entry before a player declines an undo', async () => {
  const { user, post } = open(
    {
      ...state,
      lasting: true,
      question: {
        ...question,
        kind: 'undo',
        added_by: null,
        losses: [],
        entry: { party: ['Wren', 'Pim'], clock_rounds: 0 },
      },
    },
    false,
  );
  const card = within(screen.getByRole('group', { name: /Undo this visit to The Old Well/ }));
  expect(card.getByText(/goes back to the start of the visit with Wren and Pim/)).toBeVisible();
  post.mockResolvedValueOnce({});
  await user.click(card.getByRole('button', { name: 'Cancel' }));
  expect(post).toHaveBeenCalledWith('POST', expect.stringContaining('/questions/question/answers'), {
    body: { version: 'v1', game_number: 7, answer: 'refuse' },
  });
});

it('retries the failed attempt and clears the banner when the visit succeeds', async () => {
  const { user, post, snapshot } = open(
    {
      ...state,
      lasting: true,
      act: {
        id: 'act',
        kind: 'visit',
        attempt: 3,
        title: well.listing.name,
        asker: 'Cy',
        cause: 'The result is unknown.',
        status: 'failed',
        may_retry: true,
      },
    },
    false,
  );
  expect(screen.getByText('Visit to The Old Well')).toBeVisible();
  post.mockResolvedValueOnce({ ...snapshot.table, campaign: { ...state, lasting: true } });
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(post).toHaveBeenCalledWith('POST', expect.stringContaining('/acts/act/retry'), {
    body: { game_number: 7, attempt: 3 },
  });
  expect(screen.queryByText('The result is unknown.')).toBeNull();
});

it('keeps saves from a restored visit together and separates earlier visits to the same adventure', () => {
  const older = {
    id: 'older',
    adventure_name: 'The Bell',
    current: false,
    session_id: 'one',
    label: 'The ferry',
    autosave: false,
    mode: 'town',
    clock: { rounds: 0, turns: 0, days: 0 },
    created_by: null,
    created_at: '2026-12-01T12:00:00Z',
  };
  const before = { ...older, id: 'before', current: true, session_id: 'two' };
  const after = { ...before, id: 'after', session_id: 'three' };
  const saves = [after, before, older];
  expect(saveGroups(saves, true)).toEqual([
    { title: 'The Bell, this visit', items: [after, before] },
    { title: 'The Bell, earlier', items: [older] },
  ]);
  expect(saveGroups(saves, false)).toEqual([{ title: '', items: saves }]);
});

it('shows an undo of the missing game with the original party and only the losses at stake', async () => {
  const snapshot = fixtureSnapshot('exploring', 'player');
  snapshot.table.kind = 'no_referee';
  snapshot.table.campaign = {
    ...state,
    lasting: true,
    going_on: null,
    visit: {
      adventure: { ...well, current: true },
      entry: { party: ['Pim'], clock_rounds: 0, start_hour: 8 },
      version: 'entry',
      may_undo: true,
      stuck: false,
      losses: [{ code: 'autosaves' }],
    },
  };
  const api = createFakeApi();
  const post = vi.spyOn(api, 'request');
  const { user } = renderWithTable(<GameLost table={snapshot.table} />, { snapshot, api });
  await user.click(screen.getByRole('button', { name: 'Undo visit' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Undo this visit to The Old Well?' }));
  expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  expect(dialog.getByText(/goes back to day 1 with Pim/)).toBeVisible();
  expect(dialog.getByText("The party loses this visit's autosaves.")).toBeVisible();
  expect(dialog.queryByText(/separate games/)).toBeNull();
  post.mockResolvedValueOnce({
    ...snapshot.table,
    campaign: { ...state, question: { ...question, kind: 'undo' } },
  });
  await user.click(dialog.getByRole('button', { name: 'Undo visit' }));
  expect(post).toHaveBeenCalledWith('POST', expect.stringContaining('/campaign/undo'), {
    body: { game_number: 7, version: 'entry' },
  });
});
