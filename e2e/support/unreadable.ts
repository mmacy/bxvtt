/**
 * A game that the game service can't read. Only an update of the engine leaves one, so this puts a proxy in front of the
 * game service that answers for a chosen session as the service does when its engine can't load it.
 */
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BXAPI_URL } from './env';

export interface SpoilingProxy {
  /** The URL to give a bxvtt server as its `BXAPI_URL`. */
  url: string;
  /** Makes a session unreadable from now on. */
  spoil: (sessionId: string) => void;
  stop: () => Promise<void>;
}

const UNREADABLE = JSON.stringify({
  type: 'about:blank',
  title: 'Internal Server Error',
  status: 500,
  code: 'session_unreadable',
  detail: "The server can't load this session's stored state.",
});

/** Starts the proxy on a port that the system picks. */
export async function startSpoilingProxy(): Promise<SpoilingProxy> {
  const spoiled = new Set<string>();
  const server = createServer((incoming, answer) => {
    const session = /^\/v1\/sessions\/([^/?]+)/.exec(incoming.url ?? '')?.[1];
    if (session !== undefined && spoiled.has(decodeURIComponent(session))) {
      incoming.resume();
      answer.writeHead(500, { 'Content-Type': 'application/problem+json' }).end(UNREADABLE);
      return;
    }
    const forwarded = request(
      new URL(incoming.url ?? '/', BXAPI_URL),
      { method: incoming.method, headers: incoming.headers },
      (response) => {
        answer.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(answer);
      },
    );
    forwarded.on('error', () => answer.destroy());
    incoming.pipe(forwarded);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    spoil: (sessionId) => spoiled.add(sessionId),
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
