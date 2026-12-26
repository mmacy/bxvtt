import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTacticalUi, useTacticalUi } from './state';

const { announce, announceResult, announceTurn } = useTacticalUi.getState();
const heard = () => useTacticalUi.getState().announcement?.text;

describe("announcing a confused member's turn", () => {
  let now = 0;
  beforeEach(() => {
    resetTacticalUi();
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => vi.restoreAllMocks());

  it('joins what follows in the same moment, so nothing replaces the turn before it is read', () => {
    announceTurn('Wren acts in confusion.');
    announceTurn('Tomas is confused and does nothing.');
    announce('Round 2 ends.');
    expect(heard()).toBe('Wren acts in confusion. Tomas is confused and does nothing. Round 2 ends.');
  });

  it('is read alone when the turn takes time to play', () => {
    announceTurn('Wren acts in confusion.');
    now += 900;
    announceTurn('Tomas is confused and does nothing.');
    expect(heard()).toBe('Tomas is confused and does nothing.');
    now += 900;
    announce('Round 2 ends.');
    expect(heard()).toBe('Round 2 ends.');
  });

  it('leaves two other announcements apart', () => {
    announce('Wren selected.');
    announce('Tomas selected.');
    expect(heard()).toBe('Tomas selected.');
  });

  it("puts a command's result before the turn that the same answer starts, and before what follows it", () => {
    announce('Your turn: Wren.', false, 5);
    announceResult('Brenna follows Goblin 2 in the order.', 5);
    announce('Wren selected.', false, 5);
    expect(useTacticalUi.getState().announcement?.text).toBe(
      'Brenna follows Goblin 2 in the order. Your turn: Wren. Wren selected.',
    );
  });

  it('never joins the results of two commands', () => {
    announceResult('Brenna follows Goblin 2 in the order.', 5);
    announce('Your turn: Wren.', false, 5);
    announceResult('Wren follows Brenna in the order.', 6);
    announce('Your turn: Tomas.', false, 6);
    expect(useTacticalUi.getState().announcement?.text).toBe(
      'Wren follows Brenna in the order. Your turn: Tomas.',
    );
  });
});
