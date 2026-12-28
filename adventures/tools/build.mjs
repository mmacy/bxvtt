// Write each adventure in adventures/src to the path in its `file`, from adventures/.
// Usage: node adventures/tools/build.mjs [--maps] [--url http://127.0.0.1:8651] [--engine-version 2.36.0]
//   --maps            also prints each level as text.
//   --url             the bxapi to read the osrlib version from (default: BXAPI_URL, then http://127.0.0.1:8651).
//   --engine-version  stamp this version and don't ask bxapi, for a build with no server.
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchEngineVersion, renderLevel, setEngineVersion } from './lib.mjs';

const root = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2);
const showMaps = args.includes('--maps');
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const baseUrl = option('--url') ?? process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';

const version = option('--engine-version') ?? (await fetchEngineVersion(baseUrl));
setEngineVersion(version);
console.log(`stamping osrlib ${version}`);

for (const name of readdirSync(join(root, 'src'))
  .filter((entry) => entry.endsWith('.mjs'))
  .sort()) {
  const { file, document } = await import(join(root, 'src', name));
  // A module without a document holds shared content, like named-monsters.mjs.
  if (!document) continue;
  writeFileSync(join(root, file), JSON.stringify(document, null, 2) + '\n');
  console.log(`wrote ${join('adventures', file)}`);
  if (showMaps) {
    for (const dungeon of document.payload.dungeons) {
      for (const level of dungeon.levels) {
        console.log(
          '\n' +
            renderLevel(level, { title: `${document.payload.name}: ${dungeon.id} level ${level.number}` }),
        );
      }
    }
  }
}
