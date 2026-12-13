import { describe, expect, it } from 'vitest';
import { rulebookIntro } from './intro';

const SKELETON = 'Animated bones of the dead.';

describe('rulebookIntro', () => {
  const skeletons = { intro: SKELETON, label: 'skeleton', family_id: 'skeleton', categories: ['undead'] };

  it("shows the rulebook's text for a group that the players see as the rulebook's creature", () => {
    expect(rulebookIntro(skeletons)).toBe(SKELETON);
  });

  it('shows none for an empty intro, a group of people, a recast group, or a kind the catalog lacks', () => {
    expect(rulebookIntro({ ...skeletons, intro: '' })).toBeNull();
    expect(
      rulebookIntro({ ...skeletons, label: 'goblin', family_id: 'goblin', categories: ['person'] }),
    ).toBeNull();
    expect(rulebookIntro({ ...skeletons, label: 'Bone guard' })).toBeNull();
    expect(rulebookIntro({ ...skeletons, family_id: 'no_such_family' })).toBeNull();
    expect(rulebookIntro({ ...skeletons, family_id: null })).toBeNull();
  });
});
