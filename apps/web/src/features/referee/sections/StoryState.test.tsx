import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { commandResult, fakeProseLayout, refereeApi, withCommands } from '../testing/helpers';
import { SectionAlone } from '../testing/SectionAlone';
import { StoryState } from './StoryState';

function snapshotWith(flags: Record<string, unknown> = {}) {
  const snapshot = withCommands(
    fixtureSnapshot('exploring', 'referee'),
    'increment_flag',
    'join_party',
    'fail_quest',
  );
  if (!snapshot.game?.referee) throw new Error('The fixture has no referee state.');
  snapshot.game.referee.flags = flags as never;
  return snapshot;
}

let documents = 0;

async function openStory(flags: Record<string, unknown> = {}, document?: Record<string, unknown>) {
  const api = refereeApi();
  if (document) api.getAdventureDocument.mockResolvedValue(document);
  const snapshot = snapshotWith(flags);
  // The client keeps one adventure document per game, so a test with its own document plays its own game.
  if (document && snapshot.game)
    snapshot.game.session_id = `${snapshot.game.session_id}-own-document-${(documents += 1)}`;
  api.sendCommand.mockResolvedValue(commandResult(snapshot));
  const rendered = renderWithTable(<SectionAlone section={StoryState} />, { snapshot, api });
  const panel = rendered.container;
  await within(panel).findByRole('heading', { name: 'Triggers' });
  return { ...rendered, api, panel, snapshot };
}

function section(panel: HTMLElement, name: string): HTMLElement {
  const heading = within(panel).getByRole('heading', { name, level: 3 });
  const found = heading.closest('section');
  if (!found) throw new Error(`no section ${name}`);
  return found;
}

/** The accordion header buttons of a section, by their accessible names. */
function headers(region: HTMLElement): string[] {
  return within(region)
    .getAllByRole('button', { expanded: false })
    .filter((b) => b.closest('h3') !== null && b.closest('h3') !== region.querySelector('h3'))
    .map((b) => b.textContent ?? '');
}

/** The bell's document with triggers added, each watching a flag. */
function withTriggers(
  triggers: Array<{
    id: string;
    when: Record<string, unknown>;
    consequences?: Array<Record<string, unknown>>;
  }>,
): Record<string, unknown> {
  const document = structuredClone(bell.payload) as unknown as { triggers: unknown[] };
  for (const trigger of triggers) {
    document.triggers.push({
      conditions: [],
      repeatable: false,
      consequences: [],
      narrative: null,
      ...trigger,
    });
  }
  return document as unknown as Record<string, unknown>;
}

const watch = (id: string, key: string, value: unknown) => ({
  id,
  when: { pattern_type: 'flag_set', key, value },
});

afterEach(() => {
  Reflect.deleteProperty(Range.prototype, 'getClientRects');
  vi.restoreAllMocks();
  // The open sections are saved in the browser, and one test closes a section.
  window.localStorage.clear();
});

