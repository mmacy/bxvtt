/** Battle snapshots with a retainer and a companion in the party, for the combat and table tests. */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { fixtureSnapshot, type FixtureStage, type FixtureRole, type Snapshot } from '@/app/testing/fixtures';

export const BRENNA = 'character-0001';
export const WREN = 'character-0002';
export const HILD = 'character-0005';
export const MIREL = 'character-0006';

/** Hit points that only the referee's copy of Mirel's sheet has, so a test can look for them on a player's screen. */
export const MIREL_HP = { current: 17, max: 23 };

/**
 * The fixture with Hild, whom Brenna employs, and Mirel, a thief whom the players see as a fighter and the referee
 * controls. Mirel's sheet is in the referee's state alone.
 */
export function withCompany(
  mode: FixtureStage,
  role: FixtureRole,
  { deserting = false }: { deserting?: boolean } = {},
): Snapshot {
  const shot = fixtureSnapshot(mode, role);
  const game = shot.game;
  const brenna = game?.view.party[0];
  if (!game || !brenna) throw new Error('The fixture has no party.');
  const hild: MemberView = {
    ...brenna,
    id: HILD,
    name: 'Hild',
    kind: 'retainer',
    controller_id: BRENNA,
    ordered_by: BRENNA,
    current_hp: 4,
    max_hp: 4,
    retainer: {
      employer_id: BRENNA,
      wage_cp_per_day: 50,
      treasure_share_pct: 0,
      xp_share_pct: 50,
      owed_cp: 0,
      deserting,
      unsettled: false,
      adventure_share_cp: 0,
    },
  };
  game.view.party.push(hild);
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
  game.view.marching_order = [BRENNA, WREN, HILD, MIREL, 'character-0003', 'character-0004'];
  const members = game.referee?.party.members;
  const [first] = members ?? [];
  if (members && first)
    members.push({
      ...first,
      id: MIREL,
      name: 'Mirel',
      class_id: 'thief',
      current_hp: MIREL_HP.current,
      max_hp: MIREL_HP.max,
    });
  const encounter = game.view.encounter;
  const grid = encounter?.tactical;
  if (encounter && !grid) {
    encounter.declarers = [...encounter.declarers, HILD, MIREL];
    encounter.front_rank = [...encounter.front_rank, HILD, MIREL];
    if (shot.declarations) shot.declarations.declarers = [...encounter.declarers];
  }
  if (grid) {
    const [first] = grid.combatants;
    if (!first) throw new Error('The fixture has nobody on the field.');
    grid.combatants.push({ ...first, id: HILD, square: [16, 26] }, { ...first, id: MIREL, square: [17, 26] });
    if (grid.round_open) grid.acting = [...grid.acting, HILD, MIREL];
    const turns = shot.tactical?.turns;
    const wren = turns?.[WREN];
    if (turns && wren) {
      turns[HILD] = { ...wren, character_id: HILD, can_hide: false };
      if (role === 'referee') turns[MIREL] = { ...wren, character_id: MIREL };
    }
    const options = shot.tactical?.options?.members;
    const [option] = options ?? [];
    if (options && option) {
      options.push({ ...option, character_id: HILD, gaze_defenses: deserting ? [] : option.gaze_defenses });
      if (role === 'referee') options.push({ ...option, character_id: MIREL });
    }
  }
  return shot;
}
