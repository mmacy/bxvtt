// The Toll at Crookback Bridge: a short adventure of two to four days, played on the map of the Kingsway.
// `node adventures/tools/build.mjs` writes it to adventures/the-toll-bridge.json. The map, the towns, and the wandering
// monsters of the road are in kingsway.mjs.
import {
  LevelBuilder,
  character,
  coins,
  envelope,
  faction,
  featureUse,
  flagEquals,
  keyedGroup,
  monsters,
  narrative,
  npc,
  prose,
  save,
  section,
  trap,
  valuable,
  wanderingTable,
} from '../tools/lib.mjs';
import { CROOKBACK, KINGSWAY, WETHERCOTE } from './kingsway.mjs';
import { named } from './named-monsters.mjs';

const DUNGEON = 'bridge';

const level = new LevelBuilder({
  dungeonId: DUNGEON,
  number: 1,
  mask: `
####################UUUU##
####################UUUU##
###KKK#####TTTT#####UUUU##
###KKK#####TTTT###########
###KKK#####TTTT###########
RRRRG,,,,,,,,,,,,,,,EEEFFF
RRRRG,,,,,,,,,,,,,,,EEEFFF
RRRRG,,,,,,,,,,,,,,,EEEFFF
###BBB####################
###BBB####################
###BBB#######LLLLLL#######
XXXXX########VVVVVVVV#####
XXXXX########VVVVVVVV#####
##########################
`,
});

// Level 2: the dark inside of the central pier, reached by the iron ladder from the deck. The ledge on level 1
// meets the undercroft through a passage, because the two cells can't share a map.
const pier = new LevelBuilder({
  dungeonId: DUNGEON,
  number: 2,
  mask: `
##PPP#
##PPP#
SSPPP#
SS####
`,
});