describe('the Quests tab', () => {
  it('lists every flag by its key with Show IDs off (issue 96)', async () => {
    const { panel } = await openStory();
    const flags = section(panel, 'Flags');
    for (const key of [
      'priory.altar',
      'priory.coffin',
      'priory.gashnak',
      'priory.hand',
      'priory.niche',
      'priory.pilgrim',
      'priory.prior',
      'priory.sluice',
      'priory.tongue',
      'priory.vestment_chest',
      'quest.bell',
    ]) {
      expect(
        within(flags).getByRole('button', { name: new RegExp(`^${key.replace('.', '\\.')}`) }),
      ).toBeVisible();
    }
    expect(within(flags).getAllByText('Not set')).toHaveLength(11);
  });

  it('sets a flag to the value the adventure uses with one button, underscores and all (issue 97)', async () => {
    const { panel, user, api } = await openStory();
    const flags = section(panel, 'Flags');
    await user.click(within(flags).getByRole('button', { name: /^priory\.prior/ }));
    expect(within(flags).getByRole('heading', { name: 'Values', level: 4 })).toBeVisible();
    expect(within(flags).getByText('laid_to_rest')).toBeVisible();
    expect(within(flags).getByText(/Set by the trigger/)).toHaveTextContent(
      'Set by the trigger Prior falls.',
    );
    await user.click(within(flags).getByRole('button', { name: 'Set priory.prior to "laid_to_rest"' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'set_flag', key: 'priory.prior', value: 'laid_to_rest' },
        expect.any(Number),
      ),
    );
  });

  it('marks a set value that matches no value the adventure uses', async () => {
    const { panel } = await openStory({ 'priory.prior': 'laid to rest', 'priory.gashnak': 'beaten' });
    const flags = section(panel, 'Flags');
    const prior = within(flags).getByRole('button', { name: /^priory\.prior/ });
    expect(prior).toHaveTextContent('laid to rest');
    expect(within(prior).getByText('No match')).toBeVisible();
    expect(
      within(within(flags).getByRole('button', { name: /^priory\.gashnak/ })).queryByText('No match'),
    ).toBeNull();
  });

  it('offers the values in every set_flag form, and fills the field with one', async () => {
    const { panel, user } = await openStory();
    const flags = section(panel, 'Flags');
    await user.click(within(flags).getByRole('button', { name: /^priory\.prior/ }));
    await user.click(within(flags).getByRole('button', { name: 'Set another value' }));
    const values = await within(flags).findByRole('group', { name: 'Values in this adventure' });
    await user.click(within(values).getByRole('button', { name: 'laid_to_rest' }));
    expect(within(flags).getByRole('textbox')).toHaveValue('laid_to_rest');
  });

  it('titles each trigger by its ID in words, with what fires it under the title (issue 101)', async () => {
    const { panel } = await openStory();
    const triggers = section(panel, 'Triggers');
    expect(headers(triggers).map((text) => text.split(/(?=The |Gashnak|Osric|A )/)[0])).toEqual([
      'Landing',
      'Drain folk talk',
      'Gashnak falls',
      'Pilgrim freed',
      'Pilgrim dies',
      'Pilgrim home',
      'Bell louder',
      'Sluice runs',
      'Hand taken',
      'Hand taken in peace',
      'Choir toll',
      'Prior falls',
      'Bone hall door freed',
      'Wardens door freed',
      'Tomb doors freed',
      'Sluice door freed',
      'Belfry door freed',
      'Altar emptied',
      'Coffin opened',
      'Niche emptied',
      'Vestment chest opened',
      'Tongue taken',
    ]);
  });

  it('shows the guidance an author wrote for a trigger, with its line breaks (issue 98)', async () => {
    const document = structuredClone(bell.payload) as unknown as {
      triggers: Array<{ id: string; narrative: Record<string, string> | null }>;
    };
    const choir = document.triggers.find((t) => t.id === 'choir_toll');
    if (!choir?.narrative) throw new Error('no choir toll');
    choir.narrative.guidance = 'Keep the bell quiet.\nLet the players hear it once.';
    const { panel, user } = await openStory({}, document as unknown as Record<string, unknown>);
    const triggers = section(panel, 'Triggers');
    await user.click(within(triggers).getByRole('button', { name: /^Choir toll/ }));
    expect(within(triggers).getByRole('heading', { name: 'Narration notes', level: 5 })).toBeVisible();
    const guidance = within(triggers).getByText(/Keep the bell quiet/);
    expect(guidance.textContent).toBe('Keep the bell quiet.Let the players hear it once.');
    expect(guidance.querySelectorAll('br')).toHaveLength(1);
    expect(within(triggers).getByRole('heading', { name: 'When it fires', level: 5 })).toBeVisible();
    expect(within(triggers).queryByText('For you')).toBeNull();
  });

  it('clamps a long narration text to eight lines with Show more, and Show less closes it again', async () => {
    fakeProseLayout();
    const document = structuredClone(bell.payload) as unknown as {
      triggers: Array<{ id: string; narrative: Record<string, string> | null }>;
    };
    const choir = document.triggers.find((t) => t.id === 'choir_toll');
    if (!choir?.narrative) throw new Error('no choir toll');
    choir.narrative.guidance = Array.from(
      { length: 12 },
      (_, index) => `Line ${index + 1} of the notes.`,
    ).join('\n');
    const { panel, user } = await openStory({}, document as unknown as Record<string, unknown>);
    const triggers = section(panel, 'Triggers');
    await user.click(within(triggers).getByRole('button', { name: /^Choir toll/ }));
    const more = within(triggers).getByRole('button', { name: 'Show more' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    const controlled = globalThis.document.getElementById(more.getAttribute('aria-controls') ?? '');
    expect(controlled).toHaveTextContent(/Line 1 of the notes/);
    await user.click(more);
    expect(within(triggers).getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('puts what the players read on a parchment slip with no heading over it', async () => {
    const { panel, user } = await openStory();
    const quests = section(panel, 'Quests');
    await user.click(within(quests).getByRole('button', { name: /^The Hand of Saint Corvane/ }));
    const slips = within(quests).getAllByRole('group', { name: 'Players read' });
    expect(slips.length).toBeGreaterThan(0);
    expect(within(quests).getAllByText('Offer').length).toBeGreaterThan(0);
    expect(within(quests).queryByText('Players read')).toBeNull();
  });

  it('fires a trigger by hand from the list, and Mark fired records it without running it', async () => {
    const { panel, user, api } = await openStory();
    const triggers = section(panel, 'Triggers');
    await user.click(within(triggers).getByRole('button', { name: /^Choir toll/ }));
    expect(within(triggers).getByRole('button', { name: 'Fire trigger' })).toBeVisible();
    expect(within(triggers).getByText('Applies what the trigger does and marks it fired.')).toBeVisible();
    const mark = within(triggers).getByRole('button', { name: 'Mark fired' });
    expect(mark).toHaveAccessibleDescription('');
    await user.click(mark);
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'mark_trigger_fired', trigger_id: 'choir_toll' },
        expect.any(Number),
      ),
    );
    // A trigger that fires once and has fired shows its badge and no buttons.
    await user.click(within(triggers).getByRole('button', { name: /^Landing/ }));
    const landing = within(triggers)
      .getByRole('button', { name: /^Landing/ })
      .closest('[data-state]');
    expect(
      landing && within(landing as HTMLElement).queryByRole('button', { name: 'Mark fired' }),
    ).toBeNull();
    expect(screen.queryByText('Already fired')).toBeNull();
  });

  it('fires a trigger past a part that bxapi refuses, and keeps the refusal on screen once it has fired', async () => {
    const { panel, user, api, snapshot } = await openStory();
    const triggers = section(panel, 'Triggers');
    api.sendCommand.mockImplementation((_id, command) => {
      const refused = command.command_type === 'join_party';
      if (command.command_type === 'mark_trigger_fired' && snapshot.game?.referee)
        snapshot.game.referee = {
          ...snapshot.game.referee,
          fired_triggers: [...snapshot.game.referee.fired_triggers, 'gashnak_falls'],
        };
      return Promise.resolve(
        commandResult(snapshot, {
          accepted: !refused,
          rejections: refused
            ? [{ code: 'party.join.already_joined', params: { character_ref: 'osric-penn' } }]
            : [],
        }),
      );
    });
    await user.click(within(triggers).getByRole('button', { name: /^Gashnak falls/ }));
    await user.click(within(triggers).getByRole('button', { name: 'Fire trigger' }));
    expect(await within(triggers).findByText(/^Osric Penn has already joined the party once/)).toBeVisible();
    await waitFor(() =>
      expect(within(triggers).queryByRole('button', { name: 'Fire trigger' })).not.toBeInTheDocument(),
    );
    expect(within(triggers).getByText(/^Osric Penn has already joined the party once/)).toBeVisible();
    expect(api.sendCommand.mock.calls.map((call) => call[1].command_type)).toEqual([
      'set_flag',
      'join_party',
      'add_journal_entry',
      'mark_trigger_fired',
    ]);
  });

  it('finds a flag with what uses it, and counts each section', async () => {
    const { panel, user } = await openStory();
    await user.type(
      within(panel).getByRole('searchbox', { name: 'Search quests, flags, gates, and triggers' }),
      'priory.sluice',
    );
    await waitFor(() => expect(within(section(panel, 'Flags')).getByText('1 of 11')).toBeVisible());
    expect(within(section(panel, 'Triggers')).getByText('1 of 22')).toBeVisible();
    expect(within(section(panel, 'Gates')).getByText('2 of 4')).toBeVisible();
    expect(within(section(panel, 'Quests')).getByText('No matching quests')).toBeVisible();
    expect(within(section(panel, 'Triggers')).getByRole('button', { name: /^Sluice runs/ })).toBeVisible();
    expect(
      within(section(panel, 'Gates')).getByRole('button', { name: /^Stairs down in the flooded stair/ }),
    ).toBeVisible();
  });

  it('follows a flag key from a trigger to the flag, and moves focus to its header', async () => {
    const { panel, user } = await openStory();
    const triggers = section(panel, 'Triggers');
    await user.click(within(triggers).getByRole('button', { name: /^Sluice runs/ }));
    const then = within(triggers).getByRole('heading', { name: 'Then', level: 5 })
      .parentElement as HTMLElement;
    await user.click(within(then).getByRole('button', { name: 'priory.sluice' }));
    const header = within(section(panel, 'Flags')).getByRole('button', { name: /^priory\.sluice/ });
    await waitFor(() => expect(header).toHaveFocus());
    expect(header).toHaveAttribute('aria-expanded', 'true');
  });

  it('lists the gates by where they are, and sets the flag a gate needs', async () => {
    const { panel, user, api } = await openStory();
    const gates = section(panel, 'Gates');
    expect(headers(gates)).toEqual([
      "Door to the chapel of Saint CorvaneThe Undercroft in the priory on Corvane's Holm",
      "Door to the prior's studyThe Crypts in the priory on Corvane's Holm",
      "Stairs down in the flooded stairThe Crypts in the priory on Corvane's Holm",
      "Stairs up in the foot of the flooded stairThe Drowned Belfry in the priory on Corvane's Holm",
    ]);
    await user.click(within(gates).getByRole('button', { name: /^Stairs down in the flooded stair/ }));
    expect(within(gates).getByText('Now: not set.')).toBeVisible();
    expect(within(gates).getByText('Refusal')).toBeVisible();
    await user.click(within(gates).getByRole('button', { name: 'Set priory.sluice to "open"' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'set_flag', key: 'priory.sluice', value: 'open' },
        expect.any(Number),
      ),
    );
  });

  it('tells 3 from "3", true, and empty text in the values and in the form (issue 97)', async () => {
    const document = withTriggers([
      watch('rev_true', 'rev.k', true),
      watch('rev_number', 'rev.k', 3),
      watch('rev_text', 'rev.k', '3'),
      watch('rev_empty', 'rev.k', ''),
    ]);
    const { panel, user, api } = await openStory({}, document);
    const flags = section(panel, 'Flags');
    await user.click(within(flags).getByRole('button', { name: /^rev\.k/ }));
    const values = flags;
    expect(within(values).getByText('(empty text)')).toBeVisible();
    expect(within(values).getByText('(number)')).toBeVisible();
    expect(within(values).getByText('(text)')).toBeVisible();
    const sent = async (name: string) => {
      api.sendCommand.mockClear();
      await user.click(within(flags).getByRole('button', { name }));
      await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
      return api.sendCommand.mock.calls[0]?.[1];
    };
    expect(await sent('Set rev.k to 3')).toMatchObject({ key: 'rev.k', value: 3 });
    expect(await sent('Set rev.k to "3"')).toMatchObject({ key: 'rev.k', value: '3' });
    expect(await sent('Set rev.k to ""')).toMatchObject({ key: 'rev.k', value: '' });
    expect(await sent('Set rev.k to true')).toMatchObject({ key: 'rev.k', value: true });

    await user.click(within(flags).getByRole('button', { name: 'Set another value' }));
    const group = await within(flags).findByRole('group', { name: 'Values in this adventure' });
    const names = within(group)
      .getAllByRole('button')
      .map((b) => b.textContent?.trim());
    expect(names).toEqual(['(empty text)', '3 (number)', '3 (text)', 'true']);
    // The values sit under the Value field and above its hint.
    const hint = within(flags).getByText('A word, a number, or true or false.');
    expect(group.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens a section that holds a match, and lets the referee close it during the search (issue 96)', async () => {
    const { panel, user } = await openStory();
    const flagsHeading = within(panel).getByRole('heading', { name: 'Flags', level: 3 });
    await user.click(within(flagsHeading).getByRole('button'));
    expect(within(section(panel, 'Flags')).queryByRole('button', { name: /^priory\.sluice/ })).toBeNull();
    const search = within(panel).getByRole('searchbox', {
      name: 'Search quests, flags, gates, and triggers',
    });
    await user.type(search, 'priory.sluice');
    expect(
      await within(section(panel, 'Flags')).findByRole('button', { name: /^priory\.sluice/ }),
    ).toBeVisible();
    await user.click(within(flagsHeading).getByRole('button'));
    expect(within(section(panel, 'Flags')).queryByRole('button', { name: /^priory\.sluice/ })).toBeNull();
    // Clearing the search puts the section back as the referee had left it before the search: closed.
    await user.clear(search);
    await waitFor(() =>
      expect(within(flagsHeading).getByRole('button')).toHaveAttribute('aria-expanded', 'false'),
    );
  });

  it('moves focus to the first use that Show more reveals', async () => {
    const document = withTriggers(
      Array.from({ length: 7 }, (_, i) => watch(`rev_watch_${i}`, 'rev.many', 'x')),
    );
    const { panel, user } = await openStory({}, document);
    const flags = section(panel, 'Flags');
    await user.click(within(flags).getByRole('button', { name: /^rev\.many/ }));
    const more = within(flags).getByRole('button', { name: 'Show 2 more' });
    more.focus();
    await user.keyboard('{Enter}');
    expect(within(flags).queryByRole('button', { name: 'Show 2 more' })).toBeNull();
    const revealed = within(flags).getByRole('button', { name: 'Rev watch 5' });
    await waitFor(() => expect(revealed).toHaveFocus());
  });

  it('tells two triggers apart when their titles read alike', async () => {
    const document = withTriggers([watch('dup_x', 'rev.d', 'one'), watch('dup.x', 'rev.d', 'one')]);
    const { panel, user } = await openStory({}, document);
    const triggers = section(panel, 'Triggers');
    expect(within(triggers).getByRole('button', { name: /^Dup x \(dup_x\)/ })).toBeVisible();
    expect(within(triggers).getByRole('button', { name: /^Dup x \(dup\.x\)/ })).toBeVisible();
    const flags = section(panel, 'Flags');
    await user.click(within(flags).getByRole('button', { name: /^rev\.d/ }));
    const uses = within(flags)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
      .filter((text) => text?.startsWith('Fires the trigger'));
    expect(uses).toEqual(['Fires the trigger Dup x (dup_x).', 'Fires the trigger Dup x (dup.x).']);
  });

  it('keeps focus on a button while its command runs, and moves it to the trigger once the trigger has fired', async () => {
    const { panel, user, api } = await openStory();
    const triggers = section(panel, 'Triggers');
    const header = within(triggers).getByRole('button', { name: /^Bell louder/ });
    await user.click(header);
    let finish: (value: ReturnType<typeof commandResult>) => void = () => {};
    api.sendCommand.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const mark = within(triggers).getByRole('button', { name: 'Mark fired' });
    mark.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mark).toHaveAttribute('aria-busy', 'true'));
    expect(mark).not.toBeDisabled();
    expect(mark).toHaveFocus();
    const fired = fixtureSnapshot('exploring', 'referee');
    if (!fired.game?.referee) throw new Error('The fixture has no referee state.');
    fired.game.referee.fired_triggers = ['bell_louder'];
    finish(commandResult(fired));
    await waitFor(() => expect(within(triggers).queryByRole('button', { name: 'Mark fired' })).toBeNull());
    await waitFor(() => expect(header).toHaveFocus());
  });
});

describe('a trigger’s name and a counted flag', () => {
  const counting = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    when: { pattern_type: 'flag_set', key: 'crypt.skeletons', value: null },
    conditions: [{ condition_type: 'flag_at_least', key: 'crypt.skeletons', value: 8, negate: false }],
    consequences: [{ command_type: 'increment_flag', key: 'crypt.skeletons', by: 1 }],
    ...extra,
  });

  it('titles a trigger by its name, keeps its ID beside it, and finds it by either', async () => {
    const document = withTriggers([
      counting('all_eight', { name: 'The last skeleton falls' }),
      watch('plain_one', 'rev.d', 'one'),
    ]);
    const { panel, user } = await openStory({}, document);
    const triggers = section(panel, 'Triggers');
    expect(within(triggers).getByRole('button', { name: /^The last skeleton falls/ })).toBeVisible();
    // The ID reads as it does for any trigger, so a title from the ID needs no mark and a name keeps it.
    expect(within(triggers).getByRole('button', { name: /^Plain one/ })).toBeVisible();
    await user.type(within(panel).getByRole('searchbox'), 'skeleton falls');
    expect(
      headers(section(panel, 'Triggers')).map((text) => text.split(/(?=When|Each|The party)/)[0]),
    ).toEqual(expect.arrayContaining([expect.stringContaining('The last skeleton falls')]));
    expect(within(panel).queryByRole('button', { name: /^Plain one/ })).toBeNull();
    await user.clear(within(panel).getByRole('searchbox'));
    await user.type(within(panel).getByRole('searchbox'), 'all_eight');
    expect(await within(panel).findByRole('button', { name: /^The last skeleton falls/ })).toBeVisible();
  });

  it('marks a trigger fired with its name', async () => {
    const document = withTriggers([counting('all_eight', { name: 'The last skeleton falls' })]);
    const { panel, user, api } = await openStory({}, document);
    const triggers = section(panel, 'Triggers');
    await user.click(within(triggers).getByRole('button', { name: /^The last skeleton falls/ }));
    await user.click(within(triggers).getByRole('button', { name: 'Mark fired' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'mark_trigger_fired', trigger_id: 'all_eight', name: 'The last skeleton falls' },
        expect.any(Number),
      ),
    );
  });

  it('adds to a flag the adventure counts, and gives a flag it doesn’t count no row', async () => {
    const { panel, user, api } = await openStory(
      { 'crypt.skeletons': 3 },
      withTriggers([counting('all_eight')]),
    );
    const flags = section(panel, 'Flags');
    await user.click(within(flags).getByRole('button', { name: /^crypt\.skeletons/ }));
    const amount = within(flags).getByRole('spinbutton', { name: 'Amount to add to crypt.skeletons' });
    expect(amount).toHaveDisplayValue('1');
    expect(amount).toHaveAttribute('aria-valuemin', '1');
    expect(amount).toHaveAttribute('aria-valuemax', '1000000');
    await user.clear(amount);
    await user.type(amount, '4');
    await user.click(within(flags).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'increment_flag', key: 'crypt.skeletons', by: 4 },
        expect.any(Number),
      ),
    );
    await user.click(within(flags).getByRole('button', { name: /^priory\.prior/ }));
    expect(within(flags).getAllByRole('spinbutton')).toHaveLength(1);
  });

  it('shows bxapi’s refusal in the flag’s body when the flag holds a word', async () => {
    const { panel, user, api, snapshot } = await openStory(
      { 'crypt.skeletons': 'many' },
      withTriggers([counting('all_eight')]),
    );
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        accepted: false,
        rejections: [{ code: 'session.command.flag_not_a_count', params: { key: 'crypt.skeletons' } }],
      }),
    );
    const flags = section(panel, 'Flags');
    await user.click(within(flags).getByRole('button', { name: /^crypt\.skeletons/ }));
    await user.click(within(flags).getByRole('button', { name: 'Add' }));
    expect(await within(flags).findByText('Action not allowed')).toBeVisible();
    // The wording is the text layer's: the refusal names the flag.
    expect(within(flags).getByRole('alert')).toHaveTextContent(/crypt\.skeletons/i);
  });

  it('counts a flag that an increment alone names', async () => {
    const { panel, user } = await openStory(
      {},
      withTriggers([
        {
          id: 'tally',
          when: { pattern_type: 'flag_set', key: 'rev.d', value: 'one' },
          consequences: [{ command_type: 'increment_flag', key: 'crypt.tally', by: 1 }],
        },
      ]),
    );
    const flags = section(panel, 'Flags');
    await user.click(within(flags).getByRole('button', { name: /^crypt\.tally/ }));
    expect(within(flags).getByRole('spinbutton', { name: 'Amount to add to crypt.tally' })).toBeVisible();
    expect(within(flags).queryByText('Nothing in this adventure sets or checks this flag.')).toBeNull();
  });
});

