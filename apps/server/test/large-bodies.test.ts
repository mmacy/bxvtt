import { afterEach, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import { BxapiClient } from '../src/bxapi';

afterEach(() => vi.unstubAllGlobals());

it('sends large bodies to bxapi one at a time, and never holds a small one back', async () => {
  const answers: (() => void)[] = [];
  const fetched = vi.fn(
    () => new Promise<Response>((resolve) => answers.push(() => resolve(new Response('{}')))),
  );
  vi.stubGlobal('fetch', fetched);
  const log = { debug: () => undefined } as unknown as FastifyBaseLogger;
  const client = new BxapiClient('http://bxapi.invalid', null, 1000, log);
  const large = { text: 'x'.repeat(5000) };

  const first = client.post('/v1/generate/character', large);
  const second = client.post('/v1/generate/character', large);
  const small = client.post('/v1/dice/roll', { expression: '1d6' });
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
  // The first large body and the small one are on their way.
  answers[1]?.();
  answers[0]?.();
  await Promise.all([first, small]);
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(3));
  answers[2]?.();
  await second;
});
