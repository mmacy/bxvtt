import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadDungeonList, resetDungeonCache } from './dungeonList';

const listAdventures = vi.hoisted(() => vi.fn());
vi.mock('@/app', () => ({ getApi: () => ({ listAdventures }) }));

const TITLE = 'Across the Marsh';
const item = (id: string, ...names: string[]) => ({
  id,
  info: { name: TITLE, dungeons: names.map((name) => ({ id: name.toLowerCase(), name })) },
});
const names = async (...args: Parameters<typeof loadDungeonList>) =>
  (await loadDungeonList(...args)).map(({ name }) => name);

beforeEach(() => {
  resetDungeonCache();
  listAdventures.mockReset();
});

describe('the dungeons of the adventure being played', () => {
  it('are those of the adventure with its ID, and never of one that shares its title', async () => {
    listAdventures.mockResolvedValue({ items: [item('adv_2', 'Vault'), item('adv_1', 'Hall')] });
    expect(await names('tbl', 'ses_1', 'adv_1')).toEqual(['Hall']);
    expect(await names('tbl', 'ses_2', 'adv_3')).toEqual([]);
  });

  it('are found for a restored game that has no adventure ID', async () => {
    listAdventures.mockResolvedValue({ items: [item('adv_2', 'Vault'), item('', 'Hall')] });
    expect(await names('tbl', 'ses_1', null)).toEqual(['Hall']);
  });

  it('are read once for a session, and again for the session of a restored save', async () => {
    listAdventures.mockResolvedValueOnce({ items: [item('', 'Tower')] });
    listAdventures.mockResolvedValueOnce({ items: [item('', 'Hall')] });
    expect(await names('tbl', 'ses_1', null)).toEqual(['Tower']);
    expect(await names('tbl', 'ses_1', null)).toEqual(['Tower']);
    expect(await names('tbl', 'ses_2', null)).toEqual(['Hall']);
    expect(listAdventures).toHaveBeenCalledTimes(2);
  });

  it('are read again after a failure', async () => {
    listAdventures.mockRejectedValueOnce(new Error('No answer.'));
    listAdventures.mockResolvedValueOnce({ items: [item('adv_1', 'Hall')] });
    await expect(loadDungeonList('tbl', 'ses_1', 'adv_1')).rejects.toThrow('No answer.');
    expect(await names('tbl', 'ses_1', 'adv_1')).toEqual(['Hall']);
  });
});
