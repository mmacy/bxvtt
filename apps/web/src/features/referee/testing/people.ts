/**
 * A referee's snapshot with a retainer and a companion: Brenna's retainer Hild, a normal human, and Mirel, a thief whom
 * the referee controls and the players see as a fighter. The adventure's `toll-clerk` hasn't joined.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { fixtureSnapshot, type FixtureStage, type Snapshot } from '@/app/testing/fixtures';
import type { Adventure, RetainerRecord } from '../model/adventure';
import { refereeApi, withCommands } from './helpers';

export const BRENNA = 'character-0001';
export const WREN = 'character-0002';
export const HILD = 'character-0005';
export const MIREL = 'character-0006';

const COMMANDS = [
  'set_retainer',
  'check_loyalty',
  'grant_control',
  'revoke_control',
  'make_player_character',
  'set_reputation',
  'set_hiring_ill_will',
  'damage_member',
  'heal_member',
  'grant_valuable',
];

export interface PeopleOptions {
  stage?: FixtureStage;
  /** Changes to Hild's record, which the referee state and the view share. */
  hild?: Partial<RetainerRecord>;
  /** Gives Mirel's orders to a player character, who then shows with a whole sheet. */
  mirelRunBy?: string;
  /** Has players control companions in this game. */
  playersControl?: boolean;
}

/** The snapshot, for a referee. */
export function peopleSnapshot({
  stage = 'town',
  hild = {},
  mirelRunBy,
  playersControl = false,
}: PeopleOptions = {}): Snapshot {
  // As bxapi has it, a companion joins and leaves outside an encounter, and waits for the end of one.
  const moves =
    stage === 'town' || stage === 'exploring' ? ['join_party', 'leave_party'] : ['hold_until_encounter_ends'];
  const snapshot = withCommands(fixtureSnapshot(stage, 'referee'), ...COMMANDS, ...moves);
  const game = snapshot.game;
  const brenna = game?.view.party[0];
  const sheet = game?.referee?.party.members[0];
  if (!game?.referee || brenna === undefined || sheet === undefined) throw new Error('No party.');
  game.ruleset = {
    ...snapshot.table.settings.ruleset,
    companion_control: playersControl ? 'player' : 'referee',
  };
  const record: RetainerRecord = {
    member_id: HILD,
    employer_id: BRENNA,
    controller_id: BRENNA,
    loyalty: 8,
    wage_cp_per_day: 200,
    treasure_share_pct: 50,
    xp_share_pct: 50,
    owed_cp: 0,
    deserting: false,
    unsettled: false,
    adventure_share_cp: 0,
    ...hild,
  };
  const hildView: MemberView = {
    ...brenna,
    id: HILD,
    name: 'Hild',
    kind: 'retainer',
    controller_id: record.controller_id,
    ordered_by: record.controller_id,
    class_id: 'normal_human',
    class_name: 'Normal Human',
    level: 0,
    current_hp: 2,
    max_hp: 4,
    conditions: [],
    retainer: {
      employer_id: record.employer_id,
      wage_cp_per_day: record.wage_cp_per_day,
      treasure_share_pct: record.treasure_share_pct,
      xp_share_pct: record.xp_share_pct,
      owed_cp: record.owed_cp,
      deserting: record.deserting,
      unsettled: false,
      adventure_share_cp: 0,
    },
  };
  game.view.party.push(hildView);
  const mirelSheet = {
    ...sheet,
    id: MIREL,
    name: 'Mirel',
    class_id: 'thief',
    custom_class: null,
    level: 2,
    current_hp: 5,
    max_hp: 6,
    conditions: [],
  };
  game.referee.party = {
    ...game.referee.party,
    members: [
      ...game.referee.party.members,
      { ...sheet, id: HILD, name: 'Hild', class_id: 'normal_human', level: 0, current_hp: 2, max_hp: 4 },
      mirelSheet,
    ],
    retainers: [record],
    companions: [{ member_id: MIREL, controller_id: mirelRunBy ?? null, xp_share_pct: 100 }],
  };
  if (mirelRunBy === undefined)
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
  else
    game.view.party.push({
      ...brenna,
      id: MIREL,
      name: 'Mirel',
      kind: 'companion',
      controller_id: mirelRunBy,
      ordered_by: mirelRunBy,
      class_id: 'thief',
      class_name: 'Thief',
      level: 2,
    });
  const [first, ...others] = game.view.party.map((member) => member.id).filter((id) => id !== HILD);
  game.view.marching_order = [
    ...(first === undefined ? [] : [first]),
    HILD,
    ...others.filter((id) => id !== MIREL),
    MIREL,
  ];
  game.referee.joined_characters = { 'false-guard': MIREL };
  game.referee.hiring = { applicants: [], reputation: {}, ill_will: false, departed_candidates: [] };
  return snapshot;
}

/** The fake API with an adventure that has Mirel, the toll clerk, and one candidate for hire. */
export function peopleApi(change: (adventure: Adventure) => void = () => {}): ReturnType<typeof refereeApi> {
  const api = refereeApi();
  const load = api.getAdventureDocument.getMockImplementation();
  api.getAdventureDocument.mockImplementation(async (...args) => {
    const adventure = (await load?.(...args)) as unknown as Adventure;
    adventure.characters = [
      character('false-guard', 'Mirel', 'thief', { level: 2, appears_as: 'fighter' }),
      character('toll-clerk', 'Odo Pell', 'magic_user', { appears_as: 'normal_human' }),
    ];
    adventure.town.retainers = {
      applicants_dice: '1d4-1',
      search_fee_gp: 5,
      candidates: [
        {
          id: 'ysolde',
          name: 'Ysolde Fenn',
          class_id: 'fighter',
          level: 1,
          wage_cp_per_day: 200,
          treasure_share_pct: 50,
          item_ids: null,
        },
      ],
    };
    change(adventure);
    return adventure as unknown as Record<string, unknown>;
  });
  return api;
}

type CharacterSpec = NonNullable<Adventure['characters']>[number];

/** One of the adventure's characters, with the rest of the fields as bxapi fills them. */
export function character(
  id: string,
  name: string,
  classId: string,
  fields: Partial<CharacterSpec> = {},
): CharacterSpec {
  return {
    id,
    name,
    class_id: classId,
    level: 1,
    scores: null,
    hit_points: null,
    alignment: null,
    item_ids: null,
    xp_share_pct: 100,
    appears_as: null,
    ...fields,
  };
}
