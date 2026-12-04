import { describe, expect, it } from 'vitest';
import { describeEvent, emptyContext, type LooseEvent, type TextContext } from './index';

/** Brenna, and a group the context last saw as three goblins. */
function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Brenna' };
  ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 3, size: 3 };
  return ctx;
}

const line = (fields: Record<string, unknown>) =>
  describeEvent({ visibility: 'player', ...fields } as unknown as LooseEvent, context()).text;

describe('osrlib 2.19.0 to 2.21.0 feed lines', () => {
  it('names a group by the label and count its event states, not by the context (#135)', () => {
    const moved = {
      event_type: 'group_moved',
      code: 'battle.group.moved',
      group_id: 'group-0001',
      distance_feet: 30,
    };
    expect(line(moved)).toBe('The goblins are now 30 feet away.');
    expect(line({ ...moved, label: 'hobgoblin', label_plural: 'hobgoblins', count: 1 })).toBe(
      'The hobgoblin is now 30 feet away.',
    );
    expect(
      line({
        event_type: 'member_moved',
        code: 'battle.member.moved',
        character_id: 'character-0001',
        move: 'advance',
        advance_feet: 10,
        group_id: 'group-0001',
        distance_feet: 20,
        group_label: 'hobgoblin',
        group_label_plural: 'hobgoblins',
        group_count: 2,
      }),
    ).toContain('from the hobgoblins');
  });

  it("words a condition that ends on a dead or petrified creature as the body's (#107)", () => {
    const removed = {
      event_type: 'condition_removed',
      code: 'effects.condition.removed',
      target_id: 'character-0001',
      condition: 'paralysed',
    };
    expect(line({ ...removed, target_dead: true })).toBe("Brenna's body is no longer paralysed.");
    expect(line({ ...removed, target_petrified: true })).toBe(
      'Brenna, turned to stone, is no longer paralysed.',
    );
    expect(line({ ...removed, target_dead: false })).not.toContain('body');
  });
});
