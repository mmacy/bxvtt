// The Kingsway: the map of the wilderness between Wethercote and Staddon, with its two towns, its hours, and its
// wandering monsters. Every adventure on this map writes `KINGSWAY` into `payload.setting` unchanged, because bxapi puts
// two adventures in one campaign only when their maps are equal, value for value. So nothing here belongs to one
// adventure: a new thing that only one of them needs goes in that adventure's file.
//
// The towns and the wandering tables read two flags of the map. The Toll at Crookback Bridge writes them through
// `placement.flags`. In an adventure that never sets them, the bandits are still on the bridge.
import { feature, featureUse, flagEquals, prose, retainers, wanderingTable } from '../tools/lib.mjs';
import { named } from './named-monsters.mjs';

// Mag Corrie is beaten.
const captain = flagEquals('bridge.captain', 'beaten');
// The east portcullis is up.
const portcullis = flagEquals('bridge.portcullis', 'raised');
// Both hold when neither fails. A description takes one condition, so "and" is written this way.
const bridgeOpen = {
  condition_type: 'any_of',
  negate: true,
  conditions: [captain, portcullis].map((condition) => ({ ...condition, negate: true })),
};

const ASKES_STORY =
  '"One gold a head, to cross a bridge I have crossed all my life. I said no," says the miller. "They put my cart in the river and carried my strongbox up into the tower. A little man with inky fingers wrote it all in a book, as if it were honest trade.';

// The Toll writes this town a second time, in `payload.town`, because bxapi requires one there. On the map the party
// reads the name, the description, and the services from the setting's copy. Miller Aske and the named people for hire
// come from `payload.town`, whose features and candidates take the place of those with the same IDs. So write both
// copies from this one.
export const WETHERCOTE = {
  name: 'Wethercote',
  description:
    'A market village of stone barns and sheep pens at the foot of the Kingsway. Since the bandits took the bridge, no carts have come up from the lowlands, and prices in the market have doubled.',
  description_when: [
    {
      condition: bridgeOpen,
      text: 'A market village of stone barns and sheep pens at the foot of the Kingsway. Crookback Bridge is open again. Wool for the lowlands comes down from the lofts.',
    },
    {
      condition: captain,
      text: 'A market village of stone barns and sheep pens at the foot of the Kingsway. Mag Corrie has lost the bridge, but its east portcullis is still down, and the carts wait in the market.',
    },
    {
      condition: portcullis,
      text: 'A market village of stone barns and sheep pens at the foot of the Kingsway. The east portcullis of the bridge is up, but no carter will cross while Mag Corrie has the toll tower.',
    },
  ],
  // Each place has a card of its own, so there is no line for it.
  services: [],
  offered_services: [
    {
      kind: 'outfitter',
      name: "Hob Tanner's smithy",
      description:
        'A forge beside the market, hung with blades and mail. Hob keeps rope, packs, and lamp oil in the lean-to.',
    },
    {
      kind: 'temple',
      name: 'The wayside shrine of the Shepherd',
      description:
        'A stone hut beside the Kingsway, with a crook carved over its door. The shrine heals at a high price.',
    },
    {
      kind: 'treasure_buyer',
      name: 'Old Nan Colley, gem buyer',
      description: 'A kitchen table, a lens on a string, and a crock of coin on the shelf above.',
    },
    {
      kind: 'money_changer',
      name: 'The wool hall',
      description: 'The tally clerk changes coin at the wool scales below the loft.',
    },
    {
      kind: 'hiring_hall',
      name: "The Drover's Rest",
      description:
        'Beds, supper, and a board by the door for work wanted. The landlord charges to chalk a notice on it.',
    },
  ],
  features: [
    feature({
      id: 'miller_aske',
      kind: 'custom',
      description:
        "Miller Aske has a seat by the door of the Drover's Rest, and a story for anyone who will listen.",
      // He warns of the Gibbet until Mag Corrie is beaten, and the button is the same.
      uses: [
        featureUse({
          id: 'hear_story',
          label: 'Hear the miller out',
          shown_when: [{ ...captain, negate: true }],
          narrative: {
            success: `${ASKES_STORY} The shepherds leave the road before the Gibbet and go north over the fell. They've seen armed men in the heather, with wolves at their heels."`,
          },
        }),
        featureUse({
          id: 'hear_story_after_mag',
          label: 'Hear the miller out',
          shown_when: [captain],
          narrative: { success: `${ASKES_STORY}"` },
        }),
      ],
    }),
  ],
  referee_notes: prose(
    "Reeve Odo Pell runs Wethercote. Miller Aske drinks at the Drover's Rest every evening.",
    "Wilf Garth and Hester Lorne are the two villagers who will go to the bridge for pay. Both answer the party's first call for retainers.",
    [
      'What the village knows:',
      'The bandits came three weeks ago, after the old toll keeper died and the tower stood empty.',
      'Their captain is a woman called Mag Corrie, who used to guard wool caravans.',
      'The toll is a gold piece a head, and anyone who argues goes in the river.',
      'Armed men lie in wait below the Gibbet, with wolves at their heels. The shepherds leave the road before it and cross the fell to the north.',
      'A goat path climbs down from the road to a beach under the west end of the bridge.',
    ],
  ),
  healing_prices: { cure_light_wounds: 30, cure_serious_wounds: 120, raise_dead: 2000 },
  // The fee is for notices at the Drover's Rest.
  retainers: retainers({
    applicants_dice: '1d4-1',
    search_fee_gp: 2,
    candidates: [
      {
        id: 'wilf-garth',
        name: 'Wilf Garth',
        class_id: 'normal_human',
        item_ids: ['club', 'lantern', 'oil_flask', 'oil_flask', 'tinder_box', 'rope'],
        wage_cp_per_day: 100,
        treasure_share_pct: 0,
      },
      {
        id: 'hester-lorne',
        name: 'Hester Lorne',
        class_id: 'cleric',
        item_ids: ['chainmail', 'shield', 'mace', 'holy_symbol', 'backpack', 'rations_standard'],
      },
    ],
  }),
};

