import {
  LevelBuilder,
  coins,
  envelope,
  faction,
  feature,
  featureUse,
  flagEquals,
  gate,
  keyedGroup,
  monsters,
  narrative,
  npc,
  prose,
  section,
  wanderingTable,
} from '../tools/lib.mjs';
import { KINGSWAY, STADDON } from './kingsway.mjs';

const DUNGEON = 'wool_house';
const level = new LevelBuilder({
  dungeonId: DUNGEON,
  number: 1,
  mask: `
###TTTGGG###
###TTTGGG###
###BBBCCC###
###BBBCCC###
EEEHHHSSSPPP
EEEHHHSSSPPP
###AAA###PPP
###AAA###VVV
###KKK###VVV
###KKK######
`,
});

const ordersRead = flagEquals('ram.orders', 'read');
const unbarred = flagEquals('ram.door', 'free');
const sunk = flagEquals('ram.press', 'sunk');
const paid = flagEquals('ram.chest', 'empty');
const muffled = flagEquals('ram.gong', 'muffled');
const magBeaten = flagEquals('bridge.captain', 'beaten');
const marks = flagEquals('ram.marks', 'copied');
const unless = (condition) => ({ ...condition, negate: true });
const gone = (area) => keyedGroup(DUNGEON, 1, area, 'gone');

level
  .open([2, 5], 'east')
  .open([4, 5], 'south')
  .door([4, 7], 'south')
  .open([5, 4], 'east')
  .door([8, 5], 'east', {
    requires: gate(unbarred, {
      refusal: 'An iron bar runs through the door. A chain leads back to the office south of the wool hall.',
      success: 'The iron bar hangs clear of the door.',
      guidance: 'The chain runs overhead all the way to the office.',
    }),
  })
  .door([10, 6], 'south')
  .open([4, 4], 'north')
  .door([4, 2], 'north')
  .open([5, 1], 'east')
  .open([7, 2], 'north')
  .door([7, 4], 'north');

