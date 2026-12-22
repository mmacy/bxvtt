import { BxvttProblemError } from '@bxvtt/shared/client';
import { PROBLEM_CODES } from '@bxvtt/shared/protocol';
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
      if (message.title === "That didn't work") generic.push(code);
    }
    // A code without its own text here falls through to "That didn't work". Add a line to FIXED in api.ts.
    expect(generic).toEqual([]);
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
      detail: 'You can erase only your own map marks. A referee can erase any mark.',
    });
    toast.clear();
    reportError(forbidden, { title: "Couldn't erase the mark" });
    const [shown] = toastStore.getSnapshot();
    expect(shown?.title).toBe("Couldn't erase the mark");
    expect(shown?.description).toBe('You can erase only your own map marks. A referee can erase any mark.');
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

  it('tells the player the server may be restarting when a proxy answers for it', () => {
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
    expect(message.detail).toMatch(/starting or restarting/);
  });

  it.each([
    ['game_active', 409, 'Wren is in the party. Retire Wren first.'],
    ['party_invalid', 422, "The party is full, so Wren can't join. A member who died stays in the party."],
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
    expect(message.detail).toBe(
      "Games can't run until it's updated. Ask the server host to update the game service.",
    );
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