// The town at the other end of the road. It has no temple and nobody who buys treasure, so a wounded or a laden party
// still has a reason to go home.
export const STADDON = {
  name: 'Staddon',
  description:
    'A walled wool town where the Kingsway climbs away from the gorge. Loaded carts stand in the street behind the west gate. The carters wait for Crookback Bridge to reopen. People on foot wade the Crook above the bridge and come in wet to the waist.',
  description_when: [
    {
      condition: bridgeOpen,
      text: 'A walled wool town where the Kingsway climbs away from the gorge. The west gate stands open. Carters back their teams into harness for the bridge.',
    },
    {
      condition: captain,
      text: 'A walled wool town where the Kingsway climbs away from the gorge. Loaded carts stand idle in the street behind the west gate. The carters know Mag Corrie is beaten but still wait for the east portcullis to rise.',
    },
    {
      condition: portcullis,
      text: "A walled wool town where the Kingsway climbs away from the gorge. Loaded carts stand idle in the street behind the west gate. The east portcullis is up, but the carters still wait for word of Mag Corrie's defeat.",
    },
  ],
  services: [],
  offered_services: [
    {
      kind: 'outfitter',
      name: "The carters' yard",
      description:
        'A woman sells harness, rope, lamp oil, and food for the road from the tail of the wagon she drives.',
    },
    {
      kind: 'money_changer',
      name: 'The staple house',
      description:
        'A long stone hall with a brass balance at each end, where wool is weighed and coin is changed.',
    },
    {
      kind: 'hiring_hall',
      name: 'The Fleece',
      description:
        'An inn built against the town wall. Carters out of work sit on benches along the front. For a coin the landlord points one out.',
    },
  ],
  features: [
    feature({
      id: 'jennet_crake',
      kind: 'custom',
      description:
        'Jennet Crake, an old carter, sits on the shaft of her cart outside the Fleece and watches the west gate.',
      use: featureUse({
        id: 'ask_bridge',
        label: 'Ask Jennet Crake about the bridge',
        narrative: {
          success:
            '"There\'s an iron ladder in the roadway by the toll tower," says Jennet Crake. "It leads down inside the middle pier. For a share, the old toll keeper let smugglers use the room at the bottom. They came and went by a ledge under the arch. They hid their goods behind what looked like a wall."',
        },
      }),
    }),
  ],
  referee_notes: prose(
    'The wool merchants of the staple run Staddon. They want the bridge open as badly as Wethercote does, but they have offered no reward for it.',
    'Nobody here heals, and nobody buys gems or jewellery. The nearest shrine and the nearest buyer are in Wethercote.',
    "Jennet Crake drove the Kingsway for forty years. She describes the smugglers' route and hiding place to anyone who asks.",
  ),
  retainers: retainers({ applicants_dice: '1d4-1', search_fee_gp: 1 }),
};