level
  .area('R', {
    id: 'kingsway',
    name: 'The Kingsway',
    description:
      'The old high road climbs out of the pines and runs straight at the bridge. A board nailed to a post reads TOLL in red letters a foot high. To the south-west, a goat path drops over the edge of the gorge.',
  })
  .area('G', {
    id: 'toll_gate',
    name: 'Toll gate',
    description:
      'A squat stone arch closes the west end of Crookback Bridge, and a striped pole is lowered across the road. Under the arch, three bandits in odd pieces of armour lounge on upturned barrels with cudgels across their knees. A slate by the pole reads: ONE GOLD A HEAD. NO ARGUING.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'toll_gate', 'gone'),
        text: 'A squat stone arch closes the west end of Crookback Bridge, with a striped pole to bar the road. Nobody sits on the three upturned barrels under the arch. A slate by the pole reads: ONE GOLD A HEAD. NO ARGUING.',
      },
    ],
    referee_notes:
      'The collectors would rather take a bribe than fight. Once Mag Corrie is beaten, they give up the next time the party comes to the gate.',
    encounter: monsters([['bandit', 3]], { alignment: 'neutral', stance: 'indifferent', party_aware: true }),
  })
  .area('K', {
    id: 'kennel',
    name: 'Kennel',
    description:
      'Straw, gnawed bones, and the rank smell of animals. A lean grey wolf, bought as a cub from a trapper and kept hungry ever since, rises out of the straw with its hackles up.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'kennel', 'gone'),
        text: 'Straw, gnawed bones, and the rank smell of animals.',
      },
    ],
    referee_notes: 'The wolf is starved. Meat thrown to it holds its attention for as long as it eats.',
    encounter: monsters([['normal_wolf', 1]], { stance: 'attacks' }),
  })
  .area('B', {
    id: 'bunkroom',
    name: 'Bunkroom',
    description:
      'Six bunks, two of them full of snoring bandits. Boots, dice, and empty wine jugs cover the floor, and a battered sea chest sits under the window.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'bunkroom', 'gone'),
        text: 'Six bunks, all of them empty. Boots, dice, and empty wine jugs cover the floor, and a battered sea chest sits under the window.',
      },
    ],
    encounter: monsters([['bandit', 2]], { party_aware: true }),
    features: [
      {
        id: 'sea_chest',
        kind: 'treasure_cache',
        referee_notes: "The coins are the bandits' pooled winnings from a month of dice.",
        description:
          'The battered sea chest under the window has a lid ringed with cup marks and nicked by knives.',
        coins: { sp: 180, cp: 300 },
        item_ids: ['crossbow', 'crossbow_bolts'],
      },
    ],
  })
  .area('T', {
    id: 'counting_room',
    name: 'Counting room',
    description:
      'A cramped office inside the toll tower, lit by a smoking lamp. Ledgers record every toll in a neat hand. A wizened man in an ink-stained robe sits behind the desk, and a bandit with a crossbow stands at his shoulder. Beside the desk is a square trapdoor with a rope handle, and a ladder climbs to the room above.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'counting_room', 'gone'),
        text: 'A cramped office inside the toll tower, lit by a smoking lamp. Ledgers record every toll in a neat hand. The chair behind the desk is empty. Beside the desk is a square trapdoor with a rope handle, and a ladder climbs to the room above.',
      },
      {
        condition: flagEquals('bridge.clerk', 'beaten'),
        text: 'A cramped office inside the toll tower, lit by a smoking lamp. Ledgers record every toll in a neat hand. The chair behind the desk is empty. A bandit with a crossbow stands by the chair. Beside the desk is a square trapdoor with a rope handle, and a ladder climbs to the room above.',
      },
    ],
    referee_notes:
      "The clerk, Ambrose Tew, is a hedge-wizard. The ledgers name every traveller who paid, and one entry, three weeks old, reads: Aske, miller, refused. Cart in river, box to the captain. The trapdoor drops to the ledge under the arch, and the ladder climbs to the captain's loft. If the party buys him, the bandit goes along with the deal. End the encounter, clear the room, and add Ambrose Tew to the party. The players see him as a normal human while you control him.",
    encounter: monsters(
      [
        ['toll_clerk', 1],
        ['bandit', 1],
      ],
      {
        stance: 'indifferent',
        description:
          'The clerk does not look up from his column of figures. The bandit at his shoulder watches your hands.',
        description_when: [
          {
            condition: flagEquals('bridge.clerk', 'beaten'),
            text: 'The bandit watches your hands.',
          },
        ],
      },
    ),
    features: [
      {
        id: 'toll_strongbox',
        kind: 'treasure_cache',
        referee_notes: "The coins are the week's tolls.",
        description: 'A strongbox is bolted to the floor under the desk, its lid worn bright by daily use.',
        coins: { gp: 90, sp: 240 },
        trap: trap({ kind: 'treasure', trigger: 'open', damage_dice: '1d4', save: save('death') }),
      },
      {
        id: 'open_ledger',
        kind: 'custom',
        description: 'A ledger lies open on the desk, beside a brass tray worn bright by coins.',
        uses: [
          featureUse({
            id: 'read_ledger',
            label: 'Read the open ledger',
            narrative: {
              success:
                'Each line gives a date, a name, a trade, and one gold. Three weeks back, one line runs longer: "Aske, miller, refused. Cart in river, box to the captain."',
            },
          }),
          featureUse({
            id: 'pay_clerk',
            label: 'Pay the clerk to talk',
            price: { value_cp: 1000 },
            // `keyed_group` reads the room and not one monster, so the flag says when the clerk himself is gone.
            shown_when: [
              keyedGroup(DUNGEON, 1, 'counting_room', 'calm'),
              flagEquals('bridge.captain', 'beaten', { negate: true }),
              flagEquals('bridge.clerk', 'beaten', { negate: true }),
            ],
            narrative: {
              success:
                'The clerk counts the coins into his tray before he says a word. "Up the ladder. Her bodyguard will not stop while he can stand. If she offers you terms, she is lying."',
            },
          }),
        ],
      },
    ],
  })
  .area('U', {
    id: 'captains_loft',
    name: "Captain's loft",
    description:
      'The top room of the toll tower, with arrow slits on four sides and a view down the whole gorge. Mag Corrie, who calls herself captain of the bridge, wears a mail shirt even in bed and has furnished it with a stolen carpet and a curtained bed. Her bodyguard, a huge bare-chested man with a meat cleaver, never leaves her side.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'captains_loft', 'gone'),
        text: 'The top room of the toll tower, with arrow slits on four sides and a view down the whole gorge. Mag Corrie, who called herself captain of the bridge, furnished it with a stolen carpet and a curtained bed.',
      },
      {
        condition: flagEquals('bridge.captain', 'beaten'),
        text: 'The top room of the toll tower, with arrow slits on four sides and a view down the whole gorge. Mag Corrie, who called herself captain of the bridge, furnished it with a stolen carpet and a curtained bed. Her bodyguard, a huge bare-chested man with a meat cleaver, is still here.',
      },
      {
        condition: flagEquals('bridge.bodyguard', 'beaten'),
        text: 'The top room of the toll tower, with arrow slits on four sides and a view down the whole gorge. Mag Corrie, who calls herself captain of the bridge, wears a mail shirt even in bed and has furnished it with a stolen carpet and a curtained bed.',
      },
    ],
    referee_notes:
      "Mag Corrie bargains for her life once she is hurt, and she lies about where the tolls are. Her bodyguard fights until he drops. Miller Aske's strongbox is in her chest, still locked.",
    encounter: monsters(
      [
        ['mag_corrie', 1],
        ['mags_bodyguard', 1],
      ],
      {},
    ),
    features: [
      {
        id: 'captains_chest',
        kind: 'treasure_cache',
        referee_notes:
          "The coins are Mag Corrie's share of the tolls. The small iron box has a miller's mark on the lid.",
        description: 'A brass-cornered chest stands on the stolen carpet at the foot of the curtained bed.',
        coins: { gp: 220 },
        item_ids: ['millers_strongbox'],
        magic_item_ids: ['sword_plus_1'],
        valuables: [valuable('jewellery', 'Silver brooch', 120)],
      },
    ],
  })
  .area('E', {
    id: 'east_gatehouse',
    name: 'East gatehouse',
    description:
      'The east end of the bridge is closed by a rusted portcullis, worked from this room by a great winch. A bandit dozes by the winch with a crossbow across his knees.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'east_gatehouse', 'gone'),
        text: 'A great winch in this room works the rusted portcullis at the east end of the bridge. The portcullis stands raised.',
      },
      {
        condition: flagEquals('bridge.portcullis', 'raised'),
        text: 'A great winch in this room works the rusted portcullis at the east end of the bridge. The portcullis stands raised. The bandit on watch was dozing by the winch with a crossbow across his knees.',
      },
    ],
    referee_notes:
      'Walking into this room raises and unlocks the east portcullis at once, whatever becomes of the bandit at the winch.',
    encounter: monsters([['bandit', 1]], { party_aware: true }),
  })
  .area('F', {
    id: 'far_road',
    name: 'The far road',
    description:
      'Beyond the east gate, the Kingsway runs on toward Staddon and the lowlands. A cart with a broken axle stands at the roadside, long since emptied. The party can leave the bridge only by its west end, even on the way to Staddon.',
  })
  .area('L', {
    id: 'ledge',
    name: 'Ledge under the arch',
    description:
      'A narrow stone ledge runs along the inside of the arch, slick with spray. A few feet below, the river runs fast and white.',
    referee_notes:
      'Stepping off the ledge into the river sweeps the whole party downstream to the shingle beach, and a turn passes. The passage at the west end of the ledge leads into the Pier.',
  })
  .area('V', {
    id: 'river',
    name: 'The river',
    description: 'Fast, cold water, white over the rocks, and much deeper than it looked.',
  })
  .area('X', {
    id: 'shingle_beach',
    name: 'Shingle beach',
    description:
      'A beach of grey stones under the west end of the gorge, strewn with driftwood and with what is left of travellers who would not pay. A goat path climbs the cliff to the road above. Something pale and many-legged sits very still among the rocks.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'shingle_beach', 'gone'),
        text: 'A beach of grey stones under the west end of the gorge, strewn with driftwood and with what is left of travellers who would not pay. A goat path climbs the cliff to the road above.',
      },
    ],
    encounter: monsters([['crab_spider', 1]]),
    features: [
      {
        id: 'drowned_pack',
        kind: 'treasure_cache',
        description: "A drowned pedlar's pack, wedged between two rocks.",
        coins: { gp: 30 },
        item_ids: ['lantern', 'oil_flask', 'oil_flask'],
      },
    ],
  });

