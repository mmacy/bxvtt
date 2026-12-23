/**
 * Runs in the bxvtt server's process before the server starts (`node --import`), for a spec about time. It moves the
 * server's clock ahead by the milliseconds in the file that `E2E_CLOCK_FILE` names, so a spec doesn't wait for minutes.
 * The product has no part in it.
 */
import { readFileSync } from 'node:fs';

const file = process.env.E2E_CLOCK_FILE;
if (file !== undefined) {
  const realNow = Date.now;
  let ahead = 0;
  let readAt = -Infinity;
  Date.now = () => {
    const now = realNow();
    if (now - readAt > 10) {
      readAt = now;
      ahead = Number(readFileSync(file, 'utf8')) || ahead;
    }
    return now + ahead;
  };
}