const MONSTERS = [
  named('small_herd_animal_1', {
    id: 'fell_sheep',
    name: 'Fell sheep',
    display_name: 'fell sheep',
    display_name_plural: 'fell sheep',
    family_id: 'small_herd_animal',
    player_intro: 'Shaggy grey sheep roam the hill with a heavy-horned ram among them.',
  }),
  named('normal_human', {
    id: 'fell_shepherd',
    name: 'Shepherd',
    display_name: 'shepherd',
    display_name_plural: 'shepherds',
    family_id: 'normal_human',
    player_intro: 'Fell shepherds in sheepskins and nailed boots carry long crooks.',
  }),
  named('trader', {
    id: 'pedlar',
    name: 'Pedlar',
    display_name: 'pedlar',
    display_name_plural: 'pedlars',
    family_id: 'trader',
    player_intro: 'Pedlars in thick furs stoop under their packs, hand axes tucked in their belts.',
  }),
];

const TOLL_ROAD = ['0403', '0503'];
const ROWS = ['HHHMMH', 'PHHHHH', 'GPPHHG', 'PPFFHP', 'PFFFPW'];
const LAND = ROWS.flatMap((row, y) =>
  [...row].flatMap((terrain, x) => (terrain === 'W' ? [] : [`0${x + 1}0${y + 1}`])),
);

export const CROOKBACK = {
  at: '0503',
  name: 'Crookback Bridge',
  description:
    'Crookback Bridge crosses the gorge on three humped arches of black stone, high over a white and roaring river.',
};

export const KINGSWAY = {
  id: 'kingsway',
  name: 'The Kingsway',
  region: {
    rows: ROWS,
    legend: { M: 'mountains', H: 'hills', F: 'forest', P: 'clear', G: 'settled', W: 'water' },
    routes: [
      { kind: 'road', name: 'The Kingsway', path: ['0103', '0203', '0303', '0403', '0503', '0603'] },
      { kind: 'river', name: 'The Crook', path: ['0501', '0502', '0503', '0504', '0505'] },
    ],
    places: [
      CROOKBACK,
      {
        at: '0403',
        name: 'The Gibbet',
        description:
          'An empty iron cage hangs from a tall post where the Kingsway starts to climb. The heather on either side of the road is deep enough to hide a man.',
        referee_notes:
          'The post stands on a rise, visible from two hexes away. The party can leave the road in the hex before the Gibbet and pass through 0402 to the north or 0404 to the south.',
        landmark_range: 2,
      },
      {
        at: '0402',
        name: 'High Fold',
        description:
          'A drystone sheepfold under a crag, with a turf roof over one end and old straw on the ground. The post of the Gibbet and the gorge of the Crook are both in view from its wall.',
      },
      {
        at: '0404',
        name: "Aske's Wood",
        description:
          'Oak and holly grow close together on the slope below the road. The ground beneath them is dry and bare.',
      },
    ],
    zones: [
      {
        id: 'toll-road',
        hexes: TOLL_ROAD,
        chance_in_six: 4,
        table: wanderingTable(
          'toll-road',
          'The toll road',
          1,
          [
            // The band breaks up when its captain is beaten.
            [1, 3, "Mag Corrie's bandits", 'bandit', '1d4', { ...captain, negate: true }],
            [4, 4, 'Wolves', 'normal_wolf', '1d2'],
            [5, 6, 'Pedlars bound for the bridge', 'pedlar', '1d4'],
          ],
          { dice: '1d6' },
        ),
      },
      {
        id: 'fells',
        hexes: LAND.filter((at) => !TOLL_ROAD.includes(at)),
        table: wanderingTable(
          'fells',
          'The fells',
          1,
          [
            [1, 2, 'Sheep strayed from a fold', 'fell_sheep', '2d4'],
            [3, 3, 'Shepherds looking for strays', 'fell_shepherd', '1d3'],
            [4, 4, 'Pedlars', 'pedlar', '1d4'],
            [5, 5, 'Wolves', 'normal_wolf', '1d2'],
            [6, 6, 'Brigands', 'brigand', '1d3'],
          ],
          { dice: '1d6' },
        ),
      },
    ],
    // The road as far as the bridge. The party finds the rest.
    charted: ['0103', '0203', '0303', '0403', '0503'],
  },
  towns: [
    { id: 'wethercote', at: '0103', town: WETHERCOTE },
    { id: 'staddon', at: '0603', town: STADDON },
  ],
  monsters: MONSTERS,
  // A short winter day. The bridge stands in a deep gorge, and it is dark there at four.
  dawn_hour: 7,
  dusk_hour: 16,
};
