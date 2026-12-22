import { describe, expect, it } from 'vitest';
import { endPartyTurn, endPhases, endTurn, leaveBattle, startRound, turnUndead, useUnknown } from './confirm';

describe('the confirmations', () => {
  it('names each person who has not decided and the members they decide for', () => {
    const c = startRound(2, [
      { owner: 'Sam', members: ['Brenna', 'Wren'] },
      { owner: 'Ann', members: ['Osric'] },
    ]);
    expect(c.title).toBe('Start round 2?');
    expect(c.body).toBe("Sam hasn't decided for Brenna and Wren yet. Ann hasn't decided for Osric yet.");
    expect(c.confirm).toBe('Start round 2');
  });

  it('addresses a referee who has a companion to decide for', () => {
    expect(startRound(2, [{ owner: 'You', members: ['Mirel'] }]).body).toBe(
      "You haven't decided for Mirel yet.",
    );
  });

  it('lists the members who can still act when the party ends its turn', () => {
    expect(endPartyTurn(['Brenna', 'Wren', 'Osric']).body).toBe(
      'Brenna, Wren, and Osric can still act this round.',
    );
  });

  it('says what each member left behind in a passed phase can still do', () => {
    const c = endPhases(
      [
        { phase: 'movement', names: ['Brenna'] },
        { phase: 'missiles', names: ['Wren'] },
      ],
      'Cast',
    );
    expect(c.title).toBe('End the movement and missile fire phases?');
    expect(c.body).toBe(
      "Brenna hasn't moved. Wren can still shoot. This ends the phase for the whole party.",
    );
    expect(c.confirm).toBe('Cast');
  });

  it('words the movement sentence for one member or for several, and the others the same for both', () => {
    const one = endPhases([{ phase: 'movement', names: ['Brenna'] }], 'Attack');
    expect(one.body).toBe("Brenna hasn't moved. This ends the phase for the whole party.");
    const many = endPhases(
      [
        { phase: 'movement', names: ['Brenna', 'Wren'] },
        { phase: 'missiles', names: ['Osric', 'Tamsin'] },
        { phase: 'spells', names: ['Osric'] },
      ],
      'Throw',
    );
    expect(many.body).toBe(
      "Brenna and Wren haven't moved. Osric and Tamsin can still shoot. Osric can still use magic. This ends the phase for the whole party.",
    );
    expect(many.confirm).toBe('Throw');
  });

  it('says the party flees only when the last member who can move leaves', () => {
    expect(leaveBattle('Wren', true).body).toBe('The party flees when Wren leaves.');
    expect(leaveBattle('Wren', false).body).toBe('Wren takes no further part in this battle.');
  });

  it("lists what is left of a member's turn", () => {
    const work = { movement: true, missiles: false, spells: true, melee: true };
    expect(endTurn('Osric', work).body).toBe('Osric can still move, use magic, and attack in melee.');
  });

  it('asks before turning with no undead in view and before using an unknown item', () => {
    expect(turnUndead('Osric').body).toBe("The party doesn't see any undead. Turning takes Osric's action.");
    expect(useUnknown('staff', 'Osric').confirm).toBe('Use it');
  });
});
