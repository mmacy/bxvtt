import { BxvttProblemError } from '@bxvtt/shared/client';
import { PROBLEM_CODES } from '@bxvtt/shared/protocol';
import { describeRejection, emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { toast } from '@/ui';
import { toastStore } from '@/ui/components/toastStore';
import { describeProblem, reportError, underTitle } from './api';

describe('describeProblem', () => {
  it('has its own words for every problem code', () => {
    const generic: string[] = [];
    for (const [code, status] of Object.entries(PROBLEM_CODES)) {
      const message = describeProblem(
        new BxvttProblemError({
          type: 'about:blank',
          title: code,
          status,
          code,
          detail: 'The server says why.',
        }),
      );
      // Three requests that no screen should send share the title, and tell the reader only to reload.
      if (message.title === "That didn't work" && message.detail !== 'Reload the page.') generic.push(code);
    }
    // A code without its own text here falls through to "That didn't work. Try again." Add a line to FIXED in api.ts.
    expect(generic).toEqual([]);
  });

  it.each([{}, { no_referee: true }])('tells the reader of an old page to reload it (%o)', (extra) => {
    const unnumbered = new BxvttProblemError({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      code: 'bad_request',
      detail: "The request doesn't say which game it's for. Send `game_number`.",
      ...extra,
    });
    expect(describeProblem(unnumbered).detail).toBe('Reload the page.');
  });

  it('titles a file the game service refused, and keeps its message apart from the server’s sentence', () => {
    const refused = (extra: Record<string, unknown>) =>
      describeProblem(
        new BxvttProblemError({
          type: 'about:blank',
          title: 'Unprocessable Content',
          status: 422,
          code: 'content_invalid',
          detail: "The game service can't load this save.",
          ...extra,
        }),
      );
    expect(refused({ engine_detail: 'save document failed validation: party.0.hp' })).toEqual({
      code: 'content_invalid',
      title: "The game service can't load this file",
      detail: "The game service can't load this save.",
      engineDetail: 'save document failed validation: party.0.hp',
    });
    // The game's reasons come before the server's sentence.
    const reason = { code: 'session.start.placement_invalid', params: {} };
    expect(refused({ engine_detail: 'placement: bad', rejections: [reason] }).detail).toBe(
      `${describeRejection(reason, emptyContext())} The game service can't load this save.`,
    );
    // Another refused value, such as a treasure type letter, has no engine message and keeps its title.
    expect(refused({})).toEqual({
      code: 'content_invalid',
      title: "That file isn't valid",
      detail: "The game service can't load this save.",
    });
  });

  it('words a toast for a refused file with the sentence alone, and keeps the title for another problem', () => {
    const problem = (extra: Record<string, unknown>, detail: string) =>
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Unprocessable Content',
        status: 422,
        code: 'content_invalid',
        detail,
        ...extra,
      });
    toast.clear();
    reportError(
      problem({ engine_detail: 'save document failed validation' }, "The game service can't load this save."),
      {
        title: "Couldn't restore the save",
      },
    );
    const [refused] = toastStore.getSnapshot();
    expect(refused?.title).toBe("Couldn't restore the save");
    expect(refused?.description).toBe("The game service can't load this save.");
    toast.clear();
    reportError(problem({}, 'The dice expression is wrong.'), { title: "Couldn't restore the save" });
    expect(toastStore.getSnapshot()[0]?.description).toBe(
      "That file isn't valid. The dice expression is wrong.",
    );
    toast.clear();
  });

  it('words a refusal the server wrote for a person with its sentence alone under a toast title', () => {
    const forbidden = new BxvttProblemError({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      code: 'forbidden',
      detail: 'You can erase only your own map marks.',
    });
    toast.clear();
    reportError(forbidden, { title: "Couldn't erase the mark" });
    const [shown] = toastStore.getSnapshot();
    expect(shown?.title).toBe("Couldn't erase the mark");
    expect(shown?.description).toBe('You can erase only your own map marks.');
    expect(underTitle(describeProblem(forbidden))).toBe(shown?.description);
    // Any other problem keeps its own title as the first sentence.
    const missing = describeProblem(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Not found',
        status: 404,
        code: 'not_found',
        detail: 'Nothing is here.',
      }),
    );
    expect(underTitle(missing)).toBe(`${missing.title}. ${missing.detail}`);
    toast.clear();
  });

  it('tells the player to wait when a proxy answers for the server', () => {
    const message = describeProblem(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Bad gateway',
        status: 502,
        code: 'server_unavailable',
        detail: 'The proxy answered.',
      }),
    );
    expect(message.title).toBe("The bxvtt server isn't responding");
    expect(message.detail).toBe('Wait a few seconds and try again.');
  });

  it.each([
    ['game_active', 409, 'Wren is in the party. Retire Wren first.'],
    ['party_invalid', 422, 'The party is full.'],
    ['duplicate_character', 409, 'Wren is already in the party.'],
  ])("passes the server's sentence for %s through", (code, status, detail) => {
    const message = describeProblem(
      new BxvttProblemError({ type: 'about:blank', title: code, status, code, detail }),
    );
    expect(message.detail).toBe(detail);
  });

  it('says the game service is out of date, not unreachable, for an engine that is too old', () => {
    const message = describeProblem(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Service Unavailable',
        status: 503,
        code: 'bxapi_outdated',
        detail: 'The server says why.',
      }),
    );
    expect(message.title).toBe('The game service is out of date');
    expect(message.detail).toBe("Games can't run until the server host updates it.");
  });

  it('keeps the retry sentence by default, and leaves it out beside a Try again control', () => {
    const serverError = new BxvttProblemError({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'internal_error',
      detail: 'The server failed.',
    });
    expect(describeProblem(serverError).detail).toBe(
      'Try again. If it keeps happening, contact the server host.',
    );
    expect(describeProblem(serverError, { retryControl: true }).detail).toBe(
      'If it keeps happening, contact the server host.',
    );
    const thrown = new Error('boom');
    expect(describeProblem(thrown).detail).toBe('Try again. If it keeps happening, reload the page.');
    expect(describeProblem(thrown, { retryControl: true }).detail).toBe(
      'If it keeps happening, reload the page.',
    );
    // A detail with no retry sentence reads the same either way.
    const network = new TypeError('Failed to fetch');
    expect(describeProblem(network, { retryControl: true }).detail).toBe(describeProblem(network).detail);
  });

  it('says once that a value isn’t accepted, with no second instruction to check', () => {
    const message = describeProblem(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        code: 'validation_error',
        detail: 'The server says why.',
      }),
    );
    expect(message.title).toBe('Check what you entered');
    expect(message.detail).toBe("One of these values isn't accepted.");
  });

  it('says what is wrong with the dice of a command, by the field that has them', () => {
    const message = describeProblem(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Unprocessable Entity',
        status: 422,
        code: 'validation_error',
        detail: 'The server says why.',
        errors: [
          {
            path: ['grant_coins', 'coins_dice'],
            message: 'for developers',
            type: 'dice_out_of_range',
            ctx: { highest: 5_999_994, limit: 1_000_000, minimum: 1 },
          },
          { path: ['grant_coins', 'denomination'], message: 'for developers' },
        ],
      }),
    );
    expect(message.diceErrors).toEqual({
      coins_dice: 'These dice can roll 5,999,994, and the limit is 1,000,000.',
    });
  });
});

