import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttClient, isProblem } from '@bxvtt/shared/client';
import type { TestServer, TestUser } from './helpers';
import { connect, createTable, createUser, startServer, waitFor } from './helpers';

/** A browser where nobody is signed in. */
const newBrowser = (server: TestServer) => new BxvttClient({ baseUrl: server.url });

/** A browser that has a token. */
const clientWith = (server: TestServer, token: string) => new BxvttClient({ baseUrl: server.url, token });

/** Makes a return link. */
const linkOf = async (user: TestUser) => (await user.client.createReturnLink()).secret;

/** Checks that both visitor routes refuse a secret, and returns the answers without their request IDs. */
async function refusals(server: TestServer, secret: string): Promise<unknown[]> {
  const answers: unknown[] = [];
  for (const route of ['lookup', 'sign-in']) {
    const response = await fetch(`${server.url}/api/return-links/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret }),
    });
    const { request_id: _id, ...problem } = (await response.json()) as Record<string, unknown>;
    expect(problem).toMatchObject({ status: 404, code: 'return_link_invalid' });
    answers.push(problem);
  }
  return answers;
}

describe('several sign-ins and return links', () => {
  let server: TestServer;

  beforeAll(async () => {
    server = await startServer();
  });

  afterAll(async () => {
    await server.close();
  });

  it('signs a person in from a second browser, and both stay signed in', async () => {
    const ana = await createUser(server, 'Ana');
    const secret = await linkOf(ana);
    const second = newBrowser(server);
    expect(await second.lookupReturnLink(secret)).toMatchObject({ id: ana.id, name: 'Ana' });
    expect(second.getToken()).toBeNull();
    const { user, token } = await second.signInWithReturnLink(secret);
    expect(user.id).toBe(ana.id);
    expect(token).not.toBe(ana.token);
    expect((await second.me()).id).toBe(ana.id);
    expect((await ana.client.me()).id).toBe(ana.id);
    // The link works again, for a third browser.
    expect((await newBrowser(server).signInWithReturnLink(secret)).user.id).toBe(ana.id);
  });

  it('works for a person who has no name', async () => {
    const first = newBrowser(server);
    const { user } = await first.createUser();
    const { secret } = await first.createReturnLink();
    expect(await newBrowser(server).lookupReturnLink(secret)).toMatchObject({ id: user.id, name: '' });
    expect((await newBrowser(server).signInWithReturnLink(secret)).user.id).toBe(user.id);
  });

  it('signs out one browser, with its connections alone', async () => {
    const ana = await createUser(server, 'Ana');
    const table = await createTable(ana, [], 'Moor');
    const { token } = await newBrowser(server).signInWithReturnLink(await linkOf(ana));
    const second: TestUser = { ...ana, client: clientWith(server, token), token };
    const first = await connect(server, ana, table.id);
    const other = await connect(server, second, table.id);
    const closed = new Promise<string | undefined>((resolve) => {
      first.connection.onStatus((status, reason) => {
        if (status === 'closed') resolve(reason);
      });
    });
    await ana.client.signOut();
    expect(await closed).toBe('auth_failed');
    await expect(clientWith(server, ana.token).me()).rejects.toSatisfy((error) =>
      isProblem(error, 'unauthorized'),
    );
    expect((await second.client.me()).id).toBe(ana.id);
    // The other browser's connection still gets what happens at the table.
    expect(server.server.ctx.hub.connectionsOf(table.id, ana.id)).toBe(1);
    await second.client.updateMe({ name: 'Anna' });
    await waitFor(() =>
      other.messages.some((message) => message.type === 'table' && message.table.members[0]?.name === 'Anna'),
    );
    other.close();
  });

  it('keeps ten links, and ends the oldest', async () => {
    const ana = await createUser(server, 'Ana');
    const bob = await createUser(server, 'Bob');
    const bobs = await linkOf(bob);
    const secrets: string[] = [];
    for (let i = 0; i < 11; i += 1) secrets.push(await linkOf(ana));
    await refusals(server, secrets[0] ?? '');
    for (const secret of secrets.slice(1))
      expect((await newBrowser(server).lookupReturnLink(secret)).id).toBe(ana.id);
    expect((await newBrowser(server).lookupReturnLink(bobs)).id).toBe(bob.id);
  });

  it('ends every link when the person turns them off, and signs no browser out', async () => {
    const ana = await createUser(server, 'Ana');
    const secrets = [await linkOf(ana), await linkOf(ana)];
    const second = newBrowser(server);
    await second.signInWithReturnLink(secrets[0] ?? '');
    await ana.client.turnOffReturnLinks();
    for (const secret of secrets) await refusals(server, secret);
    expect((await second.me()).id).toBe(ana.id);
    expect((await ana.client.me()).id).toBe(ana.id);
    // A link made afterward works.
    expect((await newBrowser(server).lookupReturnLink(await linkOf(ana))).id).toBe(ana.id);
  });

  it('answers a wrong secret, a link turned off, and a deleted profile alike', async () => {
    const ana = await createUser(server, 'Ana');
    const off = await linkOf(ana);
    await ana.client.turnOffReturnLinks();
    const dan = await createUser(server, 'Dan');
    const deleted = await linkOf(dan);
    const { token } = await newBrowser(server).signInWithReturnLink(deleted);
    await dan.client.deleteMe();
    const wrong = await refusals(server, `bxr_${'a'.repeat(43)}`);
    expect(await refusals(server, 'nonsense')).toEqual(wrong);
    expect(await refusals(server, off)).toEqual(wrong);
    expect(await refusals(server, deleted)).toEqual(wrong);
    // Deleting a profile signs out every browser.
    await expect(clientWith(server, token).me()).rejects.toSatisfy((error) =>
      isProblem(error, 'unauthorized'),
    );
    const { db } = server.server.ctx;
    for (const table of ['user_tokens', 'return_links'])
      expect(db.all(`SELECT * FROM ${table} WHERE user_id = ?`, dan.id)).toEqual([]);
  });

  it("refuses a person's tokens and links while their profile is being deleted, and accepts them if that fails", async () => {
    const ana = await createUser(server, 'Ana');
    const secret = await linkOf(ana);
    const second = newBrowser(server);
    await second.signInWithReturnLink(secret);
    const resume = server.server.ctx.signIns.pause(ana.id);
    await refusals(server, secret);
    await expect(second.me()).rejects.toSatisfy((error) => isProblem(error, 'unauthorized'));
    resume();
    expect((await second.me()).id).toBe(ana.id);
    expect((await ana.client.me()).id).toBe(ana.id);
    expect((await newBrowser(server).lookupReturnLink(secret)).id).toBe(ana.id);
  });

  it("ends every browser's sign-in when a referee approves a rejoin request, and keeps the return links", async () => {
    const rhea = await createUser(server, 'Rhea');
    const ana = await createUser(server, 'Ana');
    const table = await createTable(rhea, [ana], 'Ford');
    const secret = await linkOf(ana);
    const second = newBrowser(server);
    await second.signInWithReturnLink(secret);
    const visitor = newBrowser(server);
    const ticket = await visitor.requestRejoin(table.invite_code, ana.id);
    await rhea.client.approveRejoin(table.id, ticket.request_id);
    expect((await visitor.rejoinStatus(ticket.request_id, ticket.secret)).status).toBe('approved');
    expect((await visitor.me()).id).toBe(ana.id);
    for (const client of [ana.client, second])
      await expect(client.me()).rejects.toSatisfy((error) => isProblem(error, 'token_retired'));
    expect((await newBrowser(server).signInWithReturnLink(secret)).user.id).toBe(ana.id);
  });

  it('needs a token to make links and to turn them off', async () => {
    const visitor = newBrowser(server);
    await expect(visitor.createReturnLink()).rejects.toSatisfy((error) => isProblem(error, 'unauthorized'));
    await expect(visitor.turnOffReturnLinks()).rejects.toSatisfy((error) => isProblem(error, 'unauthorized'));
  });
});

describe('the limit on return link attempts', () => {
  it('counts each attempt by address, and refuses a good link past the limit', async () => {
    const server = await startServer({ rateLimits: { returnLinks: { capacity: 3, windowMs: 600_000 } } });
    try {
      const ana = await createUser(server, 'Ana');
      const secret = await linkOf(ana);
      const attempt = (body: string, address: string, route = 'sign-in') =>
        fetch(`${server.url}/api/return-links/${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address },
          body: JSON.stringify({ secret: body }),
        });
      expect((await attempt('wrong', '203.0.113.1')).status).toBe(404);
      expect((await attempt('wrong', '203.0.113.1', 'lookup')).status).toBe(404);
      expect((await attempt('wrong', '203.0.113.1')).status).toBe(404);
      const limited = await attempt(secret, '203.0.113.1');
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
      expect((await attempt(secret, '203.0.113.1', 'lookup')).status).toBe(429);
      expect((await attempt(secret, '203.0.113.2')).status).toBe(201);
      // The person who is signed in isn't slowed down.
      expect((await ana.client.me()).id).toBe(ana.id);
    } finally {
      await server.close();
    }
  });
});