pier
  .area('P', {
    id: 'pier_undercroft',
    name: 'Pier undercroft',
    description:
      'A dark chamber inside the central pier of the bridge, reached by an iron ladder from the deck. The river roars somewhere below. Bats hang in the vault, and their droppings make the floor treacherous.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 2, 'pier_undercroft', 'gone'),
        text: 'A dark chamber inside the central pier of the bridge, reached by an iron ladder from the deck. The river roars somewhere below. Bat droppings make the floor treacherous.',
      },
    ],
    referee_notes:
      "Three ways lead out: the iron ladder up to the roadway, the passage in the east wall to the ledge under the arch, and a secret door in the west wall to the smugglers' hole.",
    encounter: monsters([['giant_bat', 2]], { party_aware: true }),
  })
  .area('S', {
    id: 'smugglers_hole',
    name: "Smugglers' hole",
    description:
      'A dry niche cut into the pier behind a false wall of fitted stone. One of the bandits has been keeping things here that he did not want to share with the rest of the band.',
    referee_notes:
      "The bundle is one bandit's private savings, hidden from the rest of the band, and he set the crossbow behind it himself.",
    features: [
      {
        id: 'hidden_bundle',
        kind: 'treasure_cache',
        referee_notes:
          'A small crossbow is fixed behind the bundle and aimed outward. Opening the bundle fires it.',
        description:
          'An oilcloth bundle sits on the shelf, tied with wire that runs back into a crack in the stone.',
        description_emptied: 'The oilcloth lies open and empty on the shelf.',
        coins: { gp: 75 },
        valuables: [valuable('gem', 'Piece of amber', 100)],
        magic_item_ids: ['potion_of_healing'],
        trap: trap({
          kind: 'treasure',
          trigger: 'open',
          sprung_text:
            'The wire pulls taut, a bowstring snaps behind the bundle, and iron hisses out of the crack.',
          found_text:
            'The wire runs back to a small crossbow wedged in the crack and aimed at whoever opens the bundle.',
          damage_dice: '1d3',
          volley_dice: '1d4',
        }),
      },
    ],
  });

