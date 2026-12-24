import type { MemberView } from '@bxvtt/shared/bxapi';
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OrdersMark,
  PersonToken,
  REFEREE_RING,
  RevealClassDialog,
  companyOf,
  kindPhrase,
  ringColor,
  rowDescription,
  useCompany,
  useIsDisguised,
  useRefereePerson,
  type CompanyEntry,
} from './company';
import { fixtureSnapshot, type FixtureRole, type Snapshot } from './testing/fixtures';
import { renderWithTable } from './testing/renderWithTable';

const [BRENNA, WREN, OSRIC, TAMSIN] = [1, 2, 3, 4].map((n) => `character-000${n}`) as [
  string,
  string,
  string,
  string,
];
const HILD = 'character-0005';
const MIREL = 'character-0006';

/**
 * Sam's Brenna and Wren, the referee's Osric, and Tamsin, whose seat is empty. Brenna employs Hild. The referee controls
 * Mirel, a thief whom the players see as a fighter.
 */
function snapshot(role: FixtureRole, hild: Partial<MemberView> = {}): Snapshot {
  const shot = fixtureSnapshot('exploring', role);
  const game = shot.game;
  const brenna = game?.view.party[0];
  if (game === null || brenna === undefined) throw new Error('The fixture has no party.');
  game.seats = game.seats.map((seat) => (seat.member_id === TAMSIN ? { ...seat, user_id: null } : seat));
  game.view.party.push({
    ...brenna,
    id: HILD,
    name: 'Hild',
    kind: 'retainer',
    controller_id: BRENNA,
    ordered_by: BRENNA,
    class_id: 'normal_human',
    class_name: 'Normal Human',
    level: 0,
    current_hp: 2,
    max_hp: 4,
    armour_class: 9,
    conditions: ['poisoned'],
    retainer: {
      employer_id: BRENNA,
      wage_cp_per_day: 50,
      treasure_share_pct: 0,
      xp_share_pct: 50,
      owed_cp: 0,
      deserting: false,
      unsettled: false,
      adventure_share_cp: 0,
    },
    ...hild,
  });
  game.view.companions = [
    {
      id: MIREL,
      name: 'Mirel',
      class_id: 'fighter',
      class_name: 'Fighter',
      wielded: [],
      conditions: [],
      dead: false,
    },
  ];
  game.view.marching_order = [BRENNA, HILD, WREN, MIREL, OSRIC, TAMSIN];
  const [first] = game.referee?.party.members ?? [];
  if (first !== undefined) game.referee?.party.members.push({ ...first, id: MIREL, class_id: 'thief' });
  return shot;
}

function company(shot: Snapshot): Map<string, CompanyEntry> {
  if (shot.game === null) throw new Error('No game.');
  return new Map(companyOf(shot.game, shot.table.members, shot.user.id).map((person) => [person.id, person]));
}

function person(id: string, shot = snapshot('player')): CompanyEntry {
  const found = company(shot).get(id);
  if (found === undefined) throw new Error(`Nobody has the ID ${id}.`);
  return found;
}

