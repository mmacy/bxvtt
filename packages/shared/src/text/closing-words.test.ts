import { describe, expect, it } from 'vitest';
import { describeEvents, emptyContext, type LooseEvent, type RecordedEvent, type TextContext } from './index';

const WORDS = 'The waters are still.';
const event = (fields: Record<string, unknown>): LooseEvent =>
  ({ code: 'x', visibility: 'player', ...fields }) as unknown as LooseEvent;
const quest = (quest_id: string, name: string, speaker: string | null = null) =>
  event({ event_type: 'quest_completed', quest_id, name, speaker, narrative: WORDS });
const won = event({
  event_type: 'adventure_completed',
  quest_id: 'pim',
  name: "Pim's charge",
  narrative: WORDS,
});
const texts = (events: LooseEvent[], recorded?: Array<RecordedEvent | undefined>, ctx = emptyContext()) =>
  describeEvents(events, ctx, recorded === undefined ? {} : { recorded }).map((line) => line.text);

describe('the closing words beside the end screen', () => {
  it('go from the quest that won and stay, with their speaker, on another quest that has the same words', () => {
    const [arden, pim, end] = texts([
      quest('arden', "Arden's charge", 'Arden'),
      quest('pim', "Pim's charge", 'Pim'),
      won,
    ]);
    expect(arden).toContain(WORDS);
    expect(arden).toContain('Arden');
    expect(pim).toBe("Pim's charge is complete.");
    expect(end).toBe('The party wins the adventure.');
  });

  it('stay in a log where the quest completed in an earlier command', () => {
    const events = [quest('pim', "Pim's charge"), won];
    expect(texts(events, [{ command: 1 }, { command: 2 }])[0]).toContain(WORDS);
    expect(texts(events, [undefined, undefined])[0]).toContain(WORDS);
    expect(texts(events, [{ command: 1 }, { command: 1 }])[0]).not.toContain(WORDS);
  });
});

describe('a log that runs over several commands', () => {
  it('says of each departure what the table recorded with it', () => {
    const ctx: TextContext = emptyContext();
    ctx.members['character-0002'] = { name: 'Pim' };
    const left = event({
      event_type: 'member_removed',
      character_id: 'character-0002',
      name: 'Pim',
      reason: 'retired',
    });
    const lines = texts(
      [left, left, left],
      [{ command: 1, waitsInTown: true }, { command: 2, waitsInTown: false }, undefined],
      ctx,
    );
    expect(lines[0]).toMatch(/^Pim waits in /);
    expect(lines[1]).toBe('Pim leaves the party for good.');
    expect(lines[2]).toBe('Pim leaves the party.');
  });
});
