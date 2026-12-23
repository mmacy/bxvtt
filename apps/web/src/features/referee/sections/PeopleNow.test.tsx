import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithTable } from '@/app/testing/renderWithTable';
import type { Applicant } from '../model/adventure';
import { BRENNA, peopleApi, peopleSnapshot, WREN } from '../testing/people';
import { SectionAlone } from '../testing/SectionAlone';
import { HereNow } from './HereNow';
import { QuickActions } from './QuickActions';

function refereeState(snapshot = peopleSnapshot()) {
  const referee = snapshot.game?.referee;
  if (!referee) throw new Error('No referee state.');
  return { snapshot, referee };
}

function applicant(changes: Partial<Applicant> = {}): Applicant {
  const sheet = refereeState().referee.party.members[0];
  if (sheet === undefined) throw new Error('No party.');
  return {
    id: 'applicant-0001',
    character: { ...sheet, name: 'Ysolde Fenn', class_id: 'fighter', level: 1, max_hp: 7, current_hp: 7 },
    wage_cp_per_day: 200,
    treasure_share_pct: 50,
    candidate_id: 'ysolde',
    refused: [],
    ...changes,
  };
}

describe('People for hire', () => {
  it('marks each candidate the party hasn’t found, found, or lost', async () => {
    const { snapshot, referee } = refereeState();
    const first = renderWithTable(<SectionAlone section={HereNow} />, { snapshot, api: peopleApi() });
    const section = () => screen.findByRole('region', { name: 'People for hire' });
    expect(await section()).toHaveTextContent('Ysolde FennNot foundLevel 1 Fighter, 2 gp a day, half share');
    first.unmount();
    referee.hiring = {
      applicants: [],
      reputation: {},
      ill_will: false,
      departed_candidates: ['ysolde'],
    };
    const gone = renderWithTable(<SectionAlone section={HereNow} />, { snapshot, api: peopleApi() });
    expect(await section()).toHaveTextContent('Gone');
    gone.unmount();
    // Someone hired counts as departed too.
    const { snapshot: hired, referee: after } = refereeState();
    const [someone] = hired.game?.view.party ?? [];
    if (someone === undefined) throw new Error('No party.');
    someone.name = 'Ysolde Fenn';
    after.hiring = referee.hiring;
    const inParty = renderWithTable(<SectionAlone section={HereNow} />, {
      snapshot: hired,
      api: peopleApi(),
    });
    expect(await section()).toHaveTextContent('Ysolde FennIn the party');
    inParty.unmount();
    referee.hiring = {
      applicants: [applicant({ refused: [BRENNA, WREN] })],
      reputation: { [WREN]: -1 },
      ill_will: true,
      departed_candidates: [],
    };
    const { user } = renderWithTable(<SectionAlone section={HereNow} />, { snapshot, api: peopleApi() });
    const found = await section();
    expect(found).toHaveTextContent('Found');
    expect(within(found).getByText("Wren's reputation is −1.")).toBeVisible();
    expect(within(found).getByText('People in Hollin Ferry bear the party ill will.')).toBeVisible();
    await user.click(within(found).getByText('Ysolde Fenn'));
    expect(within(found).getByText('They refused offers from Brenna and Wren.')).toBeVisible();
  });
});

describe('Companions on the Now tab', () => {
  it('lists everyone in town, and only those who can still join in a dungeon', async () => {
    const town = renderWithTable(<SectionAlone section={HereNow} />, {
      snapshot: peopleSnapshot(),
      api: peopleApi(),
    });
    const list = await screen.findByRole('region', { name: 'Companions' });
    expect(list).toHaveTextContent('MirelIn the party');
    expect(within(list).getByRole('button', { name: 'Add companion: Odo Pell' })).toBeVisible();
    town.unmount();
    renderWithTable(<SectionAlone section={HereNow} />, {
      snapshot: peopleSnapshot({ stage: 'exploring' }),
      api: peopleApi(),
    });
    const waiting = await screen.findByRole('region', { name: 'Companions' });
    expect(waiting).toHaveTextContent('Odo Pell');
    expect(waiting).not.toHaveTextContent('Mirel');
  });

  it('says who joins and leaves when the encounter ends, each once', async () => {
    const { snapshot, referee } = refereeState(peopleSnapshot({ stage: 'encounter' }));
    referee.held_commands = [
      { command_type: 'join_party', character_ref: 'toll-clerk' },
      { command_type: 'join_party', character_ref: 'toll-clerk' },
      { command_type: 'leave_party', character_ref: 'false-guard' },
    ];
    renderWithTable(<SectionAlone section={HereNow} />, { snapshot, api: peopleApi() });
    const section = await screen.findByRole('region', { name: 'When the encounter ends' });
    expect(
      within(section)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Odo Pell joins the party.', 'Mirel leaves the party.']);
    expect(
      screen.queryByText('Odo Pell will join the party when the encounter ends.'),
    ).not.toBeInTheDocument();
  });

  it('leaves out a change that the referee has overtaken', async () => {
    const { snapshot, referee } = refereeState(peopleSnapshot({ stage: 'encounter' }));
    referee.held_commands = [
      { command_type: 'join_party', character_ref: 'toll-clerk' },
      { command_type: 'leave_party', character_ref: 'false-guard' },
    ];
    // Mirel is a player character now.
    referee.party.companions = [];
    const some = renderWithTable(<SectionAlone section={HereNow} />, { snapshot, api: peopleApi() });
    const section = await screen.findByRole('region', { name: 'When the encounter ends' });
    expect(section).toHaveTextContent('Odo Pell joins the party.');
    expect(section).not.toHaveTextContent('Mirel');
    some.unmount();
    referee.joined_characters = { ...referee.joined_characters, 'toll-clerk': 'character-0009' };
    renderWithTable(<SectionAlone section={HereNow} />, { snapshot, api: peopleApi() });
    await screen.findByRole('region', { name: 'Monsters' }).catch(() => null);
    expect(screen.queryByRole('region', { name: 'When the encounter ends' })).not.toBeInTheDocument();
  });
});

describe('A companion for a full party', () => {
  function full(stage: 'town' | 'encounter') {
    const snapshot = peopleSnapshot({ stage });
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.max_party_size = snapshot.game.view.marching_order.length;
    return snapshot;
  }

  it('stops the referee now, and during an encounter when the companion would wait for its end', async () => {
    const town = renderWithTable(<SectionAlone section={HereNow} />, {
      snapshot: full('town'),
      api: peopleApi(),
    });
    const now = await screen.findByRole('button', { name: 'Add companion: Odo Pell' });
    expect(now).toHaveAttribute('aria-disabled', 'true');
    expect(now).toHaveAccessibleDescription('The party is full.');
    town.unmount();
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, {
      snapshot: full('encounter'),
      api: peopleApi(),
    });
    await user.click(await screen.findByRole('button', { name: /^Add a companion/ }));
    const later = await screen.findByRole('button', { name: /: Odo Pell$/ });
    expect(later).toHaveAttribute('aria-disabled', 'true');
    expect(later).toHaveAccessibleDescription('The party is full.');
  });
});