level
  .area('E', {
    id: 'loading_bay',
    name: 'Loading bay',
    description:
      'Two cart ruts run in under the hill. Scraps of wool cling to the holly on either side. Over the arch to the east someone has nailed a lead seal as big as a penny. The ram on it has two whole horns.',
    referee_notes:
      "The cart track ends here. The thieves roll the packs east to the wool hall. A strip of white fleece caught high up in the arch marks the height of an ogre's shoulder.",
  })
  .area('H', {
    id: 'wool_hall',
    name: 'Wool hall',
    description:
      'A row of fleeces hangs from the rafters. A chain runs from the office to the south, across the hall and east to an iron door beyond the scales. A strip of red wool hangs in the north arch.',
    referee_notes:
      'The red wool marks the way to the gong. The party can reach it through the watch room or the cellar. Neither lies on the way to the press.',
    features: [
      {
        id: 'orders',
        kind: 'custom',
        description: 'A scrap of hide hangs on a hook among the fleeces. Someone has written on it in tar.',
        referee_notes:
          'The pay chest stands beside the press. All three ogres come when the gong sounds unless Mag Corrie has lost the bridge.',
        use: featureUse({
          id: 'read',
          label: 'Read the orders',
          shown_when: [unless(ordersRead)],
        }),
      },
    ],
  })
  .area('A', {
    id: 'office',
    name: "Packer's office",
    description:
      "A slate desk stands under a row of hooks. Each hook has a carter's name above it and a twist of wool below. Someone has chalked SAMPLES on the south door.",
    referee_notes:
      'The south door opens into the sample room. The marks on the board show how the thieves find their way off the road, even in a fog.',
    features: [
      {
        id: 'chain',
        kind: 'custom',
        description: 'The chain from the press door ends here in a loop with a long handle through it.',
        description_when: [
          { condition: unbarred, text: 'The handle sits fast in its notch. The chain is taut.' },
        ],
        referee_notes: 'One pull lifts the bar on the door east of the scales. The handle locks in place.',
        use: featureUse({ id: 'lift', label: 'Lift the bar', turns: 1, shown_when: [unless(unbarred)] }),
      },
      {
        id: 'board',
        kind: 'custom',
        description:
          'A board shows the roads and sheep tracks of the Kingsway. Beside each fork is a drawing of a cut in a tree or a pile of stones.',
        referee_notes:
          'Once the party copies the marks it can travel off the road in either adventure without losing its way.',
        use: featureUse({ id: 'copy', label: 'Copy the marks', turns: 1, shown_when: [unless(marks)] }),
      },
    ],
  })
  .area('K', {
    id: 'samples',
    name: 'Sample room',
    description:
      'Locks of wool hang in bunches from the ceiling, black at one end of the room and white at the other. A tally stick under the finest white wool bears the name of Miller Aske.',
    referee_notes:
      'Aske lets the thieves store wool here. He still thinks the packs belong to the merchants of Staddon.',
    features: [
      {
        id: 'rent',
        kind: 'treasure_cache',
        description: 'A leather purse hangs by its strings from a peg marked RENT.',
        description_emptied: 'An empty purse hangs from the rent peg.',
        referee_notes: 'The packer has put aside 60 gp for the miller.',
        coins: { gp: 60 },
      },
    ],
  })
  .area('S', {
    id: 'scales',
    name: 'Wool scales',
    description:
      "A sling for a whole sack of wool hangs from one arm of a balance. The iron door to the east bears the mark of a ram. Giant rats have gnawed a hole in the foot of the north door. The paw prints in the flour there are as big as a cat's.",
    description_when: [
      {
        condition: gone('cellar'),
        text: 'A sling for a sack of wool hangs from the balance. The iron door to the east bears the mark of a ram. The north door has a ragged hole at the foot.',
      },
    ],
    referee_notes:
      'The north door opens into the cellar. It is the shorter way to the gong. The press stands beyond the east door.',
  })
  .area('B', {
    id: 'benches',
    name: 'Sorting benches',
    description:
      'One of the pine benches has split down the middle. A piece of red wool hangs from the latch of the north door. Through a split board the party can see men in leather armour, swords across their knees.',
    description_when: [
      {
        condition: gone('watch'),
        text: 'The pine benches are dented and split. A piece of red wool hangs from the latch of the north door.',
      },
    ],
    referee_notes:
      'The watch room is north. The men guard the way to the gong. The party can back out south to the hall.',
    features: [
      {
        id: 'basket',
        kind: 'treasure_cache',
        description:
          'A wicker basket under the bench smells of vinegar. A blue glass stopper sticks out of the wool.',
        description_emptied: 'Loose wool spills over the rim of the basket.',
        referee_notes: 'The sorters have a potion of healing for cuts that go to the bone.',
        magic_item_ids: ['potion_of_healing'],
      },
    ],
  })
  .area('T', {
    id: 'watch',
    name: 'Watch room',
    description:
      'Two bandits sit across a trestle table from one another. Both have swords. A red cord runs along the east wall and through the arch.',
    description_when: [
      {
        condition: gone('watch'),
        text: 'Two stools stand at a trestle table. A red cord runs through the east arch.',
      },
    ],
    referee_notes: 'Two bandits watch the sorters through the split door. The arch opens into the gong room.',
    encounter: monsters([['bandit', 2]], { party_aware: true, aware: true }),
    features: [
      {
        id: 'stakes',
        kind: 'treasure_cache',
        description: 'Two clay pots stand on the table beside a pair of dice.',
        description_emptied: 'Both pots lie on their sides among the dice.',
        referee_notes: 'The two bandits play for their wages, 200 sp between them.',
        coins: { sp: 200 },
      },
    ],
  })
  .area('C', {
    id: 'cellar',
    name: 'Flour cellar',
    description:
      'Three giant rats feed on the flour spilling from a split sack. A red cord runs up the wall and through the north arch.',
    description_when: [
      {
        condition: gone('cellar'),
        text: 'Flour spills from a split sack. A red cord runs through the north arch.',
      },
    ],
    referee_notes:
      "Aske's old flour store opens north into the gong room. The rats feed on the last of the flour.",
    encounter: monsters([['giant_rat', 3]], { party_aware: true }),
  })
  .area('G', {
    id: 'gong_room',
    name: 'Gong room',
    description:
      "A pulley hangs from a beam above the gong. Sword cuts scar the west arch to the watch room. A broken shield hangs there. Rat tracks as big as a cat's run south through spilled flour to a gnawed sack.",
    referee_notes:
      'The red cord runs to the lid of the pay chest. The ogres sleep in a hollow outside the vent above the gong.',
    features: [
      {
        id: 'gong',
        kind: 'custom',
        description:
          'A wooden hammer hangs by the cord against a bronze gong. A pad of wool lies on the floor beneath it. Tufts of the same wool stick to the hammer.',
        description_when: [
          { condition: sunk, text: 'The cord has snapped. Its frayed end dangles from the pulley.' },
          { condition: paid, text: 'The cord hangs slack. The pay chest stands open.' },
          { condition: muffled, text: 'The hammer rests against a thick pad of wool.' },
        ],
        referee_notes: 'With the pad in place the hammer makes no sound when the party opens the chest.',
        use: featureUse({
          id: 'pad',
          label: 'Muffle the gong',
          turns: 1,
          shown_when: [unless(muffled), unless(paid), unless(sunk)],
        }),
      },
    ],
  })
  .area('P', {
    id: 'press_room',
    name: 'Press room',
    description:
      'An oak press and a pay chest stand side by side on planks over black water. A brass ram with two horns sits in its jaws. Huge footprints lead to a cleft in the wall.',
    description_when: [
      {
        condition: sunk,
        text: 'The broken ends of the planks jut out over black water. A few shreds of fleece float on the surface.',
      },
    ],
    referee_notes:
      'The chest and the press stand on the same shelf. The pin releases the shelf. A cord on the lid pulls the hammer against the gong. The party can leave by the west door without touching either.',
    features: [
      {
        id: 'pay',
        kind: 'custom',
        shown_when: [unless(sunk)],
        description: 'Opening the chest calls three ogres unless the gong is muffled.',
        description_when: [
          { condition: paid, text: 'The pay chest stands open and empty.' },
          {
            condition: magBeaten,
            text: 'A note on the chest reads "Mag Corrie is beaten. The ogres have left."',
          },
          { condition: muffled, text: 'The gong is muffled. The chest opens quietly.' },
        ],
        referee_notes:
          'The packers pay the ogres from this chest. It holds 160 gp and a collar of linked gold rams worth 600 gp.',
        use: featureUse({ id: 'take', label: 'Empty the chest', shown_when: [unless(paid)] }),
      },
      {
        id: 'pin',
        kind: 'custom',
        shown_when: [unless(sunk)],
        description: 'Pulling the pin sinks the press and chest for good.',
        description_when: [{ condition: paid, text: 'The pin holds up the press and the empty chest.' }],
        referee_notes: 'The shaft reaches an underground stream. Anything that goes down it is lost.',
        use: featureUse({ id: 'pull', label: 'Pull the pin', turns: 1 }),
      },
    ],
  })
  .area('V', {
    id: 'wash_house',
    name: 'Wash house',
    description:
      "A skin of yellow grease covers the water in the tubs. Strips of sacking hang on a drying frame. Only a few stitches of blue thread remain where someone has picked out a carter's name.",
    referee_notes:
      'The thieves wash the old marks out of the wool wrappers here. They miss the coloured threads in the seams.',
  });

