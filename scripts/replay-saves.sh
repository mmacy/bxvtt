#!/usr/bin/env bash
# Run with the server's BXAPI_URL, BXAPI_KEY (if set) and BXVTT_DATA_DIR (default .data).
# Each mismatch prints the table name, save ID and outcome, separated by tabs.
set -euo pipefail
: "${BXAPI_URL:?Set BXAPI_URL to the address of the game service.}"

exec node --disable-warning=ExperimentalWarning --input-type=module <<'JS'
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';

const base = process.env.BXAPI_URL.replace(/\/$/, '');
const key = process.env.BXAPI_KEY;
const headers = key ? { Authorization: `Bearer ${key}` } : {};

class BxapiError extends Error {}
function reason(error) {
  return error instanceof BxapiError ? error.message : 'Request failed';
}

async function request(method, path) {
  for (;;) {
    const response = await fetch(base + path, { method, headers, redirect: 'error' });
    const body = await response.json();
    if (response.ok) return body;
    if (response.status !== 429 && body.code !== 'replay_busy') {
      throw new BxapiError(body.code ?? `HTTP ${response.status}`);
    }
    await wait(1000 * (Number(response.headers.get('Retry-After')) || 1));
  }
}

const db = new DatabaseSync(join(process.env.BXVTT_DATA_DIR ?? '.data', 'bxvtt.db'), { readOnly: true });
try {
  const lookup = db.prepare('SELECT t.name FROM saves s JOIN tables t ON t.id=s.table_id WHERE s.id=?');
  for (let offset = 0; ; ) {
    const page = await request('GET', `/v1/saves?limit=200&offset=${offset}`);
    for (const { id } of page.items) {
      const name = lookup.get(id)?.name ?? 'Unknown table';
      const save = `${name.replace(/\s+/g, ' ')}\t${id}`;
      try {
        const { outcome } = await request('POST', `/v1/saves/${encodeURIComponent(id)}/replay`);
        if (outcome !== 'matches') console.log(`${save}\t${outcome}`);
      } catch (error) {
        console.error(`${save}\t${reason(error)}`);
        process.exitCode = 1;
      }
    }
    offset += page.items.length;
    if (!page.items.length || offset >= page.total) break;
  }
} catch (error) {
  console.error(`Could not list saves. ${reason(error)}`);
  process.exitCode = 1;
} finally {
  db.close();
}
JS