describe('describeProblem in a game with no referee', () => {
  /** What a person reads for a problem, as the title and the sentence under it. */
  const read = (code: string, extra: Record<string, unknown> = {}, detail = 'The server says why.') => {
    const message = describeProblem(
      new BxvttProblemError({
        type: 'about:blank',
        title: code,
        status: 400,
        code,
        detail,
        no_referee: true,
        ...extra,
      }),
    );
    return [message.title, message.detail];
  };

  it('never uses a word of a table with a referee', () => {
    // Nobody can say which kind of game a code that matches nothing was for. The others need a referee to occur.
    const elsewhere = ['invite_invalid', 'last_referee', 'token_retired'];
    for (const code of Object.keys(PROBLEM_CODES))
      if (!elsewhere.includes(code))
        expect(read(code).join(' '), code).not.toMatch(/\b(referee|caller|seat|lobby|table)s?\b/i);
  });

  it('says nothing of a referee where only a referee could do more', () => {
    const unknown = ["That didn't work", 'Try again.'];
    const detail = "That didn't work.";
    expect(read('referee_required', {}, detail)[0]).toBe(unknown[0]);
    expect(read('referee_command', {}, detail)[0]).toBe(unknown[0]);
    expect(read('forbidden', { reason: 'not_offered' }, detail)[0]).toBe(unknown[0]);
    expect(read('referee_required', {}, 'Every roll in this game is open.')).toEqual([
      'Every roll in this game is open',
      '',
    ]);
  });

  it('puts a sentence that says everything in the title', () => {
    expect(read('game_active', {}, 'The adventure has begun.')).toEqual(['The adventure has begun', '']);
    expect(read('restore_pending', {}, "You've already asked to restore a save.")).toEqual([
      "You've already asked to restore a save",
      '',
    ]);
    expect(read('walk_stopped', {}, 'The walk stopped.')).toEqual(['The walk stopped', '']);
    expect(read('revision_conflict')).toEqual(['The game changed before you acted', '']);
    expect(read('revision_conflict', { acted_first: { user_id: 'usr_x', seq: 4 } })).toEqual([
      'The game changed before you acted',
      '',
    ]);
    expect(read('validation_error', { reason: 'person_gone', name: 'Cass' })).toEqual([
      'Cass is no longer in this game',
      '',
    ]);
    expect(read('validation_error', { reason: 'person_gone', name: null })[0]).toBe(
      'That person is no longer in this game',
    );
    expect(read('not_found', { resource: 'question' })[0]).toBe('The question closes before you can answer.');
    expect(read('not_found', { resource: 'question', name: 'Dee' })).toEqual([
      'Dee cancels the question.',
      '',
    ]);
    expect(read('not_found', { resource: 'adventure' }, 'Adventure not found.')).toEqual([
      'Adventure not found',
      '',
    ]);
    // An adventure that a game had is as gone as anything else.
    const gone = "That's no longer here. Reload the page.";
    expect(read('not_found', { resource: 'adventure' }, gone)).toEqual([
      "That's no longer here",
      'Reload the page.',
    ]);
    expect(read('duplicate_character', {}, 'That character is already in the party.')).toEqual([
      'That character is already in the party',
      '',
    ]);
  });

  it('says who may do it, and how much room the party has', () => {
    const forbidden = (extra: Parameters<typeof read>[1]) =>
      read('forbidden', extra, 'The server’s own words.');
    expect(forbidden({ reason: 'party_room', places: 2 })).toEqual([
      'The party has room for 2 more characters',
      '',
    ]);
    expect(forbidden({ reason: 'party_room', places: 1 })[0]).toBe('The party has room for 1 more character');
    expect(forbidden({ reason: 'party_room', places: 0 })[0]).toBe('The party is full');
    expect(forbidden({ reason: 'starter_only', act: 'remove_person', name: 'Cass' })[0]).toBe(
      'Only Cass can remove someone from this game',
    );
    expect(forbidden({ reason: 'starter_only', act: 'delete_game', name: 'Cass' })[0]).toBe(
      'Only Cass can delete this game',
    );
    const played = { reason: 'played_in_game', character: 'Wren', game: 'The Drowned Bell' } as const;
    expect(forbidden({ ...played, name: 'Cass' })[0]).toBe(
      "You can't delete Wren while Cass plays them in The Drowned Bell",
    );
    expect(forbidden({ ...played, name: null })[0]).toBe(
      "You can't delete Wren while someone else plays them in The Drowned Bell",
    );
  });

  it('tells a missing key from a wrong one, and what needs it', () => {
    const key = (reason: string, act: string) => read('host_key_required', { reason, act });
    expect(key('key_missing', 'add_adventure')).toEqual([
      'Adding an adventure needs the host key',
      'Ask the server host for it.',
    ]);
    expect(key('key_missing', 'roll_dungeon')[0]).toBe('Rolling a dungeon needs the host key');
    expect(key('key_missing', 'start_game')[0]).toBe('Starting a game needs the host key');
    expect(key('key_wrong', 'add_adventure')).toEqual([
      "That host key isn't right",
      'Check it with the server host.',
    ]);
  });

  it('words a wait from the seconds that the server sends', () => {
    const wait = (reason: string, retry_after: number) => read('rate_limited', { reason, retry_after });
    expect(wait('rolling_fast', 12)).toEqual(["You're rolling too quickly", 'Wait 12 seconds.']);
    expect(wait('acting_fast', 1)).toEqual(["You're acting too quickly", 'Wait 1 second.']);
    expect(wait('return_link_fast', 61)).toEqual(['Too many sign-ins', 'Wait 2 minutes.']);
    expect(wait('return_link_fast', 60)[1]).toBe('Wait 1 minute.');
    // A wait doesn't change either of these, so each reads as it does without the limit.
    expect(wait('return_link_invalid', 60)).toEqual(read('return_link_invalid'));
    expect(wait('unauthorized', 60)).toEqual(read('unauthorized'));
  });

  it('says why an adventure was refused, and who can fix it', () => {
    expect(read('content_invalid', { reason: 'too_many_hooks', limit: 20 })).toEqual([
      "This adventure can't be added",
      'It has more than 20 lines under Why go.',
    ]);
    expect(read('content_invalid', { reason: 'town_too_long', limit: 10_000 })[1]).toBe(
      "Its town's name or description is longer than 10,000 characters.",
    );
    expect(read('content_invalid', { reason: 'adventure_rolled' })).toEqual([
      "This dungeon can't be played",
      'Roll a new one.',
    ]);
    expect(read('content_invalid', { reason: 'problems', problem_count: 4 })).toEqual([
      "This adventure can't be played",
      'It has 4 problems. To see them, add the file at a table you referee.',
    ]);
    expect(read('content_invalid', { reason: 'problems', problem_count: 1 })[1]).toBe(
      'It has 1 problem. To see it, add the file at a table you referee.',
    );
    expect(read('content_invalid', { reason: 'not_adventure' })).toEqual([
      "This file isn't an adventure",
      '',
    ]);
    expect(read('content_invalid', { reason: 'roll_refused' })).toEqual([
      "The game rolled a dungeon it can't play",
      '',
    ]);
    expect(read('version_unsupported')).toEqual([
      'This adventure file was made for a newer version of the game service',
      'Ask the server host to update it.',
    ]);
    expect(read('content_invalid', { reason: 'adventure_included' })).toEqual([
      "The game service can't load this adventure",
      'Ask the server host to update bxvtt.',
    ]);
  });

  it('asks for a name in the words for whoever will read it', () => {
    expect(read('name_required')).toEqual(['Choose your name first', 'Your friends see this name.']);
    expect(read('name_required', { no_referee: undefined, act: 'create_table' })).toEqual([
      'Choose your name first',
      'Your players see this name.',
    ]);
  });
});
