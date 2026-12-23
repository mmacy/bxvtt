import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient, isProblem } from '@bxvtt/shared/client';
import type { Problem } from '@bxvtt/shared/protocol';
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

  it('signs a person out of every other browser, with those connections, and nobody else', async () => {
    const ana = await createUser(server, 'Ana');
    const bob = await createUser(server, 'Bob');
    const table = await createTable(ana, [bob], 'Moor');
    const secret = await linkOf(ana);
    const others: TestUser[] = [];
    for (let i = 0; i < 2; i += 1) {
      const { token } = await newBrowser(server).signInWithReturnLink(secret);
      others.push({ ...ana, client: clientWith(server, token), token });
    }
    const mine = await connect(server, ana, table.id);
    const bobs = await connect(server, bob, table.id);
    const closed = others.map(async (other) => {
      const { connection } = await connect(server, other, table.id);
      return new Promise<string | undefined>((resolve) => {
        connection.onStatus((status, reason) => {
          if (status === 'closed') resolve(reason);
        });
      });
    });
    await waitFor(() => server.server.ctx.hub.connectionsOf(table.id, ana.id) === 3);
    await ana.client.signOutOthers();
    expect(await Promise.all(closed)).toEqual(['auth_failed', 'auth_failed']);
    for (const other of others)
      await expect(other.client.me()).rejects.toSatisfy((error) => isProblem(error, 'signed_out_elsewhere'));
    expect(server.server.ctx.hub.connectionsOf(table.id, ana.id)).toBe(1);
    expect(server.server.ctx.hub.connectionsOf(table.id, bob.id)).toBe(1);
    expect((await ana.client.me()).id).toBe(ana.id);
    expect((await bob.client.me()).id).toBe(bob.id);
    // The link still works until the person turns it off.
    expect((await newBrowser(server).lookupReturnLink(secret)).id).toBe(ana.id);
    mine.close();
    bobs.close();
  });

  it('refuses a request whose sign-in ended before its body arrived', async () => {
    const ana = await createUser(server, 'Ana');
    const { token } = await newBrowser(server).signInWithReturnLink(await linkOf(ana));
    const arrived = vi.spyOn(server.server.ctx.signIns, 'find');
    const status = new Promise<number | undefined>((resolve, reject) => {
      const slow = httpRequest(
        `${server.url}/api/users/me/return-links`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Content-Length': 2,
          },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );
      slow.on('error', reject);
      slow.write('{');
      void (async () => {
        await waitFor(() => arrived.mock.calls.some(([used]) => used === token));
        await ana.client.turnOffReturnLinks();
        await ana.client.signOutOthers();
        slow.end('}');
      })().catch(reject);
    });
    expect(await status).toBe(401);
    arrived.mockRestore();
    expect(server.server.ctx.db.all('SELECT id FROM return_links WHERE user_id = ?', ana.id)).toEqual([]);
  });

  it('ignores what a signed-out browser still sends on a connection that is closing', async () => {
    const ana = await createUser(server, 'Ana');
    const table = await createTable(ana, [], 'Moor');
    const { hub, away } = server.server.ctx;
    const added = vi.spyOn(hub, 'add');
    const reported = vi.spyOn(away, 'reported');
    await connect(server, ana, table.id);
    const socket = added.mock.calls[0]?.[0];
    const heartbeat = Buffer.from(JSON.stringify({ type: 'heartbeat', idle_ms: 0 }));
    socket?.emit('message', heartbeat, false);
    expect(reported).toHaveBeenCalledTimes(1);
    server.server.ctx.signIns.endOthers(ana.id, 'none');
    socket?.emit('message', heartbeat, false);
    expect(reported).toHaveBeenCalledTimes(1);
    added.mockRestore();
    reported.mockRestore();
  });

  it('keeps twenty browsers signed in, and signs out the one unused longest', async () => {
    const ana = await createUser(server, 'Ana');
    const bob = await createUser(server, 'Bob');
    const table = await createTable(ana, [], 'Moor');
    const { connection } = await connect(server, ana, table.id);
    const secret = await linkOf(ana);
    const others: BxvttClient[] = [];
    const signIn = async () => {
      const browser = newBrowser(server);
      await browser.signInWithReturnLink(secret);
      others.push(browser);
    };
    for (let i = 0; i < 19; i += 1) await signIn();
    expect((await ana.client.me()).id).toBe(ana.id);
    // Two browsers open the link at the same moment, which makes 22.
    await Promise.all([signIn(), signIn()]);
    // Ana's first browser has a connection open, so it's in use, and the two after it go.
    for (const browser of others.slice(0, 2))
      await expect(browser.me()).rejects.toSatisfy((error) => isProblem(error, 'signed_out_elsewhere'));
    for (const browser of [ana.client, ...others.slice(2)]) expect((await browser.me()).id).toBe(ana.id);
    expect(server.server.ctx.hub.connectionsOf(table.id, ana.id)).toBe(1);
    connection.close();
    await waitFor(() => server.server.ctx.hub.connectionsOf(table.id, ana.id) === 0);
    // Without the connection, the browser that signed in first and did nothing since is the next to go.
    await signIn();
    // The problem says that the limit did it.
    await expect(ana.client.me()).rejects.toMatchObject({
      problem: { code: 'signed_out_elsewhere', limit: 20 },
    });
    expect((await bob.client.me()).id).toBe(bob.id);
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

  it('turns the links off and signs the other browsers out with one request, and says so to an open one', async () => {
    const ana = await createUser(server, 'Ana');
    const table = await createTable(ana, [], 'Moor');
    const secret = await linkOf(ana);
    const { token } = await newBrowser(server).signInWithReturnLink(secret);
    const other = { ...ana, client: clientWith(server, token), token };
    const { connection, messages } = await connect(server, other, table.id);
    const closed = new Promise((resolve) =>
      connection.onStatus((status) => status === 'closed' && resolve(0)),
    );
    expect(await ana.client.revokeReturnLinks()).toEqual({ signed_out: 1 });
    await closed;
    expect(messages.at(-1)).toMatchObject({ type: 'error', code: 'signed_out_elsewhere' });
    await refusals(server, secret);
    await expect(other.client.createReturnLink()).rejects.toSatisfy((error) =>
      isProblem(error, 'signed_out_elsewhere'),
    );
    // A connection that the browser tries to open again learns the same.
    const socket = new WebSocket(server.wsUrl);
    const said = new Promise<string>((resolve) =>
      socket.addEventListener('message', (event) => resolve(String(event.data))),
    );
    socket.addEventListener('open', () =>
      socket.send(JSON.stringify({ type: 'auth', token, table_id: table.id })),
    );
    expect(JSON.parse(await said)).toMatchObject({ type: 'error', code: 'signed_out_elsewhere' });
    expect((await ana.client.me()).id).toBe(ana.id);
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
    // Not `unauthorized`, which makes a browser forget a sign-in that works again if the deletion fails.
    await expect(second.me()).rejects.toSatisfy((error) => isProblem(error, 'session_busy'));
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
  it('counts links that fail by address, and opens a good link from an address past the limit', async () => {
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
      const limited = await attempt('wrong', '203.0.113.1');
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
      // The wait doesn't make the link work, so the sentence is the one for a link that doesn't.
      expect(await limited.json()).toMatchObject({
        code: 'rate_limited',
        reason: 'return_link_invalid',
        detail: "That return link doesn't work. Copy a new one in a browser where you still play.",
      });
      expect((await attempt('wrong', '203.0.113.1', 'lookup')).status).toBe(429);
      expect((await attempt('wrong', '203.0.113.2')).status).toBe(404);
      // Behind some tunnels everyone has one address, so a stranger's failures must not keep Ana out.
      for (let i = 0; i < 4; i += 1)
        expect((await attempt(secret, '203.0.113.1', 'lookup')).status).toBe(200);
      for (const address of ['203.0.113.1', '203.0.113.2', '203.0.113.3'])
        expect((await attempt(secret, address)).status).toBe(201);
      // One person's sign-ins have a limit too, from every address together.
      const often = await attempt(secret, '203.0.113.4');
      expect(often.status).toBe(429);
      const { detail, reason, retry_after } = (await often.json()) as Problem;
      const minutes = Math.ceil((retry_after ?? 0) / 60);
      expect(reason).toBe('return_link_fast');
      expect(minutes).toBeGreaterThan(1);
      expect(detail).toBe(
        `Too many sign-ins in a short while. Wait ${minutes} minutes, then open your return link again.`,
      );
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
      // A secret where a path goes, as when a person pastes a link into the address or the invite field.
      await fetch(`${server.url}/join/${encodeURIComponent(`https://table.example/return#${secret}`)}`);
      await fetch(`${server.url}/api/return/${secret}`);
      await ana.client.turnOffReturnLinks();
      await refusals(server, secret);
      await second.signOut();
      await ana.client.signOutOthers();
      const all = lines.join('');
      expect(all).toContain('signed in with a return link');
      expect(all).toContain('/api/return-links/sign-in');
      for (const hidden of [secret, token, ana.token]) expect(all).not.toContain(hidden);
      expect(all).not.toMatch(/bx[rt]_\w/);
    } finally {
      await server.close();
    }
  });
});