describe('the server log', () => {
  it('has no token and no return link secret, at the most detailed level', async () => {
    const server = await startServer({ logLevel: 'trace' });
    const lines: string[] = [];
    // Every logger of a request takes its stream from the server's logger.
    const { log } = server.server.app;
    const stream = Object.getOwnPropertySymbols(log).find((key) => key.description === 'pino.stream');
    if (stream === undefined) throw new Error('The logger has no stream to replace.');
    Object.assign(log, { [stream]: { write: (line: string) => lines.push(line) } });
    try {
      const ana = await createUser(server, 'Ana');
      const table = await createTable(ana, [], 'Moor');
      const secret = await linkOf(ana);
      const second = newBrowser(server);
      await second.lookupReturnLink(secret);
      const { token } = await second.signInWithReturnLink(secret);
      const ws = await connect(server, { ...ana, client: second, token }, table.id);
      ws.close();
      // A secret in the wrong place: a query, a body that isn't JSON, and a field that doesn't exist.
      const post = (path: string, body: string) =>
        fetch(`${server.url}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
      await post(`/api/return-links/sign-in?secret=${secret}`, `{"secret":"${secret}`);
      await post('/api/return-links/sign-in', JSON.stringify({ [secret]: secret }));
      await ana.client.turnOffReturnLinks();
      await refusals(server, secret);
      await second.signOut();
      const all = lines.join('');
      expect(all).toContain('signed in with a return link');
      expect(all).toContain('/api/return-links/sign-in');
      for (const hidden of [secret, token, ana.token]) expect(all).not.toContain(hidden);
      expect(all).not.toMatch(/bx[rt]_/);
    } finally {
      await server.close();
    }
  });
});
