import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import rules from './fixtures/rules.json';

const FIRST_LINE = 'DESIGNATION OF PRODUCT IDENTITY';
const LAST_LINE = 'END OF LICENSE';

/** The license from its designation of product identity to its last line, as osrlib publishes it. */
function licenseBody(text: string): string {
  const start = text.indexOf(`\n${FIRST_LINE}\n`);
  const end = text.lastIndexOf(`\n${LAST_LINE}`);
  expect(start, `"${FIRST_LINE}" is missing`).toBeGreaterThanOrEqual(0);
  expect(end, `"${LAST_LINE}" is missing`).toBeGreaterThan(start);
  return text.slice(start + 1, end + 1 + LAST_LINE.length);
}

describe('LICENSE-OGL.md', () => {
  const file = readFileSync(
    join(import.meta.dirname, '..', '..', '..', '..', '..', 'LICENSE-OGL.md'),
    'utf8',
  );

  it('reproduces the license that bxapi serves, unchanged', () => {
    expect(licenseBody(file)).toBe(licenseBody(rules.license.text));
  });

  it('ends with the Section 15 notice and the end of the license', () => {
    const body = licenseBody(file);
    expect(body).toContain('\n15 COPYRIGHT NOTICE\n');
    expect(body).toContain('Old-School Essentials System Reference Document © 2019 Gavin Norman.');
    expect(file.trimEnd().endsWith(LAST_LINE)).toBe(true);
  });
});