const used = (feature_id) => ({
  pattern_type: 'feature_used',
  dungeon_id: DUNGEON,
  level_number: 1,
  feature_id,
});
const setFlag = ({ key, value }) => ({ command_type: 'set_flag', key, value });
const trigger = (id, name, when, consequences, beats, conditions = []) => ({
  id,
  name,
  when,
  conditions,
  consequences,
  repeatable: false,
  narrative: narrative(beats),
});
const objective = (id, name, pattern, beats, conditions = []) => ({
  id,
  name,
  when: { pattern, conditions },
  hidden: false,
  reveal_when: null,
  narrative: narrative(beats),
});

const wandering = wanderingTable(
  'wool_house',
  'The wool stores',
  1,
  [
    [1, 3, 'Giant rats in the sacking', 'giant_rat', '1d3'],
    [4, 5, 'Bandits rolling a sack', 'bandit', '1d2', unless(sunk)],
    [6, 6, 'A wolf following the smell of sheep', 'normal_wolf', 1],
  ],
  { dice: '1d6' },
);

const payload = {
  name: 'The Second Ram',
  author:
    'Produced by Slophaus Games, with the assistance of AI: Claude Fable 5.2, Claude Opus 5.6, and Astra 6.3.',
  document_version: '1.0',
  description:
    'The brass ram at the staple house in Staddon lost a horn a hundred years ago. This week a carter brought in six sacks of stolen wool. The ram on every seal had both horns.',
  hooks: [
    "Bess Rudd weighs the wool in Staddon. She pays 25 gp a head for word that the false stamp in Aske's Wood is gone.",
    'Jennet Crake followed the cart ruts to a wool house cut into the hill. She takes the Kingsway to the Gibbet and turns south.',
    'A packer with a broken arm came to the Fleece last night. He said three ogres came running at the sound of a gong.',
  ],
  party: { min_level: 1, max_level: 2, min_size: 4, max_size: 6 },
  referee_sections: [
    section(
      'background',
      'The two seals',
      prose(
        'The wool merchants of Staddon close each sack with a strip of lead. Bess Rudd stamps it with the town ram. The ram lost its left horn when the roof of the staple house fell in.',
        "The thieves who rent Miller Aske's old stores copied the ram from a carving over the door. They press the false seal onto stolen wool. Mag Corrie takes a share and sends three ogres to guard the pay chest. Since Jennet brought the six sacks in, the merchants have stopped buying wool.",
      ),
    ),
    section(
      'approach',
      "Aske's Wood",
      prose(
        'From either town follow the Kingsway to the Gibbet and turn south. Two marches southwest from Staddon also reach the wood across open country. The party can lose its way off the road. Both towns sell food and waterskins. Wethercote has the nearest temple and treasure buyer.',
        'The track under the oaks leads down to the loading bay. The thieves have cut marks on trees and piled stones at forks all over the Kingsway.',
      ),
    ),
    section(
      'running',
      'The press and the pay chest',
      prose(
        'Lift the bar in the office, cross the wool hall to the scales and open the east door. The party can sink the press without a fight. Pulling the pin costs the party anything left in the chest.',
        'Opening the chest calls three ogres unless the party muffles the gong or beats Mag Corrie at Crookback Bridge. The ogres follow the sound through the cleft above the press. The watch room and the flour cellar lead to the gong. Neither group goes to the help of the other.',
        'The party can leave and come back. The bar stays up and the wool stays in the gong. After the press falls the packers stop making their rounds. The watch stays at its post until the men there fall or flee.',
      ),
    ),
    section(
      'aftermath',
      'At the scales',
      'Bess pays in Staddon alone. She melts the false seals and weighs each sack in public. The owners recognise their sacks by the coloured threads in the seams.',
    ),
  ],
  roster: [
    npc(
      'bess',
      'Bess Rudd',
      'The weigher at the staple house. She filed the false seals off the six sacks herself. She wants the press at the bottom of the shaft before another carter loses his trade.',
    ),
    npc(
      'jennet',
      'Jennet Crake',
      'The old carter knows the way to the wool house. She brought the six sacks to Bess and can still pick out the cart by a broken spoke.',
    ),
    faction(
      'packers',
      'The packers',
      'The bandits shear the marks from stolen sacks with long knives. They take their orders from the packer in the office, who has gone to look for buyers in the lowlands.',
    ),
    faction(
      'ogres',
      "Mag Corrie's ogres",
      'The three ogres sleep above the gong. They know that one stroke means a thief at the chest. Once Mag loses the bridge they leave for the lowlands.',
    ),
  ],
  start_hour: 6,
  dawn_hour: KINGSWAY.dawn_hour,
  dusk_hour: KINGSWAY.dusk_hour,
  town: {
    ...STADDON,
    features: [
      feature({
        id: 'jennet_crake',
        kind: 'custom',
        description: 'Jennet Crake sits outside the Fleece with a sack of wool between her knees.',
        referee_notes: 'Jennet brought the six sacks to Bess. She found the cart ruts under the oaks.',
        use: featureUse({
          id: 'ask_wool',
          label: 'Ask Jennet',
          narrative: {
            success:
              '"I know that blue thread. I sewed it in myself," says Jennet Crake. "I followed the ruts through Aske\'s Wood to a wool house in the hill. The packer at the Fleece says three ogres came running when the gong rang."',
          },
        }),
      }),
      feature({
        id: 'bess',
        kind: 'custom',
        description:
          'Bess Rudd wears six lead seals on a string round her neck. She stands by the scales in the staple house.',
        description_when: [{ condition: sunk, text: 'Bess Rudd weighs a fresh sack of wool at the scales.' }],
        referee_notes: 'The injured packer drew Bess a plan of the press.',
        use: featureUse({
          id: 'ask',
          label: 'Ask Bess',
          shown_when: [unless(sunk)],
          narrative: {
            success:
              '"Follow the Kingsway to the Gibbet," says Bess Rudd. "Turn south there for the wood. The packer showed me how the chain runs from the office to the press door. The press stands on boards over a shaft. One iron pin holds the lot up."',
          },
        }),
      }),
    ],
  },
  setting: KINGSWAY,
  placement: {
    town: 'staddon',
    dungeons: { [DUNGEON]: { at: '0404', charted: false } },
    flags: {
      'bridge.captain': 'bridge.captain',
      'bridge.portcullis': 'bridge.portcullis',
      'ram.marks': 'ram.marks',
    },
    guided_when: [marks],
  },
  dungeons: [
    {
      id: DUNGEON,
      name: 'The wool house',
      description:
        'The ruts in the wood run up to a pair of doors set in the hillside. Both stand open. There is a smell of wet wool.',
      referee_notes:
        'Miller Aske cut these rooms for flour. The packers added the press over a flooded shaft at the east end.',
      levels: [
        level.build({
          entrance: [1, 5],
          name: 'The wool stores',
          light: 'daylight',
          description:
            'Oil burns in shallow iron pans on long chains. Red wool marks a trail along the beams.',
          referee_notes: prose(
            'Lamps burn at all hours. The walls and ceilings are chalk. The doors are oak apart from the iron press door. The red wool marks the way to the gong.',
            'Check for wandering monsters every two turns. On a 1 on 1d6, roll 1d6 for the group. After the press sinks, nobody comes on a roll of 4 or 5.',
          ),
          guidance:
            'The smell of wet fleece reaches every room. The red cord runs through the roof above the scales.',
          wandering: { chance_in_six: 1, interval_turns: 2, table: wandering },
        }),
      ],
    },
  ],
  characters: [],
  monsters: [],
  items: [],
  spells: [],
  triggers: [
    trigger('orders_read', "The packers' orders", used('orders'), [setFlag(ordersRead)], {
      fired: 'The party reads the orders in the wool hall.',
      journal:
        '"Lift the bar in the office. Weigh every sack. Stamp the lead while it is warm. Follow the red wool north and stuff the gong before opening the pay chest. Last pay day all three ogres came in swinging their clubs."',
      guidance: 'The packer wrote this for the men on watch.',
    }),
    trigger('bar_up', 'The bar rises', used('chain'), [setFlag(unbarred)], {
      fired: 'The bar lifts clear of the press door.',
      journal:
        'The handle slips into a notch. Beyond the scales, iron scrapes on iron. The east door is free.',
      guidance: 'The last link catches in the notch.',
    }),
    trigger('marks_copied', "The carters' marks", used('board'), [setFlag(marks)], {
      fired: 'The party knows the waymarks on both sides of the bridge.',
      journal:
        'Two cuts for a ford, a ring of stones for a path through the heather. With a copy of the marks the party can walk off the road anywhere on the Kingsway without losing its way.',
      guidance: 'These are marks a carter can see from the box of a cart.',
    }),
    trigger('pad_in_place', 'Wool on the gong', used('gong'), [setFlag(muffled)], {
      fired: 'The gong makes no sound.',
      journal:
        'The hammer sinks into the pad of wool without a sound. The party can open the pay chest in the press room in safety.',
      guidance: 'The cord still moves.',
    }),
    trigger(
      'chest_open',
      'The pay chest opens',
      used('pay'),
      [
        setFlag(paid),
        { command_type: 'grant_coins', character_id: '@first', coins: coins({ gp: 160 }) },
        {
          command_type: 'grant_valuable',
          character_id: '@first',
          kind: 'jewellery',
          name: 'Gold collar',
          value_gp: 600,
          weight_coins: 30,
          phrase: 'a collar of little gold rams linked horn to horn',
        },
      ],
      {
        fired: 'The party empties the pay chest.',
        journal: 'A strip of lead lies under the last coin. The ram has both horns.',
        guidance: 'The strip is a trial piece.',
      },
    ),
    trigger(
      'ogres',
      'The ogres hear the gong',
      used('pay'),
      [
        {
          command_type: 'spawn_monsters',
          template_id: 'ogre',
          count_fixed: 3,
          hit_points: [24, 21, 25],
          stance: 'hostile',
          stance_fixed: true,
          aware: true,
          party_aware: true,
          distance_feet: 30,
        },
      ],
      {
        fired: 'Three ogres come for the pay chest.',
        journal:
          'The cord jerks tight. At the stroke of the gong three ogres drop through the cleft, clubs in hand.',
        guidance: 'Each ogre can swing a club in one hand.',
      },
      [unless(muffled), unless(magBeaten)],
    ),
    trigger('press_falls', 'The false stamp sinks', used('pin'), [setFlag(sunk)], {
      fired: 'The press and chest fall into the shaft.',
      journal:
        'The pin slides out. The cord snaps as the planks tip and the press goes down with the chest. The brass horns catch the lamplight once under the water.',
      guidance: 'The shaft is too deep to see the bottom.',
    }),
  ],
  quests: [
    {
      id: 'false_stamp',
      name: 'Sink the press',
      activation: null,
      objectives: [
        objective('lift_bar', 'Lift the bar', used('chain'), {
          offer: 'The chain in the office lifts the bar on the press door.',
          progress: 'The way to the press is open.',
          guidance: 'The chain runs east from the office.',
        }),
        objective('sink_press', 'Pull the pin', used('pin'), {
          offer: 'Pull the pin in the press room.',
          progress: 'The false stamp lies under water. Bess Rudd waits in Staddon.',
          guidance: 'The stamp falls with the press.',
        }),
        objective(
          'tell_bess',
          'Return to Staddon',
          { pattern_type: 'town_entered' },
          {
            offer: 'Bring word to Bess Rudd in Staddon.',
            progress: 'Bess takes the six seals from her neck.',
            guidance: 'The weigher pays the party at the scales.',
          },
          [sunk],
        ),
      ],
      rewards: [
        { command_type: 'grant_coins', character_id: '@party', coins: coins({ gp: 25 }) },
        { command_type: 'award_xp', character_id: '@party', amount: 150 },
      ],
      completion: 'all',
      concludes_adventure: true,
      wins_on: 'completion',
      narrative: narrative({
        offer:
          "Bess Rudd pays 25 gp a head to sink the press that stamps stolen wool in Aske's Wood. Follow the Kingsway to the Gibbet and turn south. The party can lose its way off the road. Lift the bar in the office and pull the pin at the press. Bring word back to Staddon. Take food and a waterskin.",
        completion:
          'Bess counts out the gold. She melts the six false seals in a ladle, pours the lead round the cord of a fresh sack and stamps it with the one-horned ram. The merchants start bidding.',
        guidance: 'The carters crowd round the scales.',
      }),
    },
  ],
};

export const file = 'the-second-ram.json';
export const document = envelope(payload);
