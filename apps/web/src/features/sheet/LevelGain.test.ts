import { describe, expect, it } from 'vitest';
import { levelGainDetail, type LevelGain } from './LevelGain';

const gain: LevelGain = {
  key: '1-0',
  memberId: 'character-0005',
  name: 'Hild',
  levelAfter: 1,
  becomes: 'a magic-user',
  hpGained: 2,
  title: 'Medium',
  sentence: '',
};

describe('levelGainDetail', () => {
  it('leaves out what a class did not bring', () => {
    expect(levelGainDetail(gain)).toBe('Gains 2 hit points and the title Medium.');
    expect(levelGainDetail({ ...gain, hpGained: 0 })).toBe('Gains the title Medium.');
    expect(levelGainDetail({ ...gain, hpGained: 0, title: null })).toBeNull();
  });
});
