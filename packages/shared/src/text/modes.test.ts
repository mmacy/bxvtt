import { describe, expect, it } from 'vitest';
import {
  commandModesSentence,
  sessionModeNow,
  sessionModeWhen,
  SESSION_MODE_ORDER,
  SESSION_MODE_VALUES,
} from './index';

describe('commandModesSentence', () => {
  it('says when a command works', () => {
    expect(commandModesSentence('search', ['exploring'])).toBe('You can search only while exploring.');
    expect(commandModesSentence('end_encounter', ['encounter'])).toBe(
      'You can end the encounter only during an encounter.',
    );
  });

  it('lists several modes in the order a game passes through them', () => {
    // bxapi sorts allowed_modes alphabetically.
    expect(commandModesSentence('rest', ['exploring', 'town'])).toBe(
      'You can rest the party only in town or while exploring.',
    );
    expect(commandModesSentence('wait', ['battle', 'encounter', 'exploring'])).toBe(
      'You can wait only while exploring, during an encounter, or during a battle.',
    );
  });

  it('handles a command that no mode allows, and a command or mode it has no text for', () => {
    expect(commandModesSentence('search', [])).toBe("You can't search at any point in the game.");
    expect(commandModesSentence('polish_boots', ['siege'])).toBe('You can polish boots only in siege mode.');
  });

  it('has phrases for every session mode', () => {
    expect([...SESSION_MODE_ORDER].sort()).toEqual([...SESSION_MODE_VALUES].sort());
    for (const mode of SESSION_MODE_VALUES) {
      expect(sessionModeWhen(mode)).not.toMatch(/mode$/);
      expect(sessionModeNow(mode)).toMatch(/^(is|has) /);
    }
  });
});