describe('Failing a quest', () => {
  /** The bell's document, whose first quest ends the adventure and fails with a flag. */
  function failing() {
    const document = structuredClone(bell.payload) as unknown as {
      quests: Array<{ failure?: unknown; concludes_adventure: boolean; narrative: { failure: string } }>;
    };
    const [quest] = document.quests;
    if (quest === undefined) throw new Error('No quest.');
    quest.failure = {
      pattern: { pattern_type: 'flag_set', key: 'priory.gashnak', value: 'fled' },
      conditions: [],
    };
    quest.concludes_adventure = true;
    quest.narrative.failure = 'Gashnak is long gone.';
    return document as unknown as Record<string, unknown>;
  }

  async function openQuest() {
    const rendered = await openStory({}, failing());
    const quests = section(rendered.panel, 'Quests');
    const header = within(quests).getByRole('button', { name: /^Break the Red Thumbs/ });
    if (header.getAttribute('aria-expanded') !== 'true') await rendered.user.click(header);
    const fail = () => within(quests).getAllByRole('button', { name: 'Fail quest' })[0] as HTMLElement;
    return { ...rendered, quests, header, fail };
  }

  it('says when the quest fails, and shows the text that players read then', async () => {
    const { quests } = await openQuest();
    expect(within(quests).getByText('Fails when:').closest('p')).toHaveTextContent(/priory\.gashnak/);
    expect(within(quests).getByText('Gashnak is long gone.')).toBeInTheDocument();
  });

  it('asks first, then sends the command, moves focus to the quest, and drops what no longer applies', async () => {
    const { quests, user, api, snapshot, header, fail } = await openQuest();
    const failed = structuredClone(snapshot);
    const state = failed.game?.referee?.quests.red_thumbs;
    if (state === undefined) throw new Error('No quest state.');
    state.status = 'failed';
    api.sendCommand.mockResolvedValue(commandResult(failed));
    const requirements = within(quests).getAllByText(/^(Any objective|All objectives)$/).length;
    await user.click(fail());
    const dialog = await screen.findByRole('alertdialog', { name: 'Fail “Break the Red Thumbs”?' });
    expect(dialog).toHaveTextContent(
      "The party can't complete it after this, and it pays nothing. The adventure goes on.",
    );
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Fail quest' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'fail_quest', quest_id: 'red_thumbs' },
        expect.any(Number),
      ),
    );
    await waitFor(() => expect(header).toHaveTextContent('Failed'));
    await waitFor(() => expect(header).toHaveFocus());
    expect(within(quests).queryByText('Fails when:')).toBeNull();
    expect(within(quests).queryAllByText(/^(Any objective|All objectives)$/)).toHaveLength(requirements - 1);
  });
});