describe('the company', () => {
  it('lists everyone in marching order, with whoever gives the orders', () => {
    const people = [...company(snapshot('player')).values()];
    expect(
      people.map((entry) => [entry.name, entry.kind, entry.orderedBy?.name ?? null, entry.yours]),
    ).toEqual([
      ['Brenna', 'player_character', 'Sam', true],
      ['Hild', 'retainer', 'Sam', true],
      ['Wren', 'player_character', 'Sam', true],
      ['Mirel', 'companion', null, false],
      ['Osric', 'player_character', 'Ruth', false],
      ['Tamsin', 'player_character', null, false],
    ]);
  });

  it("rings a person in the player's color, and in one color when no player gives the orders", () => {
    expect(ringColor(person(HILD))).toBe(ringColor(person(BRENNA)));
    expect(ringColor(person(HILD))).not.toBe(REFEREE_RING);
    expect(ringColor(person(MIREL))).toBe(REFEREE_RING);
    expect(ringColor(person(TAMSIN))).toBe(REFEREE_RING);
  });

  it('says whom a person came with', () => {
    expect(kindPhrase(person(BRENNA))).toBeNull();
    expect(kindPhrase(person(HILD))).toBe("Brenna's retainer");
    expect(kindPhrase(person(MIREL))).toBe('companion');
  });

  it('describes a row for a screen reader', () => {
    expect(rowDescription(person(HILD), { newLevel: true, notes: ['torch'] })).toBe(
      "yours, normal human, new level, Brenna's retainer, 2 of 4 hit points, armour class 9, poisoned, torch. Opens the character sheet.",
    );
    expect(rowDescription(person(MIREL))).toBe('referee, fighter, companion. Opens the character sheet.');
    expect(rowDescription(person(TAMSIN))).toMatch(/^empty seat, level 1 fighter, /);
    expect(rowDescription(person(OSRIC))).toMatch(/^Ruth, level 1 cleric, /);
  });

  it('says that a deserter deserts in place of who gives the orders', () => {
    const { retainer } = person(HILD).member ?? {};
    if (!retainer) throw new Error('Hild has no terms.');
    const shot = snapshot('player', {
      controller_id: null,
      ordered_by: null,
      retainer: { ...retainer, deserting: true },
    });
    expect(rowDescription(person(HILD, shot))).toMatch(/^deserting, normal human, /);
    renderWithTable(<OrdersMark id={HILD} />, { snapshot: shot });
    expect(screen.queryByText(/yours|sam|referee|empty seat/i)).not.toBeInTheDocument();
  });

  it('reads a view that a component holds in place of the live one', () => {
    const shot = snapshot('player');
    const before = fixtureSnapshot('exploring', 'player').game;
    if (before === null) throw new Error('No game.');
    const held = { view: before.view, seats: before.seats };
    function Names() {
      return (
        <p>
          {useCompany(held)
            .map((entry) => entry.name)
            .join(' ')}
        </p>
      );
    }
    renderWithTable(<Names />, { snapshot: shot });
    expect(screen.getByText('Brenna Wren Osric Tamsin')).toBeInTheDocument();
  });
});

describe('PersonToken', () => {
  it('puts a coin on a retainer alone, unless it is turned off', () => {
    const coins = (ui: React.ReactElement) =>
      renderWithTable(ui, { snapshot: snapshot('player') }).container.querySelectorAll('[data-hired="true"]')
        .length;
    expect(coins(<PersonToken id={HILD} />)).toBe(1);
    expect(coins(<PersonToken id={HILD} coin={false} />)).toBe(0);
    expect(coins(<PersonToken id={BRENNA} />)).toBe(0);
    expect(coins(<PersonToken id={MIREL} />)).toBe(0);
  });
});

describe('OrdersMark', () => {
  it.each([
    [HILD, 'Yours'],
    [OSRIC, 'Ruth'],
    [TAMSIN, 'Empty seat'],
    [MIREL, 'Referee'],
  ])('marks %s as %s', (id, text) => {
    renderWithTable(<OrdersMark id={id} />, { snapshot: snapshot('player') });
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

describe('a disguise', () => {
  function Disguised() {
    const isDisguised = useIsDisguised();
    return <p>{[BRENNA, MIREL].filter(isDisguised).join(' ') || 'nobody'}</p>;
  }

  it('shows to a referee with the lens on, and to nobody else', () => {
    const lensOn = renderWithTable(<Disguised />, {
      snapshot: snapshot('referee'),
      preferences: { refereeLens: true },
    });
    expect(lensOn.container).toHaveTextContent(MIREL);
    const lensOff = renderWithTable(<Disguised />, {
      snapshot: snapshot('referee'),
      preferences: { refereeLens: false },
    });
    expect(lensOff.container).toHaveTextContent('nobody');
    const player = renderWithTable(<Disguised />, { snapshot: snapshot('player') });
    expect(player.container).toHaveTextContent('nobody');
  });

  it('asks before the players learn the true class', async () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    const { user } = renderWithTable(
      <RevealClassDialog memberId={MIREL} open onOpenChange={onOpenChange} onConfirm={onConfirm} />,
      { snapshot: snapshot('referee'), preferences: { refereeLens: true } },
    );
    expect(screen.getByRole('alertdialog', { name: "Show Mirel's true class?" })).toHaveAccessibleDescription(
      'The players will see that Mirel is a thief, not a fighter.',
    );
    await user.click(screen.getByRole('button', { name: 'Show class' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('useRefereePerson', () => {
  it('counts each request, so asking for the same person again is a new one', () => {
    renderWithTable(<p />);
    const { show } = useRefereePerson.getState();
    act(() => show(HILD));
    const first = useRefereePerson.getState().request;
    act(() => show(HILD));
    expect(first).toEqual({ memberId: HILD, count: 1 });
    expect(useRefereePerson.getState().request).toEqual({ memberId: HILD, count: 2 });
    act(() => useRefereePerson.getState().done());
    expect(useRefereePerson.getState().request).toBeNull();
  });
});
