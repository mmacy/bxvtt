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

  it("keeps a return link's secret after the #, out of the path", () => {
    const secret = `${RETURN_SECRET_PREFIX}${'a'.repeat(43)}`;
    expect(linkTarget(returnLink('https://table.example', secret))).toEqual({
      to: { pathname: '/return', hash: `#${secret}` },
    });
  });

  it('says what is wrong with anything else', () => {
    expect(linkTarget('  ')).toEqual({ error: 'Paste an invite link or a return link.' });
    expect(linkTarget('https://example.com/')).toEqual({
      error: "That isn't an invite link or a return link.",
    });
  });
});
