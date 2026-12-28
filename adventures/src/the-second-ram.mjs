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
      refusal: 'An iron bar holds the door shut. Its chain leads to the office south of the wool hall.',
      success: 'The iron bar hangs clear of the door.',
      guidance: 'The chain runs overhead to the office.',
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
      'Two cart ruts lead under the hill. Scraps of wool cling to the holly on either side. A lead seal the size of a penny is nailed above the east arch. The ram on it has both horns.',
    referee_notes:
      "The cart track ends here. The thieves roll the packs east into the wool hall. A strip of white fleece is caught in the arch at the height of an ogre's shoulder.",
  })
  .area('H', {
    id: 'wool_hall',
    name: 'Wool hall',
    description:
      'Fleeces hang in a row from the rafters. A chain runs from the office on the south side of the hall to an iron door east of the scales. A strip of red wool hangs in the north arch.',
    referee_notes:
      'The red wool marks the way to the gong by the watch room or the cellar. Neither room lies on the way to the press.',
    features: [
      {
        id: 'orders',
        kind: 'custom',
        description: 'A scrap of hide hangs on a hook among the fleeces. The writing is in tar.',
        referee_notes:
          'All three ogres come when the gong sounds unless Mag Corrie has lost the bridge. The pay chest stands beside the press.',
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
      "A slate desk stands under a row of hooks. Each hook has a carter's name above it and a twist of wool below. SAMPLES is chalked on the south door.",
    referee_notes:
      'The south door opens into the sample room. The thieves use the marks on the board to find their way off the road even in fog.',
    features: [
      {
        id: 'chain',
        kind: 'custom',
        description: 'The chain from the press door ends in a loop. A long handle runs through it.',
        description_when: [
          { condition: unbarred, text: 'The handle sits fast in its notch and the chain is taut.' },
        ],
        referee_notes: 'One pull lifts the bar on the door east of the scales and locks the handle in place.',
        use: featureUse({ id: 'lift', label: 'Lift the bar', turns: 1, shown_when: [unless(unbarred)] }),
      },
      {
        id: 'board',
        kind: 'custom',
        description:
          'A board shows the roads and sheep tracks of the Kingsway. Beside each fork is a sketch of a cut in a tree or a pile of stones.',
        referee_notes:
          'With a copy of the marks the party can leave the road in either adventure without losing its way.',
        use: featureUse({ id: 'copy', label: 'Copy the marks', turns: 1, shown_when: [unless(marks)] }),
      },
    ],
  })
  .area('K', {
    id: 'samples',
    name: 'Sample room',
    description:
      "Locks of wool hang in bunches from the ceiling, black at one end of the room and white at the other. A tally stick under the finest white wool bears Miller Aske's name.",
    referee_notes:
      'Aske lets the thieves store the wool here. He thinks it belongs to the merchants of Staddon.',
    features: [
      {
        id: 'rent',
        kind: 'treasure_cache',
        description: 'A leather purse hangs by its strings from a peg marked RENT.',
        description_emptied: 'An empty purse hangs from the rent peg.',
        referee_notes: 'The packer has set aside 60 gp for the miller.',
        coins: { gp: 60 },
      },
    ],
  })
  .area('S', {
    id: 'scales',
    name: 'Wool scales',
    description:
      "A sling for a sack of wool hangs from one arm of a balance. The iron door to the east bears the mark of a ram. Giant rats have gnawed a hole in the foot of the north door. Their tracks in the flour are as big as a cat's.",
    description_when: [
      {
        condition: gone('cellar'),
        text: 'A sling for a sack of wool hangs from one arm of a balance. The iron door to the east bears the mark of a ram. The north door has a ragged hole at the foot.',
      },
    ],
    referee_notes:
      'The east door opens into the press room. The shorter way to the gong leads north through the cellar.',
  })
  .area('B', {
    id: 'benches',
    name: 'Sorting benches',
    description:
      'One pine bench has split down the middle. Red wool hangs from the latch of the north door. Through a crack in the door the party can see men in leather armour, swords across their knees.',
    description_when: [
      {
        condition: gone('watch'),
        text: 'The pine benches are dented and split. Red wool hangs from the latch of the north door.',
      },
    ],
    referee_notes:
      'The watchmen to the north guard the way to the gong. The party can back out south into the hall.',
    features: [
      {
        id: 'basket',
        kind: 'treasure_cache',
        description:
          'A wicker basket under the bench smells of vinegar. A blue glass stopper sticks out of the wool inside.',
        description_emptied: 'Loose wool spills over the rim of the basket.',
        referee_notes: 'The sorters have a potion of healing for cuts to the bone.',
        magic_item_ids: ['potion_of_healing'],
      },
    ],
  })
  .area('T', {
    id: 'watch',
    name: 'Watch room',
    description:
      'Two bandits sit facing each other across a trestle table, swords on their knees. A red cord runs along the east wall and through the arch.',
    description_when: [
      {
        condition: gone('watch'),
        text: 'Two stools stand at a trestle table. A red cord runs through the east arch.',
      },
    ],
    referee_notes:
      'The bandits watch the sorters through the split door. The east arch leads to the gong room.',
    encounter: monsters([['bandit', 2]], { party_aware: true, aware: true }),
    features: [
      {
        id: 'stakes',
        kind: 'treasure_cache',
        description: 'Two clay pots stand on the table beside a pair of dice.',
        description_emptied: 'Both pots lie on their sides among the dice.',
        referee_notes: 'The bandits dice for their wages, 200 sp between them.',
        coins: { sp: 200 },
      },
    ],
  })
  .area('C', {
    id: 'cellar',
    name: 'Flour cellar',
    description:
      'Three giant rats feed on flour spilling from a split sack. A red cord runs up the wall and through the north arch.',
    description_when: [
      {
        condition: gone('cellar'),
        text: 'Flour spills from a split sack. A red cord runs through the north arch.',
      },
    ],
    referee_notes: "Aske's old flour store opens north into the gong room. This is the last of the flour.",
    encounter: monsters([['giant_rat', 3]], { party_aware: true }),
  })
  .area('G', {
    id: 'gong_room',
    name: 'Gong room',
    description:
      "A pulley hangs from a beam above the gong. A broken shield hangs in the west arch to the watch room. Sword cuts scar the arch. Rat tracks as big as a cat's lead south through spilt flour to a gnawed sack.",
    referee_notes:
      'The red cord runs to the lid of the pay chest. The ogres sleep in a hollow outside the vent above the gong.',
    features: [
      {
        id: 'gong',
        kind: 'custom',
        description:
          'A wooden hammer hangs from a red cord against a bronze gong. A pad of wool lies on the floor beneath it. Tufts of the same wool cling to the hammer.',
        description_when: [
          { condition: sunk, text: 'The cord has snapped. Its frayed end dangles from the pulley.' },
          { condition: paid, text: 'The cord hangs slack.' },
          { condition: muffled, text: 'The hammer rests against a thick pad of wool.' },
        ],
        referee_notes: 'With the pad in place, the gong makes no sound when the party opens the pay chest.',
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
      'An oak press stands on planks over black water, a brass ram with two horns in its jaws. The pay chest stands beside it. Huge footprints lead to a cleft in the wall.',
    description_when: [
      {
        condition: sunk,
        text: 'Broken planks jut out over black water. Shreds of fleece float on the surface.',
      },
    ],
    referee_notes:
      'The pin releases the shelf under the press and chest. A cord on the lid pulls the hammer against the gong. The party can leave by the west door without touching the pin or the chest.',
    features: [
      {
        id: 'pay',
        kind: 'custom',
        shown_when: [unless(sunk)],
        description: 'Opening the chest brings three ogres unless the party muffles the gong.',
        description_when: [
          { condition: paid, text: 'The pay chest stands open and empty.' },
          {
            condition: magBeaten,
            text: 'A note on the chest reads "Mag Corrie is beaten. The ogres have left."',
          },
          { condition: muffled, text: 'The wool muffles the gong. The chest opens quietly.' },
        ],
        referee_notes:
          'The packers pay the ogres from this chest. It holds 160 gp and a collar of linked gold rams worth 600 gp.',
        use: featureUse({ id: 'take', label: 'Empty the chest', shown_when: [unless(paid)] }),
      },
      {
        id: 'pin',
        kind: 'custom',
        shown_when: [unless(sunk)],
        description: 'Pulling the pin sinks the press, the chest and its contents beyond reach.',
        description_when: [{ condition: paid, text: 'Pulling the pin sinks the press and the empty chest.' }],
        referee_notes: 'The shaft leads down to an underground stream. Anything that falls in is lost.',
        use: featureUse({ id: 'pull', label: 'Pull the pin', turns: 1 }),
      },
    ],
  })
  .area('V', {
    id: 'wash_house',
    name: 'Wash house',
    description:
      "A skin of yellow grease covers the water in the tubs. Strips of sacking hang on a drying frame. A few blue stitches remain where someone has picked out a carter's name.",
    referee_notes:
      'The thieves wash the old marks off the sacking but miss the coloured threads in the seams.',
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
    'The brass ram at the staple house in Staddon lost a horn a hundred years ago. This week a carter brought in six sacks of stolen wool. The ram on each seal had both horns.',
  hooks: [
    "Bess Rudd weighs the wool in Staddon. She pays 25 gp a head for word that the false stamp in Aske's Wood is gone.",
    'Jennet Crake took the Kingsway to the Gibbet, turned south and followed the cart ruts to a wool house cut into the hill.',
    'A packer with a broken arm came to the Fleece last night. He says three ogres came running when the gong rang.',
  ],
  party: { min_level: 1, max_level: 2, min_size: 4, max_size: 6 },
  referee_sections: [
    section(
      'background',
      'The two seals',
      prose(
        'The wool merchants of Staddon fasten each sack with a strip of lead. Bess Rudd stamps the lead with the town ram. The ram lost its left horn when the roof of the staple house fell in.',
        "Thieves rent Miller Aske's old stores. They copied the ram from a carving over the door and stamp stolen wool with the copy. Mag Corrie takes a share and sends three ogres to guard the pay chest. The merchants have bought no wool since Jennet Crake brought in the six sacks.",
      ),
    ),
    section(
      'approach',
      "Aske's Wood",
      prose(
        'From either town, follow the Kingsway to the Gibbet and turn south. Two marches southwest from Staddon also lead to the wood across open country. The party can lose its way off the road. Both towns sell food and waterskins. Wethercote has the nearest temple and treasure buyer.',
        'The cart track runs downhill under the oaks to the loading bay. The thieves mark forks all over the Kingsway with cuts in trees and piles of stones.',
      ),
    ),
    section(
      'running',
      'The press and the pay chest',
      prose(
        'The party can sink the press without a fight. Lift the bar in the office, cross the wool hall to the scales and open the east door. Pulling the pin costs the party whatever is in the chest.',
        'Opening the chest brings three ogres through the cleft above the press unless the party muffles the gong or beats Mag Corrie at Crookback Bridge. The party can reach the gong through the watch room or the flour cellar. The bandits and the rats fight separately.',
        'The party can leave and return. The bar stays up and the wool stays on the gong. Once the press sinks, the packers stop their rounds. The men on watch stay until they fall or flee.',
      ),
    ),
    section(
      'aftermath',
      'At the scales',
      'Bess pays only in Staddon. She melts the false seals and weighs each sack in public. The owners recognise their sacks by the coloured threads in the seams.',
    ),
  ],
  roster: [
    npc(
      'bess',
      'Bess Rudd',
      'The weigher at the staple house. She filed the false seals off all six sacks. She wants the press at the bottom of the shaft before another carter loses his trade.',
    ),
    npc(
      'jennet',
      'Jennet Crake',
      'The old carter brought the six sacks to Bess. She knows the way to the wool house and can pick out the cart by a broken spoke.',
    ),
    faction(
      'packers',
      'The packers',
      'The bandits cut the marks off stolen sacks with long knives. They take orders from the packer in the office. He has gone to the lowlands to look for buyers.',
    ),
    faction(
      'ogres',
      "Mag Corrie's ogres",
      'The three ogres sleep above the gong. One stroke means a thief at the pay chest. When Mag loses the bridge, they leave for the lowlands.',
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
        referee_notes: 'Jennet found the cart ruts under the oaks and followed them to the wool house.',
        use: featureUse({
          id: 'ask_wool',
          label: 'Ask Jennet',
          narrative: {
            success:
              '"See that blue thread?" says Jennet Crake. "I sewed it in myself. I followed the cart ruts through Aske\'s Wood to a wool house in the hill. That packer at the Fleece says three ogres came running when the gong rang."',
          },
        }),
      }),
      feature({
        id: 'bess',
        kind: 'custom',
        description:
          'Bess Rudd stands by the scales in the staple house. She wears six lead seals on a string round her neck.',
        description_when: [{ condition: sunk, text: 'Bess Rudd weighs a fresh sack of wool.' }],
        referee_notes: 'The injured packer drew Bess a plan of the press.',
        use: featureUse({
          id: 'ask',
          label: 'Ask Bess',
          shown_when: [unless(sunk)],
          narrative: {
            success:
              '"Take the Kingsway to the Gibbet," says Bess Rudd. "Turn south for Aske\'s Wood. The packer drew me a plan. Pull the chain in the office to unbar the press door. One iron pin holds the planks under the press. There\'s a shaft below."',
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
        'Cart ruts lead through the wood to a pair of open doors in the hillside. The air smells of wet wool.',
      referee_notes:
        'Miller Aske cut these rooms to store flour. The packers built the press over a flooded shaft at the east end.',
      levels: [
        level.build({
          entrance: [1, 5],
          name: 'The wool stores',
          light: 'daylight',
          description:
            'Oil burns in shallow iron pans on long chains. A trail of red wool runs along the beams.',
          referee_notes: prose(
            'Lamps burn at all hours. The walls and ceilings are chalk. Only the press door is iron. The rest are oak. Follow the red wool to the gong.',
            'Check for wandering monsters every two turns. On a 1 on 1d6, roll 1d6 on the table. Once the press sinks, nobody comes on a roll of 4 or 5.',
          ),
          guidance: 'Every room smells of wet fleece. The red cord runs through the roof above the scales.',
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
        '"Lift the bar in the office. Weigh every sack. Stamp the lead while it is warm. Follow the red wool north and muffle the gong before you open the pay chest. Last pay day all three ogres came in swinging their clubs."',
      guidance: 'The packer wrote the orders for the men on watch.',
    }),
    trigger('bar_up', 'The bar rises', used('chain'), [setFlag(unbarred)], {
      fired: 'The bar lifts clear of the press door.',
      journal:
        'The handle slips into a notch. Iron scrapes on iron beyond the scales. The east door is free.',
      guidance: 'The handle catches in the notch.',
    }),
    trigger('marks_copied', "The carters' marks", used('board'), [setFlag(marks)], {
      fired: 'The party knows the waymarks on both sides of the bridge.',
      journal:
        'Two cuts mark a ford. A ring of stones marks a path through the heather. With a copy of the marks the party can leave the road anywhere on the Kingsway without losing its way.',
      guidance: 'A carter can see the marks from the box of a cart.',
    }),
    trigger('pad_in_place', 'Wool on the gong', used('gong'), [setFlag(muffled)], {
      fired: 'The gong makes no sound.',
      journal:
        'The hammer sinks into the wool without a sound. The party can open the pay chest in the press room without rousing the ogres.',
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
        journal: 'A strip of lead under the last coin bears a two-horned ram.',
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
          'The cord jerks tight. The gong sounds and three ogres drop through the cleft, clubs in hand.',
        guidance: 'Each ogre can swing a club one-handed.',
      },
      [unless(muffled), unless(magBeaten)],
    ),
    trigger('press_falls', 'The false stamp sinks', used('pin'), [setFlag(sunk)], {
      fired: 'The press and chest fall into the shaft.',
      journal:
        'The pin slides out and the planks tip. The cord snaps as the press and chest go down. Under the water the brass horns catch the lamplight once.',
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
          progress: 'The bar hangs clear of the press door.',
          guidance: 'The chain runs east from the office.',
        }),
        objective('sink_press', 'Pull the pin', used('pin'), {
          offer:
            'In the press room one pin holds up the press and the pay chest. The false stamp falls with them.',
          progress: 'The false stamp is under water. Bess Rudd waits in Staddon.',
        }),
        objective(
          'tell_bess',
          'Return to Staddon',
          { pattern_type: 'town_entered' },
          {
            offer: 'Bring word to Bess Rudd in Staddon.',
            progress: 'Bess takes the six seals from her neck.',
            guidance: 'Bess pays the party at the scales.',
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
          "Bess Rudd pays 25 gp a head to sink the thieves' wool press in Aske's Wood. Take food and a waterskin. Follow the Kingsway to the Gibbet and turn south. The party can lose its way off the road. Lift the bar in the office, pull the pin at the press and bring word back to Staddon.",
        completion:
          'Bess counts out the gold and melts the six false seals in a ladle. She pours the lead round the cord of a fresh sack and stamps it with the one-horned ram. The merchants start bidding.',
        guidance: 'The carters crowd round the scales.',
      }),
    },
  ],
};

export const file = 'the-second-ram.json';
export const document = envelope(payload);
