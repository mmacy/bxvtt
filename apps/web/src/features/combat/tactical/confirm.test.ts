import { describe, expect, it } from 'vitest';
import { endPartyTurn, endPhases, endTurn, leaveBattle, startRound, turnUndead, useUnknown } from './confirm';

describe('the confirmations', () => {
  it('names who is undecided, and then each kind of loss with the members who have it', () => {
    const c = startRound(2, {
      people: ['Ben', 'Cy'],
      members: [
        { name: 'Petra', losses: ['spell'] },
        { name: 'Aldith', losses: ['moves'] },
        { name: 'Nessa', losses: ['moves'] },
      ],
    });
    expect(c.title).toBe('Start round 2?');
    expect(c.body).toBe(
      "Ben and Cy haven't finished giving orders. Petra won't get to cast a spell this round. Aldith and Nessa won't get to make a fighting withdrawal or retreat this round.",
    );
    expect(c.confirm).toBe('Start round 2');
  });

  it('says each kind of loss once, in one order, however many members have it', () => {
    const { body } = startRound(2, {
      people: ['Ben'],
      members: [
        { name: 'Aldith', losses: ['slow', 'moves'] },
        { name: 'Hob', losses: ['retreat'] },
        { name: 'Petra', losses: ['spell', 'scroll', 'moves'] },
      ],
    });
    expect(body).toBe(
      "Ben hasn't finished giving orders. Petra won't get to cast a spell this round. Petra won't get to read a scroll this round. Aldith won't get to attack with a slow weapon this round. Aldith and Petra won't get to make a fighting withdrawal or retreat this round. Hob won't get to retreat this round.",
    );
  });

  it('addresses a referee who has a companion to decide for, and names nobody when nobody plays the member', () => {
    const members = [{ name: 'Mirel', losses: ['spell'] as const }];
    const loss = "Mirel won't get to cast a spell this round.";
    expect(startRound(2, { people: ['You'], members }).body).toBe(
      `You haven't finished giving orders. ${loss}`,
    );
    expect(startRound(2, { people: [], members }).body).toBe(loss);
  });

  it('lists the members who can still act when the party ends its turn', () => {
    expect(endPartyTurn(['Brenna', 'Wren', 'Osric']).body).toBe(
      "Brenna, Wren, and Osric won't get to act this round.",
    );
  });

  it('says what each member left behind in a passed phase loses', () => {
    const c = endPhases(
      [
        { phase: 'movement', names: ['Brenna'] },
        { phase: 'missiles', names: ['Wren'] },
      ],
      'Cast',
    );
    expect(c.title).toBe('End the movement and missile fire phases?');
    expect(c.body).toBe("Brenna won't get to move. Wren won't get to shoot.");
    expect(c.confirm).toBe('Cast');
  });

  it('names one member or several', () => {
    const one = endPhases([{ phase: 'movement', names: ['Brenna'] }], 'Attack');
    expect(one.body).toBe("Brenna won't get to move.");
    const many = endPhases(
      [
        { phase: 'movement', names: ['Brenna', 'Wren'] },
        { phase: 'missiles', names: ['Osric', 'Tamsin'] },
        { phase: 'spells', names: ['Osric'] },
      ],
      'Throw',
    );
    expect(many.body).toBe(
      "Brenna and Wren won't get to move. Osric and Tamsin won't get to shoot. Osric won't get to use magic.",
    );
    expect(many.confirm).toBe('Throw');
  });

  it('says that a member who has moved loses the rest of the movement', () => {
    const c = endPhases([{ phase: 'movement', names: ['Brenna'], moved: ['Gus', 'Wren'] }], 'Attack');
    expect(c.body).toBe("Brenna won't get to move. Gus and Wren will lose their remaining movement.");
    const only = endPhases([{ phase: 'movement', names: [], moved: ['Gus'] }], 'Attack');
    expect(only.body).toBe('Gus will lose their remaining movement.');
  });

  it('says the party flees only when the last member who can move leaves', () => {
    expect(leaveBattle('Wren', true).body).toBe('The party flees when Wren leaves.');
    expect(leaveBattle('Wren', false).body).toBe('Wren takes no further part in this battle.');
  });

  it("lists what is left of a member's turn", () => {
    const work = { movement: true, missiles: false, spells: true, melee: true };
    expect(endTurn('Osric', work).body).toBe(
      "Osric won't get to move, use magic, or attack in melee this round.",
    );
  });

  it('asks before turning with no undead in view and before using an unknown item', () => {
    expect(turnUndead('Osric').body).toBe("The party doesn't see any undead. Turning takes Osric's action.");
    expect(useUnknown('staff', 'Osric').confirm).toBe('Use it');
  });
});
