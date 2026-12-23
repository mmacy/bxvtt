/**
 * Splits the Playwright spec files between CI's shards by how long each file takes, because Playwright's own `--shard`
 * splits them by the number of tests.
 *
 *     node e2e/shards.mjs 2/5                                      # prints the spec files of shard 2 of 5
 *     gh run view <run ID> --log | node e2e/shards.mjs --measure   # writes a CI run's times to shard-seconds.json
 *
 * Every spec file is in exactly one shard, whether or not `shard-seconds.json` has a time for it. An old time only makes
 * the shards less even.
 */
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const timesFile = `${here}/shard-seconds.json`;
/** Stops the shared server, so the last shard runs it alone after its other files, with one worker instead of two. */
const RESTART = 'restart.spec.ts';

const [argument = ''] = process.argv.slice(2);
if (argument === '--measure') measure(readFileSync(0, 'utf8'));
else printShard(argument);

/** Prints the files of one shard, such as `2/5`: the longest file first, each to the shard with the least to do. */
function printShard(shard) {
  const [index, total] = shard.split('/').map(Number);
  if (!(index >= 1 && index <= total)) throw new Error('Name a shard, such as 2/5.');
  const seconds = JSON.parse(readFileSync(timesFile, 'utf8'));
  const known = Object.values(seconds).sort((a, b) => a - b);
  const typical = known[Math.floor(known.length / 2)] ?? 1;
  const shards = Array.from({ length: total }, () => ({ load: 0, files: [] }));
  shards[total - 1].load = 2 * (seconds[RESTART] ?? typical);
  const files = globSync('**/*.spec.ts', { cwd: here })
    .filter((file) => basename(file) !== RESTART)
    .map((file) => ({ file, load: seconds[file] ?? typical }))
    .sort((a, b) => b.load - a.load || a.file.localeCompare(b.file));
  for (const { file, load } of files) {
    const least = shards.reduce((a, b) => (b.load < a.load ? b : a));
    least.load += load;
    least.files.push(file);
  }
  for (const file of shards[index - 1].files) console.log(`e2e/${file}`);
}

/** Adds up each file's test times from the lines of Playwright's list reporter in a CI log. */
function measure(log) {
  const units = { ms: 0.001, s: 1, m: 60 };
  const seconds = {};
  for (const [, file, time, unit] of log.matchAll(/ e2e\/(\S+\.spec\.ts):\d+:\d+ › .* \(([\d.]+)(ms|s|m)\)/g))
    seconds[file] = (seconds[file] ?? 0) + Number(time) * units[unit];
  if (Object.keys(seconds).length === 0) throw new Error('The log has no Playwright test times.');
  const sorted = Object.entries(seconds).sort(([a], [b]) => a.localeCompare(b));
  const rounded = sorted.map(([file, total]) => [file, Math.ceil(total)]);
  writeFileSync(timesFile, `${JSON.stringify(Object.fromEntries(rounded), null, 2)}\n`);
}