level
  .join('R', 'G')
  .door([4, 4], 'south')
  .door([4, 7], 'south')
  .door([4, 6], 'east')
  .door([12, 4], 'south')
  .door([19, 6], 'east', { starts_open: true })
  .door([22, 6], 'east', { locked: true })
  .join('L', 'V')
  .transition({
    kind: 'stairs_up',
    position: [12, 4],
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [21, 1],
    to_facing: 'south',
  })
  .transition({
    kind: 'stairs_down',
    position: [21, 1],
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [12, 4],
    to_facing: 'south',
  })
  .transition({
    kind: 'trapdoor',
    position: [14, 3],
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [14, 10],
    to_facing: 'west',
  })
  .transition({
    kind: 'stairs_down',
    position: [11, 7],
    to_dungeon_id: DUNGEON,
    to_level_number: 2,
    to_position: [3, 0],
    to_facing: 'south',
  })
  .transition({
    kind: 'passage',
    position: [13, 10],
    side: 'west',
    to_dungeon_id: DUNGEON,
    to_level_number: 2,
    to_position: [4, 1],
    to_facing: 'west',
  })
  .transition({
    kind: 'stairs_down',
    position: [0, 7],
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [1, 11],
    to_facing: 'east',
  })
  .transition({
    kind: 'stairs_up',
    position: [1, 11],
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [0, 7],
    to_facing: 'east',
  });

pier
  .door([1, 2], 'east', { kind: 'secret' })
  .transition({
    kind: 'stairs_up',
    position: [3, 0],
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [11, 7],
    to_facing: 'north',
  })
  .transition({
    kind: 'passage',
    position: [4, 1],
    side: 'east',
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [13, 10],
    to_facing: 'east',
  });

// Rolled on 2d6, so the bandits on their rounds, in the middle of the table, come most often.
const deckTable = wanderingTable(
  'bridge_deck',
  'The Deck',
  1,
  [
    [2, 2, 'Crab spider', 'crab_spider', 1],
    [3, 3, 'Rock baboons', 'rock_baboon', '1d4'],
    [4, 5, 'Wolves', 'normal_wolf', '1d2'],
    [6, 8, 'Bandits on their rounds', 'bandit', '1d4'],
    [9, 10, 'Travellers waiting to cross', 'trader', '1d4'],
    [11, 12, 'Giant bats', 'giant_bat', '1d3'],
  ],
  { dice: '2d6' },
);

// The bats that roost in the pier are its likeliest visitors.
const pierTable = wanderingTable(
  'bridge_pier',
  'The Pier',
  2,
  [
    [1, 4, 'Giant bats', 'giant_bat', '1d3'],
    [5, 5, 'Crab spider', 'crab_spider', 1],
    [6, 6, 'A bandit checking his hoard', 'bandit', 1],
  ],
  { dice: '1d6' },
);

const clause = (pattern, conditions = []) => ({ pattern, conditions });
const areaEntered = (area_id) => ({
  pattern_type: 'area_entered',
  dungeon_id: DUNGEON,
  level_number: 1,
  area_id,
});

