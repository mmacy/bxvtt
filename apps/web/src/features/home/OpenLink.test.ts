import { describe, expect, it } from 'vitest';
import { returnLink } from '@bxvtt/shared/client';
import { RETURN_SECRET_PREFIX } from '@bxvtt/shared/protocol';
import { linkTarget } from './OpenLink';

const CODE = 'ABCDE-FGHJK-MNPQR-STVWX';

describe('linkTarget', () => {
  it('opens an invite link, or its code alone, on the page that joins', () => {
    expect(linkTarget(`https://table.example/join/${CODE}`)).toEqual({ to: `/join/${CODE}` });
    expect(linkTarget(` ${CODE} `)).toEqual({ to: `/join/${CODE}` });
  });

  it("takes a return link's secret out of the address, whatever the address is", () => {
    const secret = `${RETURN_SECRET_PREFIX}${'a'.repeat(43)}`;
    for (const text of [returnLink('https://table.example', secret), `https://old.example/join/${secret}`])
      expect(linkTarget(text)).toEqual({ to: '/return', secret });
  });

  it('says what is wrong with anything else', () => {
    expect(linkTarget('  ')).toEqual({ error: 'Paste an invite link or a return link.' });
    expect(linkTarget('https://example.com/')).toEqual({
      error: "That isn't an invite link or a return link.",
    });
  });
});
