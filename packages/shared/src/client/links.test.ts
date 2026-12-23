import { describe, expect, it } from 'vitest';
import { readPastedLink, returnLink } from './links';

const secret = `bxr_${'aB3-_'.repeat(8)}xyz`;
const code = '7K2QX-M9D4R-00000-ZZZZZ';

describe('readPastedLink', () => {
  it('reads the secret of a return link, whatever its address is', () => {
    for (const text of [
      returnLink('https://old-address.trycloudflare.com', secret),
      `  ${returnLink('http://127.0.0.1:8660', secret)}\n`,
      `My link: ${returnLink('https://table.example', secret)}, keep it`,
      secret,
    ])
      expect(readPastedLink(text)).toEqual({ kind: 'return', secret });
  });

  it('reads the code of an invite link, or a code alone', () => {
    expect(readPastedLink(`https://table.example/join/${code}?x=1`)).toEqual({ kind: 'invite', code });
    expect(readPastedLink(` ${code} `)).toEqual({ kind: 'invite', code });
    const typed = code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o');
    expect(readPastedLink(typed)).toEqual({ kind: 'invite', code: typed });
  });

  it('knows nothing else as a link', () => {
    expect(readPastedLink('   ')).toEqual({ kind: 'empty' });
    for (const text of [
      'https://table.example/',
      'Ana',
      secret.slice(0, -1),
      `${secret}x`,
      `https://table.example/return#${secret.slice(0, 20)}`,
    ])
      expect(readPastedLink(text), text).toEqual({ kind: 'unknown' });
  });
});