const payload = {
  name: 'The Toll at Crookback Bridge',
  author:
    'Produced by Slophaus Games, with the assistance of AI: Claude Fable 5.2, Claude Opus 5.6, and Astra 6.3.',
  document_version: '1.1',
  description:
    'Bandits have taken the toll tower on Crookback Bridge, and they charge whatever they like to cross the gorge.',
  hooks: [
    'Reeve Odo Pell of Wethercote wants the bandits off the bridge and the east portcullis raised, so the carts can run again. He pays whoever brings him word that it is done.',
    'Miller Aske refused to pay the toll. The bandits took his strongbox and threw his cart into the river, and he wants the box back.',
    'Armed men lie in the heather below the Gibbet, and wolves follow them for what they leave. Shepherds go round by the open fell to the north.',
  ],
  party: { min_level: 1, max_level: 2, min_size: 4, max_size: 6 },
  referee_sections: [
    section(
      'background',
      '',
      "Crookback Bridge carries the Kingsway over the gorge between Wethercote and the lowland towns, and every cart of wool from the hill farms crosses it. The old toll keeper died in the autumn with no heir, and the tower stood empty. Three weeks ago Mag Corrie's band moved in, lowered the east portcullis, and began charging whatever they liked. No cart has come up from the lowlands since.",
    ),
    section(
      'running',
      'Running the bridge',
      prose(
        "Let the players learn about the captain's loft from the ledgers in the counting room or from a captured bandit, so that they can plan the hardest fight.",
        "The adventure ends when the party returns to Wethercote with Mag Corrie beaten and the east portcullis up. If the party returns sooner, the quest stays open and the party can set out again. For the miller's reward, the party must take the strongbox from Mag's chest before that last trip home.",
        "A visit to Staddon ends the expedition and earns the party its experience, but not the reeve's reward. He pays in Wethercote.",
      ),
    ),
    section(
      'approach',
      'The Kingsway',
      prose(
        'The bridge is four hexes east of Wethercote by road. Staddon lies one hex farther on. A party in leather or no armour can reach the bridge in a day. Allow a night in camp if anyone wears chainmail or plate. A forced march can get the party to the bridge in a day but costs a day of rest afterwards. Each member needs food for each day out. The party needs a waterskin. Both towns sell food and waterskins.',
        "Three of Mag Corrie's bandits lie in wait at the Gibbet, with two wolves behind them. They attack the first time the party comes to that hex, unless Mag is already beaten. The detour over the fell in 0402 takes longer, and the party may lose its way.",
        'The bandits stop carts at the bridge. Travellers on foot cross by the narrow walk outside the parapet, so the party can follow the Kingsway to Staddon without passing through the toll gate.',
        'Use two tables for wandering monsters. Check once a day on the toll road (the Gibbet and bridge hexes). The chance of an encounter is 4-in-6. Elsewhere it depends on the terrain. Once Mag is beaten, her bandits leave the road. Wolves and pedlars still use it.',
      ),
    ),
    section(
      'aftermath',
      '',
      "With the bridge open, the carts at Staddon cross within two days, and prices in Wethercote fall within the week. If Mag Corrie escapes, she turns up with a new band at another crossing by the spring. If the party spares the clerk, he offers to keep the reeve's tolls honestly. He does, for a while.",
    ),
  ],
  roster: [
    npc(
      'mag-corrie',
      'Mag Corrie',
      "Captain of the bridge, by her own say. A former caravan guard who learned that a bridge pays better than a wagon. Clever and proud. Hurt, she offers the week's tolls for her life, then lies about where they are. She means to hold the bridge through the winter and leave rich in the spring.",
    ),
    npc(
      'mags-bodyguard',
      "Mag's bodyguard",
      'A huge, silent man who fights in a rage and never leaves her side. He takes orders from nobody else, and if she dies he fights on until he falls.',
    ),
    npc(
      'toll-clerk',
      'Ambrose Tew',
      prose(
        "The toll clerk. A wizened hedge-wizard who keeps the band's books and passes for a harmless clerk. He joined Mag for the money, and he would change sides for more. His price is 50 gp, or the strongbox under his desk. For that he goes with the party until Mag is beaten. He stays at the back, and he hides that he can cast until he has to.",
        [
          'What he knows:',
          'The strongbox under his desk is trapped.',
          "Miller Aske's box is in the captain's chest, still locked.",
          'Mag lies when she bargains, and her bodyguard fights until he drops.',
        ],
      ),
    ),
    npc(
      'odo-pell',
      'Reeve Odo Pell',
      'Runs Wethercote. He wants the carts running before the winter fair, and he pays the party out of his own purse.',
    ),
    npc(
      'miller-aske',
      'Miller Aske',
      'Refused the toll and lost his cart to the river and his strongbox to the bandits. The box holds his savings and the deeds to his mill. He wants it back unopened, and he pays the finder as he promised.',
    ),
    npc(
      'wilf-garth',
      'Wilf Garth',
      'For hire to carry a lantern. A carter, out of work since the bandits took the bridge. Loud, cheerful, and sure of everything. He asks for more pay than most and no share of the treasure, because he doubts there is any. He has crossed the bridge for twenty years, and he knows that the iron ladder on the deck goes down inside the pier.',
    ),
    npc(
      'hester-lorne',
      'Hester Lorne',
      'For hire as a cleric. She tends the wayside shrine of the Shepherd, and her share of any treasure goes to it. Mild, until someone mentions Mag Corrie. She climbed down to the beach to bury a traveller, and ran when something pale with too many legs moved among the rocks.',
    ),
    faction(
      'corries-band',
      "Mag Corrie's band",
      "Caravan guards out of work and drovers' sons who followed Mag to the bridge for an easy living. They are lazy and greedy rather than cruel, and they have no stomach for a fight they might lose.",
    ),
  ],
  // Play starts before dawn on a short winter day.
  start_hour: 6,
  // On the map the setting's hours apply. These are the same, so the two never disagree.
  dawn_hour: KINGSWAY.dawn_hour,
  dusk_hour: KINGSWAY.dusk_hour,
  // bxapi requires a town here. A placement ignores `travel_turns`, and so does the party once it has a map.
  town: { ...WETHERCOTE, travel_turns: { [DUNGEON]: 1 } },
  setting: KINGSWAY,
  placement: {
    town: 'wethercote',
    // The road on the starting map leads there, and the party sees the bridge when it arrives.
    dungeons: { [DUNGEON]: { at: CROOKBACK.at, charted: false } },
    // The towns and the wandering tables of the map read these.
    flags: {
      'bridge.captain': 'bridge.captain',
      'bridge.portcullis': 'bridge.portcullis',
      'ram.marks': 'ram.marks',
    },
    // The party can learn the wool thieves' waymarks in The Second Ram.
    guided_when: [flagEquals('ram.marks', 'copied')],
  },
  characters: [
    // The toll clerk, if the party buys him. No trigger adds him, because only the referee knows when the deal is made.
    character({
      id: 'ambrose-tew',
      name: 'Ambrose Tew',
      class_id: 'magic_user',
      alignment: 'neutral',
      item_ids: ['dagger'],
      xp_share_pct: 50,
      appears_as: 'normal_human',
    }),
  ],
  dungeons: [
    {
      id: DUNGEON,
      name: CROOKBACK.name,
      description: `${CROOKBACK.description} A squat toll tower stands in the middle of the span, and a gatehouse closes each end.`,
      referee_notes: prose(
        'The bridge has two levels. The Deck is open to the sky: the roadway over the bridge, its towers, the road at each end, the ledge under the arch, the river, and the shingle beach. The Pier is the dark inside of the central pier. The iron ladder from the roadway joins them, and so does the passage from the ledge under the arch.',
        "Mag Corrie's band holds five posts: the toll gate at the west end, the bunkroom beside it, the counting room in the toll tower, the captain's loft above it, and the east gatehouse. The wolf in the kennel is theirs too.",
        "Each post fights alone, and none goes to another's help. That is the party's best chance.",
      ),
      levels: [
        level.build({
          light: 'open_sky',
          entrance: [1, 6],
          name: 'The Deck',
          description:
            'Wind funnels down the gorge, cold and wet with spray, and the roar of the river below fills the air.',
          referee_notes: prose(
            [
              'What every place on this level shares:',
              'Light: daylight reaches the gorge from dawn at seven to dusk at four. The party can arrive at any hour and needs its own light from dusk to dawn.',
              'The roadway: cobbled, wide enough for one cart, and walled by a waist-high parapet.',
              'Doors: heavy oak. The east portcullis is down and locked.',
              'The river: fast and deep. If the party goes into it from the ledge, the whole party is swept downstream to the shingle beach.',
            ],
            'The goat path from the Kingsway is the only way down to the shingle beach on foot, and the bandits never use it.',
          ),
          wandering: { chance_in_six: 1, interval_turns: 2, table: deckTable },
          guidance:
            'Play the bandits as lazy and greedy rather than cruel. Reveal that the clerk is a hedge-wizard only when he casts a spell. Mag is clever and proud. She lies when she bargains for her life.',
        }),
        pier.build({
          light: 'dark',
          name: 'The Pier',
          description: 'Inside the pier the air is cold and still, and the stone sweats.',
          referee_notes:
            'The pier is solid stone and no sky reaches it, so the party needs its own light at every hour.',
          wandering: { chance_in_six: 1, interval_turns: 2, table: pierTable },
          guidance:
            'Make the pier feel close and loud: the river roars under the floor, and every sound echoes.',
        }),
      ],
    },
  ],
  monsters: [
    named('veteran_2', {
      id: 'mag_corrie',
      name: 'Mag Corrie',
      display_name: 'Mag Corrie',
      display_name_plural: 'Mag Corries',
      family_id: 'veteran',
      player_intro: 'A hard-faced woman in a mail shirt, with a shield on her arm.',
      // A mail shirt and a shield, not the plate armour of the template.
      changes: { ac: 4, ac_ascending: 15 },
    }),
    named('berserker', {
      id: 'mags_bodyguard',
      name: "Mag Corrie's bodyguard",
      display_name: "Mag's bodyguard",
      display_name_plural: "Mag's bodyguards",
      family_id: 'berserker',
      player_intro: 'A huge, bare-chested man with a meat cleaver.',
    }),
    // The toll clerk looks like a harmless bookkeeper. His family is normal_human so that the encounter
    // panel doesn't reveal that he casts spells.
    named('medium', {
      id: 'toll_clerk',
      name: 'Toll clerk',
      display_name: 'ink-stained clerk',
      display_name_plural: 'ink-stained clerks',
      family_id: 'normal_human',
      player_intro: 'A wizened little man in an ink-stained robe, with a pen behind his ear.',
    }),
  ],
  items: [
    {
      item_type: 'gear',
      id: 'millers_strongbox',
      name: "Miller Aske's strongbox",
      cost_gp: 0,
      lot_size: 1,
      capacity_coins: null,
      combat: null,
      params: {},
      overrides_applied: [],
    },
  ],
  spells: [],
  triggers: [
    // The first group starts far enough away for a fight by range, and the second far enough behind it to come onto the
    // field later. Nobody is left to lie in wait once Mag Corrie is beaten.
    {
      id: 'gibbet_watch',
      when: { pattern_type: 'hex_entered', at: '0403' },
      conditions: [flagEquals('bridge.captain', 'beaten', { negate: true })],
      repeatable: false,
      consequences: [
        {
          command_type: 'spawn_monsters',
          source: null,
          template_id: 'bandit',
          count_fixed: 3,
          distance_feet: 300,
          stance: 'attacks',
        },
        {
          command_type: 'spawn_monsters',
          source: null,
          template_id: 'normal_wolf',
          count_fixed: 2,
          distance_feet: 520,
          stance: 'attacks',
        },
      ],
      narrative: narrative({
        fired: 'Three bandits attack from the heather at the Gibbet, with two wolves behind them.',
        journal:
          'The heather below the Gibbet shakes. Three men run out, weapons in hand. Far behind them, two wolves rise and follow.',
      }),
    },
    {
      id: 'pay_the_toll',
      when: areaEntered('toll_gate'),
      conditions: [],
      repeatable: false,
      consequences: [
        { command_type: 'remove_coins', source: null, character_id: '@party', coins: coins({ gp: 1 }) },
      ],
      narrative: narrative({
        fired:
          'Each member who has a gold piece loses one to the toll collectors. Members with no gold keep their purses.',
        journal:
          'Hands dart into your purses as you duck under the arch. "One gold a head," says the largest bandit, grinning. "Paid in full. Now, are you crossing or are you staying?"',
      }),
    },
    {
      id: 'portcullis_rises',
      when: areaEntered('east_gatehouse'),
      conditions: [],
      repeatable: false,
      consequences: [
        {
          command_type: 'set_door_state',
          source: null,
          dungeon_id: DUNGEON,
          level_number: 1,
          x: 22,
          y: 6,
          direction: 'east',
          open: true,
          wedged: null,
          discovered: null,
          unlocked: true,
        },
        { command_type: 'set_flag', source: null, key: 'bridge.portcullis', value: 'raised' },
      ],
      narrative: narrative({
        fired: 'The portcullis is up. It stays up unless the referee lowers it.',
        journal:
          'Someone kicks the winch pawl loose. The great wheel spins, chains rattle up through the floor, and the east portcullis rises with a shriek of rust.',
      }),
    },
    {
      id: 'swept_away',
      when: areaEntered('river'),
      conditions: [],
      repeatable: true,
      consequences: [
        { command_type: 'advance_time', source: null, n: 1, unit: 'turn' },
        {
          command_type: 'place_party',
          source: null,
          location: {
            kind: 'dungeon',
            dungeon_id: DUNGEON,
            level_number: 1,
            position: [3, 12],
            facing: 'north',
          },
        },
      ],
      narrative: narrative({
        fired: 'The river takes the party downstream to the shingle beach. A turn passes.',
        journal:
          'The current snatches you off your feet and rolls you over and over through the white water. Battered and half drowned, you wash up on a beach of grey stones below the west end of the gorge.',
      }),
    },
    {
      id: 'mag_falls',
      when: { pattern_type: 'monster_defeated', template_id: 'mag_corrie' },
      conditions: [],
      repeatable: false,
      consequences: [{ command_type: 'set_flag', source: null, key: 'bridge.captain', value: 'beaten' }],
      narrative: narrative({
        fired: 'Mag Corrie is beaten. Any bandit who meets the party from now on checks morale at once.',
        journal: 'Mag Corrie is beaten, and word of it runs along the bridge faster than you can walk.',
      }),
    },
    // Nobody can pay the clerk once he is slain or has fled, even while his bandit is left and calm. It has no text,
    // because there is nothing to tell the players.
    {
      id: 'clerk_falls',
      when: { pattern_type: 'monster_defeated', template_id: 'toll_clerk' },
      conditions: [],
      repeatable: false,
      consequences: [{ command_type: 'set_flag', source: null, key: 'bridge.clerk', value: 'beaten' }],
      narrative: narrative(),
    },
    // The loft's text reads this flag when Mag is left without her bodyguard. It has no text of its own either.
    {
      id: 'bodyguard_falls',
      when: { pattern_type: 'monster_defeated', template_id: 'mags_bodyguard' },
      conditions: [],
      repeatable: false,
      consequences: [{ command_type: 'set_flag', source: null, key: 'bridge.bodyguard', value: 'beaten' }],
      narrative: narrative(),
    },
    {
      id: 'gate_surrenders',
      when: areaEntered('toll_gate'),
      // Collectors who are dead or gone can't throw down their cudgels.
      conditions: [flagEquals('bridge.captain', 'beaten'), keyedGroup(DUNGEON, 1, 'toll_gate', 'present')],
      repeatable: false,
      consequences: [
        { command_type: 'end_encounter', source: null, outcome: 'parley', resolve_area: true },
        // Collectors who parted calmly from the party open no encounter, so there is none to end.
        {
          command_type: 'resolve_area',
          source: null,
          dungeon_id: DUNGEON,
          level_number: 1,
          area_id: 'toll_gate',
        },
      ],
      narrative: narrative({
        fired:
          'The toll collectors give up without a fight. Their encounter ends and the gate is clear for good.',
        journal:
          'The toll collectors have heard about their captain. They throw down their cudgels, lift the pole for you, and run for the trees.',
      }),
    },
  ],
  quests: [
    {
      id: 'open_the_kingsway',
      name: 'Open the Kingsway',
      activation: null,
      objectives: [
        {
          id: 'beat_mag_corrie',
          name: 'Beat Mag Corrie',
          when: clause({ pattern_type: 'monster_defeated', template_id: 'mag_corrie' }),
          hidden: false,
          reveal_when: null,
          narrative: narrative({
            progress:
              'Mag Corrie has lost the tower. Reeve Pell wants word in Wethercote once the east gate is open.',
          }),
        },
        {
          id: 'raise_portcullis',
          name: 'Raise the east portcullis',
          when: clause({ pattern_type: 'flag_set', key: 'bridge.portcullis', value: 'raised' }),
          hidden: false,
          reveal_when: null,
          narrative: narrative({
            progress:
              'The east portcullis stands open. Reeve Pell wants word in Wethercote once Mag Corrie is beaten.',
          }),
        },
        {
          id: 'bring_word_home',
          name: 'Bring word to Wethercote',
          // With no `town_id`, the pattern matches the home town alone.
          when: clause({ pattern_type: 'town_entered' }, [
            flagEquals('bridge.captain', 'beaten'),
            flagEquals('bridge.portcullis', 'raised'),
          ]),
          hidden: false,
          reveal_when: null,
          narrative: narrative({
            progress: 'The news goes round the market before the party gets its packs off.',
          }),
        },
      ],
      rewards: [
        { command_type: 'grant_coins', source: null, character_id: '@party', coins: coins({ gp: 25 }) },
        { command_type: 'award_xp', source: null, character_id: '@party', amount: 150 },
      ],
      completion: 'all',
      concludes_adventure: true,
      // The last objective completes in Wethercote, so the party wins there.
      wins_on: 'completion',
      narrative: narrative({
        offer:
          'Crookback Bridge lies on the Kingsway in the hex beyond the Gibbet. Reeve Odo Pell wants the bandit captain Mag Corrie beaten and the east portcullis raised so the carts can cross. He wants word brought home to Wethercote. The trip there and back takes more than a day. The party needs food and a waterskin.',
        completion:
          "Reeve Pell pays the party out of his own purse. The Drover's Rest stays open all night. Two days later the first carts from Staddon come down the Kingsway with their bells ringing.",
      }),
    },
    {
      id: 'millers_strongbox',
      name: "Miller Aske's strongbox",
      activation: null,
      objectives: [
        {
          id: 'find_strongbox',
          name: 'Find the strongbox',
          when: clause({ pattern_type: 'item_acquired', item_id: 'millers_strongbox' }),
          hidden: false,
          reveal_when: null,
          narrative: narrative({ progress: "The miller's mark is on the lid, and the box is still locked." }),
        },
      ],
      rewards: [
        { command_type: 'grant_coins', source: null, character_id: '@first', coins: coins({ gp: 50 }) },
        { command_type: 'award_xp', source: null, character_id: '@party', amount: 50 },
      ],
      completion: 'any',
      concludes_adventure: false,
      narrative: narrative({
        offer:
          'Miller Aske offers 50 gp to whoever finds his stolen strongbox. He says the money is under the strap.',
        completion:
          "Tucked into the strap of the strongbox is a note in the miller's hand: FOR THE FINDER. It is wrapped around fifty gold pieces.",
      }),
    },
  ],
};

export const file = 'the-toll-bridge.json';
export const document = envelope(payload);
