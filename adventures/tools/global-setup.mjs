// Checks that bxapi answers before any adventure tool test runs, so a missing bxapi fails with one clear message.
const BXAPI_URL = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';

export default async function setup() {
  if (BXAPI_URL.includes(':8640')) {
    throw new Error(
      'The adventure tool tests never use the bxapi on port 8640. Set BXAPI_URL to a development bxapi.',
    );
  }
  try {
    const response = await fetch(`${BXAPI_URL}/health`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`status ${response.status}`);
  } catch (error) {
    throw new Error(
      `bxapi isn't reachable at ${BXAPI_URL} (${error.message}). Start it with scripts/dev-bxapi.sh ` +
        '(npm run dev:bxapi), or set BXAPI_URL to a running development bxapi.',
      { cause: error },
    );
  }
}
