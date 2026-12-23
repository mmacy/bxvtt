import { describe, expect, it } from 'vitest';
import { contextFromPlayerView, emptyContext } from './context';
import {
  describeRecordedRejections,
  describeRejectionsText,
  recordRejections,
  REJECTION_TEMPLATES,
  storyTemplate,
} from './rejections';
import { templateVariants } from './template';

const member = { id: 'character-0001', name: 'Brenna', movement_rate_feet: 0, conditions: [] };

describe('rejections in a feed entry', () => {
  it('read the same after the game moves on', () => {
    const then = contextFromPlayerView({ party: [member] });
    const now = contextFromPlayerView({ party: [{ ...member, movement_rate_feet: 60 }] });
    const refused = [{ code: 'exploration.move.cannot_move', params: { reason: 'overloaded' } }];
    const text = 'Brenna is carrying too much to move.';
    expect(describeRejectionsText(refused, then)).toBe(text);
    expect(describeRecordedRejections(recordRejections(refused, then), now)).toBe(text);
  });

  it('keep the command only when the wording depends on it', () => {
    const cost = [{ code: 'items.purchase.insufficient_funds', params: { cost_gp: 10 } }];
    const recorded = recordRejections(cost, emptyContext(), { command: 'seek_retainers' });
    expect(describeRecordedRejections(recorded, emptyContext())).toBe(
      "Looking for retainers costs 10 gp, and the party doesn't have enough.",
    );
    const stuck = [{ code: 'exploration.door.stuck', params: {} }];
    expect(recordRejections(stuck, emptyContext(), { command: 'open_door' })).toEqual(stuck);
  });

  it('leave out every param that no wording uses', () => {
    const refused = [{ code: 'exploration.feature.guarded', params: { feature: 'feature:aa' } }];
    expect(recordRejections(refused, emptyContext())).toEqual([
      { code: 'exploration.feature.guarded', params: {} },
    ]);
  });

  it('keep the reasons that the story has a sentence for, and drop the rest', () => {
    const refused = [
      { code: 'session.command.wrong_mode', params: { command: 'rest', mode: 'town' } },
      { code: 'exploration.move.blocked', params: { direction: 'north' } },
      { code: 'some.new.code', params: { detail: 'Hello there' } },
      { code: 'exploration.party.bad_columns', params: { columns: 9, max_columns: 2 } },
    ];
    const recorded = recordRejections(refused, emptyContext());
    expect(recorded).toEqual([{ code: 'exploration.party.bad_columns', params: { max_columns: 2 } }]);
    expect(describeRecordedRejections(recorded, emptyContext())).toBe(
      'The party can march at most 2 abreast.',
    );
    expect(recordRejections(refused.slice(0, 3), emptyContext())).toEqual([]);
  });

  it('say what the person at the control reads in the third person, with no next step', () => {
    const ctx = contextFromPlayerView({ party: [member] });
    const said = (code: string, params: Record<string, string | number | string[]>) => [
      describeRejectionsText([{ code, params }], ctx),
      describeRecordedRejections(recordRejections([{ code, params }], ctx), ctx),
    ];
    expect(said('exploration.action.requires_light', { character: member.id })).toEqual([
      "It's too dark for Brenna to do that. Light a torch or lantern first.",
      "It's too dark for Brenna to do that.",
    ]);
    expect(said('town.retainers.unsettled', { retainers: [member.id] })).toEqual([
      'Settle up with Brenna before the party leaves town.',
      "The party hasn't settled up with Brenna.",
    ]);
  });

  it("keep an author's refusal as the author wrote it", () => {
    const refusal = 'the winch groans — you hear water below';
    for (const code of ['exploration.door.gate_refused', 'exploration.feature.gate_refused']) {
      const recorded = recordRejections([{ code, params: { refusal } }], emptyContext());
      expect(describeRecordedRejections(recorded, emptyContext())).toBe(refusal);
    }
  });

  it('give a code with no sentence no entry, and only a table with a referee its words', () => {
    const refused = [{ code: 'some.new.code', params: {} }];
    expect(recordRejections(refused, emptyContext())).toEqual([]);
    expect(describeRejectionsText(refused, emptyContext())).toBe("You can't do that: new code.");
    expect(describeRejectionsText(refused, { ...emptyContext(), noReferee: true })).toBe("That didn't work.");
  });

  it('never say you, and never tell the reader what to do', () => {
    const texts = Object.keys(REJECTION_TEMPLATES).flatMap((key) => {
      const template = storyTemplate(key);
      return template === null ? [] : templateVariants(template).map(({ text }) => `${key}: ${text}`);
    });
    expect(texts.length).toBeGreaterThan(100);
    expect(texts.filter((text) => /: .*\b(you|your|yours|yourself)\b/i.test(text))).toEqual([]);
    // A sentence that starts with a verb is an instruction, such as "Light a torch or lantern first."
    const verbs =
      /[:.!?] (Add|Choose|Clear|Go|Have|Include|Light|Lower|Pick|Remove|Rest|Set|Settle|Take|Try|Wait)\b/;
    expect(texts.filter((text) => verbs.test(text))).toEqual([]);
  });
});
