// The Drowned Bell: the flagship introductory adventure. `node adventures/tools/build.mjs` writes it
// to adventures/the-drowned-bell.json.
import {
  LevelBuilder,
  character,
  coins,
  envelope,
  faction,
  feature,
  featureUse,
  flagEquals,
  gate,
  hasItem,
  keyedGroup,
  monsters,
  narrative,
  npc,
  prose,
  retainers,
  save,
  section,
  transition,
  trap,
  trapState,
  valuable,
  wanderingTable,
} from '../tools/lib.mjs';
import { named } from './named-monsters.mjs';

const DUNGEON = 'priory';

// Whether the creatures that can leave for good are still about.
const GASHNAK_LEADS = flagEquals('priory.gashnak', 'beaten', { negate: true });
const PRIOR_WALKS = flagEquals('priory.prior', 'laid_to_rest', { negate: true });
const SLUICE_SHUT = flagEquals('priory.sluice', 'open', { negate: true });

// This text holds in two states: once Gashnak is beaten, and once his room is clear.
const GASHNAK_GONE =
  'A cramped room with a real bed and a carved chair. This was the cell of Gashnak One-Ear, the hobgoblin who led the Red Thumbs. An iron-bound chest stands at the foot of the bed.';

// Level 1: the undercroft beneath the ruined cloister.
const level1 = new LevelBuilder({
  dungeonId: DUNGEON,
  number: 1,
  mask: `
##############################
##############################
##NNNN###YYYY########~~~BBBB##
##NNNN,,,YYYYYY##LLL#~##BBBBB#
##NNNN##,YYYYYY##LLL~~##BBBBB#
########,YYYYYY##LLL#####BBBB#
#ZZZ,,,,,###,#####,######BBB##
#ZZZ####,###,#####,######^####
########..............###^####
#RRRRRR#.###,########.^^^^####
#RRRRRR#.##HHHH#PPPP#.########
#RRRRRR,.#HHHHHHPPPP#.#DDDDDD#
#RRRRRR#.#HHHHHHPPPP#.#DDDDDD#
#RRRRRR#.#HHHHHHPPPP#.,DDDDDD#
#KKKKK##.##HHHH#PPPP#.#DDDDDD#
#KKKKK##..............#DDDDDD#
#KKKKK,,..............##WWWWW#
#KKKKK########,#########WWWWW#
#KKKKK######GGGGG#######WWWWW#
#SSSS#######GGGGG;;;;;;;WWWWW#
#SSSS#######GGGGG###;#########
#SSSS########AAA####;OOOOOOO##
#SSSS########AAA####;OOOOOOO##
#############AAA#####OOOOOOO##
##############################
`,
});

// Level 2: the crypts.
const level2 = new LevelBuilder({
  dungeonId: DUNGEON,
  number: 2,
  mask: `
##############################
##############################
##NNN#EEEEEEEEEEEE##VVVVV#FFF#
##NNN,EEEEEEEEEEEE,,VVVVV,FFF#
##NNN#EEEEEEEEEEEE##VVVVV#FFF#
###,#######,########VVVVV#UUU#
###,#######,##########,###UUU#
###,#######,##########,###UUU#
###,#######,##########,###UUU#
#XXXX######,##########,####,##
#XXXX######,##########,####,##
#XXXX######,##########,####,##
#XXXX........TT.............##
#####........TT.............##
#####,#########,###,#####,####
#####,########MMM#YYY####,GGG#
##WWWWW#######MMM#YYY####,GGG#
##WWWWW,QQQQQ,MMM#YYY####,####
##WWWWW#QQQQQ#MMM#YYY###OOOOO#
##WWWWW#QQQQQ######,####OOOOO#
########QQQQQ#####KKKKK#OOOOO#
##################KKKKK,OOOOO#
##################KKKKK#OOOOO#
##################KKKKK#OOOOO#
##############################
`,
});

// Level 3: the drowned belfry.
const level3 = new LevelBuilder({
  dungeonId: DUNGEON,
  number: 3,
  mask: `
##############################
##############################
##############################
##############################
##############################
##############################
########NNNNNNNNN#############
########NNNNNNNNN#############
###CCCC#NN#NNN#NN#############
###CCCC,NNNNNNNNN#############
###CCCC#NN#NNN#NN#############
####,###NNNNNNNNN#############
####,###NNNNNNNNN,,,##########
####,########,#####,##########
####,#####HHHHHHH##,##########
##RRRR####HHHHHHH,SSS#########
##RRRR####HHHHHHH#SSS#########
##RRRR#######,####SSS#########
##RRRR#####BBBBBBB#,##########
##########BBBBBBBBB,#GGGG#####
##########BBBBBBBBB,#GGGG#####
##########BBBBBBBBB,,GGGG#####
##########BBBBBBBBB##GGGG#####
###########BBBBBBB############
##############################
`,
});

// ---------------------------------------------------------------------------------------------
// Level 1 key.

level1
  .area('A', {
    id: 'gatehouse_stair',
    name: 'Gatehouse stair',
    description:
      'A flight of worn steps runs down from the roofless gatehouse into the undercroft of the priory. A stone statue of a hooded monk lies face down across the bottom steps, broken at the knees. Lake water drips from the vault, and the air smells of reeds and old smoke. A wide archway opens to the north.',
    features: [
      {
        id: 'fallen_statue',
        kind: 'custom',
        description:
          'The statue is Saint Corvane, holding up a lantern. Someone has chipped the glass out of the lantern to see whether there was silver inside it.',
      },
    ],
  })
  .area('G', {
    id: 'guardroom',
    name: 'Guardroom',
    description:
      'Straw pallets, a cookfire built from broken pews, and a war banner nailed to the wall: a red thumbprint on grey sacking. The goblins who call themselves the Red Thumbs keep a watch here, when they remember to. Doors lead north and east.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'guardroom', 'gone'),
        text: 'Straw pallets, a cookfire built from broken pews, and a war banner nailed to the wall: a red thumbprint on grey sacking. The goblins of the Red Thumbs kept watch here when they remembered to. Doors lead north and east.',
      },
    ],
    referee_notes:
      "At the far end of the passage east of this room, a secret door opens into the warden's cell. It is the goblins' bolt-hole.",
    encounter: monsters([['goblin', 2]]),
  })
  .area('H', {
    id: 'chapter_house',
    name: 'Chapter house',
    description:
      'An eight-sided hall where the brothers met each morning. Stone benches run around the walls under a carved frieze, and the floor is a mosaic of a lantern shining on dark water. Doors lead north and south.',
    referee_notes:
      'The relief map is true. The bell tower stood at the west end of the cloister, the small cloister marked with crosses is the crypts, and the wavy lines are the drowned church. A secret door in the east wall opens into the chapel.',
    features: [
      {
        id: 'relief_map',
        kind: 'custom',
        description:
          'Part of the frieze is a map of the Holm carved in relief: the cloister, a tall bell tower at its west end, and under them a second, smaller cloister marked with crosses for the dead. Below that, the carver cut only wavy lines.',
      },
    ],
  })
  .area('P', {
    id: 'chapel',
    name: 'Chapel of Saint Corvane',
    description:
      'A narrow chapel that the looters never reached. Dust lies thick on the altar, and two silver candlesticks still stand on it. Above the altar, an empty niche in the shape of a raised hand is lined with faded blue velvet.',
    description_when: [
      {
        condition: flagEquals('priory.altar', 'emptied'),
        text: 'A narrow chapel that the looters never reached. Dust lies thick on the altar. Above the altar, an empty niche in the shape of a raised hand is lined with faded blue velvet.',
      },
    ],
    referee_notes:
      'The looters never found the secret door from the chapter house. The bronze doors on the south side open to any holy water poured into the font, including a vial bought in town. The empty niche above the altar held the Hand of Saint Corvane before the flood.',
    features: [
      {
        id: 'chapel_altar',
        kind: 'treasure_cache',
        referee_notes:
          'The two stoppered flasks hold holy water. The clay bottle in the altar cloth holds the potion of healing.',
        description:
          'Two silver candlesticks stand on the altar beside two small stoppered flasks and a clay bottle wrapped in an altar cloth.',
        description_emptied: 'A crumpled altar cloth lies on the bare altar.',
        item_ids: ['holy_water', 'holy_water'],
        magic_item_ids: ['potion_of_healing'],
        valuables: [
          valuable('jewellery', 'Silver altar candlestick', 60, 20, undefined, 'altar_candlestick'),
          valuable('jewellery', 'Silver altar candlestick', 60, 20),
        ],
      },
    ],
  })
  .area('R', {
    id: 'refectory',
    name: 'Refectory',
    description:
      'Long trestle tables have collapsed into heaps of black wood. Rats have gnawed the benches to stumps. A sour smell rises from a square trapdoor near the west wall, whose ladder rotted away long ago.',
    referee_notes: 'The trapdoor drops into the midden in the Crypts. Nothing leads back up this way.',
    encounter: monsters([['giant_rat', '2d4']]),
  })
  .area('K', {
    id: 'kitchen',
    name: 'Kitchen',
    description:
      'Two great bread ovens gape in the south wall. The floor is littered with cracked crocks and the empty husks of beetles. Something deep in the ovens gives off a steady red glow.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'kitchen', 'gone'),
        text: 'Two great bread ovens gape in the south wall. The floor is littered with cracked crocks and the empty husks of beetles. The ovens are dark.',
      },
    ],
    encounter: monsters([['fire_beetle', 2]]),
  })
  .area('S', {
    id: 'cellarers_store',
    name: "Cellarer's store",
    description:
      "Casks and grain jars stand in rows under a low vault. Most are split and empty. The cellarer's lock has kept the goblins out, but not the damp.",
    referee_notes: 'The goblins have tried the lock and given up, so nobody has been in since the flood.',
    treasure: { letters: [], unguarded: true },
    features: [
      {
        id: 'wine_casks',
        kind: 'custom',
        description:
          'One cask near the back still sloshes when you rock it. The wine inside has turned to vinegar.',
      },
    ],
  })
  .area('D', {
    id: 'dorter',
    name: 'Dorter',
    description:
      "The brothers' sleeping hall is now the goblins' den. Stolen nets, fish bones, and sour bedding fill the alcoves, and red thumbprints are daubed along the walls at goblin height.",
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'dorter', 'gone'),
        text: "The goblins made their den in the brothers' sleeping hall. Stolen nets, fish bones, and sour bedding fill the alcoves, and red thumbprints are daubed along the walls at goblin height.",
      },
    ],
    encounter: monsters([['goblin', 4]]),
    features: [
      {
        id: 'goblin_loot',
        kind: 'treasure_cache',
        description: 'A greasy sack lies knotted shut in the deepest alcove. It clinks when you nudge it.',
        description_emptied: 'A greasy sack lies open and empty in the deepest alcove.',
        coins: { sp: 340, cp: 600 },
      },
    ],
  })
  .area('W', {
    id: 'wardens_cell',
    name: "Warden's cell",
    description:
      'A cramped room with a real bed and a carved chair. Gashnak One-Ear, the hobgoblin who leads the Red Thumbs, keeps his best plunder here. An iron-bound chest stands at the foot of the bed.',
    description_when: [
      {
        condition: flagEquals('priory.gashnak', 'beaten'),
        text: GASHNAK_GONE,
      },
      {
        condition: keyedGroup(DUNGEON, 1, 'wardens_cell', 'gone'),
        text: GASHNAK_GONE,
      },
    ],
    referee_notes:
      "While his goblins can see him, Gashnak offers no terms. Alone and hurt, he bargains: he offers the iron key from his chest, which he can't use, for his life. Osric Penn, a pilgrim, lies roped and gagged under the bed. He joins the party when Gashnak is slain or flees. If the party finds him before then, add him to the party yourself.",
    encounter: monsters([
      ['gashnak', 1],
      ['goblin', 2],
    ]),
    features: [
      {
        id: 'iron_chest',
        kind: 'treasure_cache',
        referee_notes:
          "The key's bow is shaped like a bell. It opens the iron-banded oak door with the bell-shaped keyhole on level 2.",
        description: 'A heavy hasp holds the lid shut, and blade marks score the iron around it.',
        description_emptied:
          'The lid of the empty chest stands open. Blade marks score the iron around the hasp.',
        item_ids: ['priors_iron_key'],
        coins: { gp: 120, ep: 40 },
        valuables: [valuable('gem', 'Moonstone', 50)],
        trap: trap({ kind: 'treasure', trigger: 'open', damage_dice: '2d4', save: save('death') }),
      },
    ],
  })
  .area('Y', {
    id: 'scriptorium',
    name: 'Scriptorium',
    description:
      'Writing desks stand in rows under a ceiling that has partly fallen in. Loose blocks hang over the room, held up by roots from the ground above. Torn pages lie pasted to the floor by damp.',
    description_when: [
      {
        condition: trapState(DUNGEON, 1, 'scriptorium', 'sprung'),
        text: 'Writing desks stand in rows under a ceiling that has partly fallen in. Blocks lie among the desks, and the broken ends of roots hang overhead. Torn pages lie pasted to the floor by damp.',
      },
    ],
    referee_notes:
      "The loose blocks are the room's trap. When it springs, they fall on the first character in the marching order. The pages on the floor are the priory's accounts, ruined by damp and worth nothing.",
    trap: trap({
      kind: 'room',
      trigger: 'enter',
      sprung_text: 'Roots tear overhead, and the loose blocks come down.',
      found_text:
        'The roots that hold the loose blocks have rotted almost through. One heavy step beneath them would bring the blocks down.',
      damage_dice: '1d6',
      save: save('paralysis'),
    }),
    features: [
      {
        id: 'gilt_psalter',
        kind: 'treasure_cache',
        description:
          'Under a fallen desk lies a psalter with covers of gilded silver. The pages are ruined, but the covers are worth something.',
        description_emptied:
          'The ruined pages of a psalter lie under a fallen desk. The covers have been stripped off.',
        valuables: [valuable('jewellery', 'Pair of gilt psalter covers', 80, 30)],
      },
    ],
  })
  .area('L', {
    id: 'well_chamber',
    name: 'Well chamber',
    description:
      'A round chamber built around a wide stone well. Cold air rises from the shaft, and the walls are streaked white with droppings. Leathery things hang in clusters from the vault.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'well_chamber', 'gone'),
        text: 'A round chamber built around a wide stone well. Cold air rises from the shaft, and the walls are streaked white with droppings.',
      },
    ],
    referee_notes:
      "The well drops straight to the mere, and nothing climbs out of it. The stuck door in the middle of the east wall opens on a crawl to the Drain Folk's warren, and the kobolds come this way for water.",
    encounter: monsters([['stirge', 3]], { party_aware: true }),
    features: [
      {
        id: 'stirge_nest',
        kind: 'treasure_cache',
        description: 'In a crack above the well, among bones and feathers, lies a polished bloodstone.',
        description_emptied: 'Bones and feathers fill a crack above the well.',
        valuables: [valuable('gem', 'Bloodstone', 50)],
      },
    ],
  })
  .area('B', {
    id: 'drain_warren',
    name: 'Drain Folk warren',
    description:
      'A low cave dug out of the old drains of the priory and hung with eel traps and drying fish. Small fires smoke in clay pots. The kobolds who live here are thin and frightened, and they watch you with their spears held low.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 1, 'drain_warren', 'gone'),
        text: 'A low cave dug out of the old drains of the priory and hung with eel traps and drying fish. Small fires smoke in clay pots. The kobolds are gone.',
      },
    ],
    referee_notes:
      "The Drain Folk talk to a party that doesn't attack them at once, and they trade what they know for food or for the goblins' defeat. The hoard is the tribe's savings, scraped from drowned boats over many years.",
    encounter: monsters([['kobold', 6]], {
      stance: 'indifferent',
      hoard: true,
      description:
        'The Drain Folk keep their fire pots between themselves and you. All that cooks there is a thin broth of fish heads.',
    }),
    features: [
      {
        id: 'trading_stone',
        kind: 'custom',
        description:
          'Bone hooks, gut line, and one dried frog lie in a row on a flat stone between the fire pots, like goods on a stall.',
        uses: [
          featureUse({
            id: 'ask_red_thumbs',
            label: 'Ask about the Red Thumbs',
            shown_when: [keyedGroup(DUNGEON, 1, 'drain_warren', 'calm'), GASHNAK_LEADS],
            narrative: {
              success:
                '"Red Thumbs," the kobolds hiss, and every spear swings south. "Past the long sleeping hall. Chief\'s room." Nobody offers to show you the way.',
            },
          }),
          featureUse({
            id: 'trade_food',
            label: 'Trade food for news',
            price: { items: [{ item_id: 'rations_standard', quantity: 3 }] },
            shown_when: [keyedGroup(DUNGEON, 1, 'drain_warren', 'calm'), SLUICE_SHUT],
            narrative: {
              success:
                'The food is gone almost before it touches the stone. Then the oldest kobold scratches a wheel in the dirt, and a stair beside it. "Big wheel, in the wet rooms below," she says. "It lets the water out of the deep stair."',
            },
          }),
        ],
      },
    ],
  })
  .area('N', {
    id: 'night_stair',
    name: 'Night stair',
    description:
      'A broad stair descends into darkness. The brothers walked down it at midnight to sing for the dead below, and their feet have worn each step hollow in the middle.',
  })
  .area('Z', {
    id: 'broken_stair',
    name: 'Broken stair',
    description:
      'A narrow service stair, slick with green slime, slants steeply down. Partway along, the steps have cracked away into a dark gap where water gurgles. A leather satchel lies on a ledge just beyond the crack.',
    referee_notes:
      "The crack is the room's trap. If it springs and any character fails the save, the whole party falls through and lands in the cistern in the Crypts, among the giant toads. The satchel belonged to a looter who went down with the steps and never came up.",
    trap: trap({
      kind: 'room',
      trigger: 'enter',
      affects: 'party',
      save: save('paralysis'),
      fall_feet: 10,
      transition: transition({
        kind: 'chute',
        position: [1, 7],
        to_dungeon_id: DUNGEON,
        to_level_number: 2,
        to_position: [10, 18],
        to_facing: 'north',
      }),
    }),
    features: [
      {
        id: 'lost_satchel',
        kind: 'treasure_cache',
        referee_notes: 'The scroll is rolled inside a bone case.',
        description: 'A satchel of oiled leather lies on the ledge beyond the crack, its flap buckled shut.',
        description_emptied: 'A satchel of oiled leather lies on the ledge beyond the crack, open and empty.',
        cell: [1, 7],
        item_ids: ['rope'],
        magic_item_ids: ['spell_scroll_1'],
        coins: { gp: 12 },
      },
    ],
  })
  .area('O', {
    id: 'bone_hall',
    name: 'Bone hall',
    description:
      'Skulls are stacked to the ceiling in neat rows, each with a name painted on its brow. A stair goes down at the east end. Some of the shelves are empty, and fresh bone dust lies on the floor beneath them.',
    encounter: monsters([['skeleton', 4]], { stance: 'attacks' }),
  });

level1
  // Gatehouse, guardroom, and the corridor up to the cloister walk.
  .open([13, 20], 'south')
  .open([14, 20], 'south')
  .open([15, 20], 'south')
  .door([14, 18], 'north')
  .open([14, 17], 'north')
  .door([16, 19], 'east')
  // The goblins' bolt-hole: guardroom to the warden's cell, with a branch to the bone hall.
  .door([23, 19], 'east', { kind: 'secret' })
  .door([20, 22], 'east', { stuck: true })
  // The cloister walk and the two rooms inside it.
  .door([12, 14], 'south')
  .open([12, 9], 'north')
  .door([12, 9], 'south', { stuck: true })
  .door([15, 12], 'east', { kind: 'secret' })
  .door([18, 14], 'south', {
    requires: gate(hasItem('holy_water', true), {
      refusal:
        'The bronze doors have no handle. At their foot is a dry stone font, worn smooth by pilgrims, with three words cut into its rim: POUR AND ENTER.',
      success:
        'The holy water runs away into a channel in the stone, and the bronze doors swing open with a long sigh.',
    }),
  })
  // West: refectory, kitchen, store.
  .open([7, 11], 'east')
  .door([6, 11], 'east')
  .door([3, 13], 'south')
  .door([5, 16], 'east', { starts_open: true })
  .open([7, 16], 'east')
  .door([2, 18], 'south', { locked: true })
  // East: the dorter and the warden's cell.
  .open([21, 13], 'east')
  .door([22, 13], 'east')
  .door([26, 15], 'south', { stuck: true })
  // North: the night stair, the broken stair, the scriptorium, and the well.
  .open([8, 7], 'south')
  .door([5, 3], 'east')
  .door([8, 3], 'east')
  .door([3, 6], 'east')
  .door([12, 5], 'south')
  .open([12, 7], 'south')
  .open([18, 5], 'south')
  .open([18, 7], 'south')
  .door([19, 4], 'east', { stuck: true })
  // The Drain Folk: the crawl from the well, and the tunnel from the cloister walk.
  .open([23, 2], 'east')
  .open([21, 9], 'east')
  .door([25, 7], 'north')
  .feature({
    id: 'votive_niche',
    kind: 'custom',
    cell: [8, 12],
    description:
      'A niche in the wall of the cloister walk holds a hundred stubs of votive candles, melted into one grey lump.',
  })
  .transition({
    kind: 'stairs_down',
    position: [3, 3],
    to_dungeon_id: DUNGEON,
    to_level_number: 2,
    to_position: [3, 3],
    to_facing: 'east',
  })
  .transition({
    kind: 'trapdoor',
    position: [2, 11],
    to_dungeon_id: DUNGEON,
    to_level_number: 2,
    to_position: [2, 11],
    to_facing: 'east',
  })
  .transition({
    kind: 'stairs_down',
    position: [27, 22],
    to_dungeon_id: DUNGEON,
    to_level_number: 2,
    to_position: [27, 22],
    to_facing: 'west',
  });

// ---------------------------------------------------------------------------------------------
// Level 2 key.

level2
  .area('N', {
    id: 'stair_foot',
    name: 'Foot of the night stair',
    description:
      'The night stair ends on a small vaulted landing. On the wall, a painted procession of monks carries lanterns down into the dark. A door leads east, and a passage runs south.',
  })
  .area('E', {
    id: 'brothers_crypt',
    name: "Brothers' crypt",
    description:
      'A long gallery lined from floor to vault with burial niches, three high. Many niches have been broken open from the inside and stand empty. Something rattles in the dark at the far end.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 2, 'brothers_crypt', 'gone'),
        text: 'A long gallery lined from floor to vault with burial niches, three high. Many niches have been broken open from the inside and stand empty.',
      },
    ],
    referee_notes: 'The open niches hold nothing: the brothers were buried with nothing.',
    encounter: monsters([['skeleton', 3]], { stance: 'attacks' }),
  })
  .area('V', {
    id: 'founders_tomb',
    name: "Founders' tomb",
    description:
      "Three stone coffins stand on a dais under a ceiling painted with stars. Two of the lids have been pushed aside from within. The third coffin, carved with an abbot's crook, is still sealed.",
    description_when: [
      {
        condition: flagEquals('priory.coffin', 'opened'),
        text: "Three stone coffins stand open on a dais under a ceiling painted with stars. Two of the lids have been pushed aside from within. The third coffin is carved with an abbot's crook.",
      },
    ],
    referee_notes:
      "The abbot never rose, because lead seals his coffin. The door in the east wall leads to the prior's study, and only the prior's iron key from Gashnak's chest opens it.",
    encounter: monsters([['zombie', 2]], { stance: 'attacks' }),
    features: [
      {
        id: 'abbots_coffin',
        kind: 'treasure_cache',
        referee_notes:
          'Inside the sealed coffin, a skeleton in rotted vestments wears the gold ring. A purse of old coins lies under its folded hands.',
        description: "The sealed coffin's lid is carved with an abbot's crook, and lead fills its seams.",
        description_emptied:
          "The lid, carved with an abbot's crook, lies beside the open coffin. Broken lead hangs from the seams.",
        coins: { gp: 60 },
        valuables: [
          valuable('jewellery', "Abbot's gold ring", 150, 0, "the abbot's gold ring", 'abbots_ring'),
        ],
      },
    ],
  })
  .area('F', {
    id: 'priors_study',
    name: "Prior's study",
    description:
      'A dry, close room, as if the flood never reached it. Ledgers fill the shelves, a brazier stands full of cold ash, and on the writing desk lies an unfinished letter in a cramped hand.',
    referee_notes:
      'The study stayed dry because its door is sealed. The letter tells the party where the Hand and the bell are. A secret door in the south wall opens into the relic vault.',
    features: [
      {
        id: 'priors_desk',
        kind: 'treasure_cache',
        referee_notes: "The coins are the prior's household money.",
        description: "The prior's writing desk has a row of narrow drawers with tarnished brass pulls.",
        coins: { gp: 80 },
        magic_item_ids: ['potion_of_healing'],
      },
      {
        id: 'unsent_letter',
        kind: 'custom',
        description:
          "The letter is addressed to the bishop. 'The water rises every day. I have hung Mercy in the low tower, where no thief can reach her, and the Hand lies in the vault beneath this room. I will not leave them.' It is signed Hadric Vole, Prior.",
      },
    ],
  })
  .area('U', {
    id: 'relic_vault',
    name: 'Relic vault',
    description:
      'A small vault walled in blue tile. On a marble shelf sits a casket of silver and crystal, and inside it is a withered hand wrapped in gold wire. A heavy chest stands below the shelf.',
    description_when: [
      {
        condition: flagEquals('priory.hand', 'taken'),
        text: 'A small vault walled in cracked blue tile. A marble shelf holds an empty casket of silver and crystal. A heavy chest stands below the shelf.',
      },
    ],
    referee_notes:
      "Opening or forcing either door of the vault can spring its trap, a heavy dart from a hole between the tiles. It strikes the first character in the marching order, or the character who forced the door. Opening the casket can spring its own trap, a jet of scalding steam from the pipe in the shelf. Taking the Hand out brings three skeletons, the vault's last guardians, out of the walls. Once the prior is at rest, only their bones fall out. The door in the south wall isn't locked.",
    trap: trap({ kind: 'room', trigger: 'open', damage_dice: '1d8', save: save('wands') }),
    features: [
      {
        id: 'reliquary_casket',
        kind: 'treasure_cache',
        description:
          'A casket of silver and crystal sits on the marble shelf. A thin pipe runs from its base into the shelf.',
        item_ids: ['hand_of_saint_corvane'],
        trap: trap({ kind: 'treasure', trigger: 'open', damage_dice: '1d6', save: save('breath', 'half') }),
      },
      {
        id: 'offering_chest',
        kind: 'treasure_cache',
        referee_notes:
          "The coins are pilgrims' offerings. The scroll is sealed with the priory's lantern seal.",
        description:
          "A heavy oak chest bound with brass stands below the shelf, its lid stamped with the priory's lantern.",
        coins: { gp: 200 },
        magic_item_ids: ['scroll_of_protection_from_undead'],
      },
    ],
  })
  .area('T', {
    id: 'sunken_flags',
    name: 'Sunken flagstones',
    description:
      'The processional way dips here, and the flagstones sag toward the middle, as if the ground beneath them has washed away.',
    description_when: [
      {
        condition: trapState(DUNGEON, 2, 'sunken_flags', 'sprung'),
        text: 'The processional way dips here. The flagstones in the middle have sunk into a shallow pit. The earth beneath them has washed away.',
      },
    ],
    referee_notes:
      'The ground under the flagstones has washed away. When the trap springs, the floor drops the first character in the marching order into a shallow pit.',
    trap: trap({ kind: 'room', trigger: 'enter', damage_dice: '1d4', fall_feet: 10 }),
  })
  .area('X', {
    id: 'midden',
    name: 'Midden',
    description:
      'A reeking pit under the refectory, where the brothers threw their kitchen waste. A square of grey light shows high overhead. Long-bodied things move through the refuse.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 2, 'midden', 'gone'),
        text: 'A reeking pit under the refectory, where the brothers threw their kitchen waste. A square of grey light shows high overhead.',
      },
    ],
    referee_notes:
      'A party that comes down the trapdoor from the refectory lands here, in the refuse among the centipedes.',
    encounter: monsters([['centipede_giant', 2]]),
  })
  .area('Q', {
    id: 'cistern',
    name: 'Cistern',
    description:
      'A vaulted cistern flooded knee-deep with black water. The floor is slimy underfoot, and a broken chute high in the north wall drips into the pool. Big pale shapes float at the surface, watching you.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 2, 'cistern', 'gone'),
        text: 'A vaulted cistern flooded knee-deep with black water. The floor is slimy underfoot, and a broken chute high in the north wall drips into the pool.',
      },
    ],
    referee_notes:
      'The chute from the broken stair drops into this pool. The locked gate in the west wall opens when the sluice runs.',
    encounter: monsters([['toad_giant', '1d3']]),
    features: [
      {
        id: 'drowned_purse',
        kind: 'treasure_cache',
        description: 'A purse lies on the bottom of the cistern, its strings still knotted.',
        description_emptied: 'An empty purse lies on the bottom of the cistern, its strings loose.',
        coins: { sp: 200 },
      },
    ],
  })
  .area('W', {
    id: 'sluice_room',
    name: 'Sluice room',
    description:
      'A great wooden winch fills this room. The chains run through a slot in the floor, drawn tight. You hear water beating against something below. The iron pawl that holds the winch is rusted almost through.',
    description_when: [
      {
        condition: flagEquals('priory.sluice', 'open'),
        text: 'A great wooden winch fills this room. Its chains have run out through a slot in the floor. You hear water moving below. The iron pawl that held the winch has snapped.',
      },
    ],
    referee_notes:
      "The winch holds the sluice shut. When the party turns it, the rotten pawl gives way, the flooded stair drains, and the gate to the cistern opens. It works once, and the party can't undo it.",
    features: [
      {
        id: 'winch',
        kind: 'custom',
        description: 'The winch stands as tall as a man, with worn wooden bars to turn it by.',
        description_when: [
          {
            condition: flagEquals('priory.sluice', 'open'),
            text: 'The winch stands as tall as a man. Its drum is bare, and its worn wooden bars spin at a touch.',
          },
        ],
        use: featureUse({ id: 'turn_winch', label: 'Turn the winch', shown_when: [SLUICE_SHUT] }),
      },
    ],
  })
  .area('M', {
    id: 'fungus_gallery',
    name: 'Fungus gallery',
    description:
      'Pale mushrooms as tall as a man crowd this damp passage. Their caps are beaded with water, and the air tastes of earth.',
    encounter: monsters([['shrieker', 2]]),
  })
  .area('Y', {
    id: 'flooded_stair',
    name: 'Flooded stair',
    description:
      'A square landing at the head of a stair that goes down into black water. The water stands level with the top step and never ripples. Tide marks on the walls show where it once stood higher, and lower.',
    description_when: [
      {
        condition: flagEquals('priory.sluice', 'open'),
        text: 'A square landing at the head of a stair that goes down into the dark. The water has drained away, and weed hangs from the wet walls. Tide marks show how high the water once stood.',
      },
    ],
    referee_notes:
      'This is the stair to the Drowned Belfry, flooded to the roof. It stays full until the sluice runs, and nobody can swim down it.',
  })
  .area('G', {
    id: 'gnawed_niche',
    name: 'Gnawed niche',
    description:
      'A low burial chamber that stinks of rot. Bones lie cracked open and sucked clean. Coins glint among them.',
    description_when: [
      {
        condition: flagEquals('priory.niche', 'emptied'),
        text: 'A low burial chamber that stinks of rot. Bones lie cracked open and sucked clean.',
      },
    ],
    referee_notes:
      "The ghoul isn't a brother of the priory. The bell doesn't call it, and it doesn't crumble when the prior falls. It came for the dead and stayed to feed.",
    encounter: monsters([['ghoul', 1]]),
    features: [
      {
        id: 'gnawed_bones',
        kind: 'treasure_cache',
        description: "Among the bones: scattered gold, a sapphire, and a dagger whose blade hasn't rusted.",
        description_emptied: 'The bones are cracked and sucked clean, and nothing glints among them.',
        coins: { gp: 150 },
        magic_item_ids: ['dagger_plus_1'],
        valuables: [valuable('gem', 'Sapphire', 100, 0, undefined, 'niche_sapphire')],
      },
    ],
  })
  .area('O', {
    id: 'lower_ossuary',
    name: 'Lower ossuary',
    description:
      'Bones are packed into the walls here like stones in a dry-stone wall: long bones and skulls set in patterns of crosses and wheels. A stair climbs into the dark in the east.',
    referee_notes:
      "The newer wheel of small skulls is where the Drain Folk bury their own dead, each with a coin for the journey. A party that takes the coins loses the kobolds' help if they hear of it.",
    treasure: { letters: ['Q', 'S'], unguarded: false },
    features: [
      {
        id: 'bone_wheel',
        kind: 'custom',
        description:
          'One wheel of skulls is newer than the rest. The skulls are small, and each one has a single coin pressed into its mouth.',
      },
    ],
  })
  .area('K', {
    id: 'tilted_crypt',
    name: 'Tilted crypt',
    description:
      'A crypt of plain coffins, all slid against the west wall in a jumble. A wide crack runs up the west wall, and cold, wet air breathes out of it.',
    referee_notes:
      'The crack in the west wall is a passage to the fallen gallery in the Drowned Belfry. It is the way down that needs no sluice.',
    features: [
      {
        id: 'sloping_floor',
        kind: 'construction_trick',
        description:
          'The whole floor tilts down toward the west, so gently that only a careful eye notices. Everything loose has crept toward the crack, and the crack goes down a long way.',
      },
    ],
  });

level2
  .door([4, 3], 'east')
  .open([5, 3], 'east')
  .open([3, 4], 'south')
  .door([3, 8], 'south')
  .door([4, 12], 'east', { stuck: true })
  .door([11, 4], 'south')
  .open([11, 11], 'south')
  .open([17, 3], 'east')
  .door([19, 3], 'east', { stuck: true })
  .door([22, 5], 'south', { stuck: true })
  .open([22, 11], 'south')
  .open([24, 3], 'east')
  .door([25, 3], 'east', {
    requires: gate(hasItem('priors_iron_key'), {
      refusal:
        'A heavy oak door, banded with iron, with a keyhole shaped like a bell. It has no handle, and it will not move.',
      success: 'The iron key turns with a grinding click, and the door swings open on dry air.',
    }),
  })
  .door([27, 4], 'south', { kind: 'secret' })
  .door([27, 8], 'south')
  .open([27, 11], 'south')
  .join('T', '.')
  .open([5, 13], 'south')
  .door([5, 15], 'south', { stuck: true })
  .door([6, 17], 'east', { locked: true })
  .open([7, 17], 'east')
  .open([12, 17], 'east')
  .open([13, 17], 'east')
  .open([15, 13], 'south')
  .open([15, 14], 'south')
  .open([19, 13], 'south')
  .open([19, 14], 'south')
  .door([19, 18], 'south')
  .open([19, 19], 'south')
  .door([22, 21], 'east')
  .open([23, 21], 'east')
  .open([25, 13], 'south')
  .door([25, 15], 'east', { stuck: true })
  .door([25, 17], 'south')
  .feature({
    id: 'goblin_pouch',
    kind: 'treasure_cache',
    cell: [22, 8],
    description: 'A dead goblin lies curled in the passage with a pouch still tied at its belt.',
    description_emptied: 'A dead goblin lies curled in the passage with an empty pouch at its belt.',
    coins: { sp: 30 },
  })
  .transition({
    kind: 'stairs_up',
    position: [3, 3],
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [3, 3],
    to_facing: 'east',
  })
  .transition({
    kind: 'stairs_up',
    position: [27, 22],
    to_dungeon_id: DUNGEON,
    to_level_number: 1,
    to_position: [27, 22],
    to_facing: 'west',
  })
  .transition({
    kind: 'stairs_down',
    position: [19, 16],
    to_dungeon_id: DUNGEON,
    to_level_number: 3,
    to_position: [19, 16],
    to_facing: 'south',
    requires: gate(flagEquals('priory.sluice', 'open'), {
      refusal:
        'Black water fills the stairwell to the top step, cold and still. The tide marks say it has been drained before.',
      success: 'The stair runs down wet and stinking where the water stood, and weed hangs from the walls.',
    }),
  })
  .transition({
    kind: 'passage',
    position: [18, 22],
    side: 'west',
    to_dungeon_id: DUNGEON,
    to_level_number: 3,
    to_position: [24, 20],
    to_facing: 'west',
  });

// ---------------------------------------------------------------------------------------------
// Level 3 key.

level3
  .area('S', {
    id: 'belfry_stair',
    name: 'Foot of the flooded stair',
    description:
      'The stair ends in a chamber still ankle-deep in water. Weed and drowned rushes cling to every surface. You can hear the bell clearly now, slow and patient, somewhere to the south.',
    description_when: [
      {
        condition: flagEquals('priory.prior', 'laid_to_rest'),
        text: 'The stair ends in a chamber still ankle-deep in water. Weed and drowned rushes cling to every surface. The bell to the south is silent.',
      },
    ],
    referee_notes:
      'The sluice gate holds the water in the stair above. A party that came down through the crack in the tilted crypt finds the gate shut until somebody turns the winch in the sluice room.',
    features: [
      {
        id: 'sluice_gate',
        kind: 'custom',
        description:
          'An iron sluice gate closes the foot of the stair. Black water seeps round its edges. Chains run from the gate up into the roof.',
        description_when: [
          {
            condition: flagEquals('priory.sluice', 'open'),
            text: 'An iron sluice gate stands open at the foot of the stair. Weed hangs from the gate.',
          },
        ],
      },
    ],
  })
  .area('N', {
    id: 'drowned_nave',
    name: 'Drowned nave',
    description:
      'The lower church of the priory, sunk when the tower fell. Water stands knee-deep between thick pillars. Pews float upside down, and robed figures stand among them in the water, motionless, facing the altar.',
    description_when: [
      {
        condition: keyedGroup(DUNGEON, 3, 'drowned_nave', 'gone'),
        text: 'The lower church of the priory, sunk when the tower fell. Water stands knee-deep between thick pillars. Pews float upside down.',
      },
    ],
    referee_notes:
      'The robed figures are drowned brothers. They stand facing the altar until the party comes in, then turn and wade toward the party.',
    encounter: monsters([['zombie', 3]], { stance: 'attacks', party_aware: true }),
  })
  .area('C', {
    id: 'sacristy',
    name: 'Sacristy',
    description:
      'The vestry where the priests robed for the lower church. A tall chest of carved oak stands against the wall, its doors swollen shut. Moths have eaten the vestments that hang beside it.',
    description_when: [
      {
        condition: flagEquals('priory.vestment_chest', 'opened'),
        text: 'The vestry where the priests robed for the lower church. A tall chest of carved oak stands open against the wall. Moths have eaten the vestments that hang beside it.',
      },
    ],
    features: [
      {
        id: 'vestment_chest',
        kind: 'treasure_cache',
        referee_notes:
          'The contents lie under folded altar linen. The gold is in a bag, and the mace is flanged and wrapped in oilcloth.',
        description: "The chest's doors are swollen in their frames, and its hinges are crusted green.",
        description_emptied: "The chest's swollen doors hang open, and its hinges are crusted green.",
        coins: { gp: 100 },
        magic_item_ids: ['mace_plus_1'],
        valuables: [valuable('jewellery', 'Silver chalice', 250, 10, undefined, 'sacristy_chalice')],
        trap: trap({
          kind: 'treasure',
          trigger: 'open',
          affects: 'party',
          save: save('death'),
          condition: 'asleep',
          condition_duration_dice: '1d4',
          condition_duration_unit: 'turn',
        }),
      },
    ],
  })
  .area('R', {
    id: 'last_refuge',
    name: 'Last refuge',
    description:
      'A sealed room where some of the brothers hid from the flood. They are here still, seated in a row along the wall with their hands folded. Above them someone has scratched eleven names into the plaster, and a prayer.',
    referee_notes:
      "The brothers here walled themselves in and died waiting for the water to fall. The eleventh name on the wall is Hadric Vole's, struck through.",
    features: [
      {
        id: 'brothers_strongbox',
        kind: 'treasure_cache',
        referee_notes: 'The gems are the ones the brothers saved from the treasury.',
        description: 'A small iron strongbox stands under the bench, its lid dull with damp.',
        coins: { pp: 20 },
        valuables: [
          valuable('gem', 'Garnet', 100),
          valuable('gem', 'Garnet', 100),
          valuable('gem', 'Topaz', 250),
        ],
      },
    ],
  })
  .area('G', {
    id: 'fallen_gallery',
    name: 'Fallen gallery',
    description:
      'Part of the bell tower lies along this gallery where it fell, a ramp of masonry and broken beams. The east wall is a heap of rubble, and through the gaps in it you can see up into the crypts.',
    referee_notes:
      'This is the way in from the tilted crypt in the Crypts, for a party that never drained the stair. It reaches the bell pit without passing through the choir.',
    features: [
      {
        id: 'key_stone',
        kind: 'construction_trick',
        description:
          'The ramp of fallen masonry looks ready to slide. The blocks have settled, each wedged fast against the next. The ramp bears your weight.',
      },
    ],
  })
  .area('H', {
    id: 'choir',
    name: 'Choir',
    description:
      'Rows of carved choir stalls lean over a floor of rotten planks, and water slaps against the boards from beneath. Great double doors in the south wall are carved with a bell and the word MERCY.',
    referee_notes: 'The double doors in the south wall open onto the bell pit.',
    trap: trap({
      kind: 'room',
      trigger: 'enter',
      sprung_text:
        'The planks give way with a wet crack. Whoever leads falls through into black water, chest-deep, and climbs out soaked and cold.',
      found_text:
        'The planks down the middle of the choir are soft with rot. Under the stalls, along the walls, the boards still bear weight.',
      manual:
        'The planks give way under the first character in the marching order, who drops chest-deep into the water below. That character loses any torch or lantern they carry, and the party takes one round to haul them out.',
    }),
  })
  .area('B', {
    id: 'bell_pit',
    name: 'The bell pit',
    description:
      'The tower fell here and drove its bell through the floor of the church. Mercy lies on her side in a pool of black water: a bronze bell as tall as two men, green with age, her tongue still hanging inside her. Robed shapes stand around her in the water, and one of them wears the silver chain of a prior.',
    description_when: [
      {
        condition: flagEquals('priory.tongue', 'taken'),
        text: 'The tower fell here and drove its bell through the floor of the church. Mercy lies on her side in a pool of black water: a bronze bell as tall as two men, green with age and empty inside.',
      },
      {
        condition: keyedGroup(DUNGEON, 3, 'bell_pit', 'gone'),
        text: 'The tower fell here and drove its bell through the floor of the church. Mercy lies on her side in a pool of black water: a bronze bell as tall as two men, green with age, her tongue still hanging inside her.',
      },
    ],
    referee_notes:
      'The prior is ready for the party when it comes in. He fights until he is destroyed or turned, and then the bell stops for good. The other two crumble when the fight ends. If he falls while they still stand, they fight on with no referee, and you can end the encounter there.',
    encounter: monsters(
      [
        ['drowned_prior', 1],
        ['zombie', 2],
      ],
      { aware: true, stance: 'attacks' },
    ),
    features: [
      {
        id: 'inside_the_bell',
        kind: 'treasure_cache',
        description:
          "The tongue of the bell, an iron clapper as long as a man's arm, hangs from a rusted staple. It comes free with a hard pull.",
        description_emptied: 'A rusted staple hangs empty inside the bell.',
        item_ids: ['tongue_of_mercy'],
      },
      {
        id: 'priors_hoard',
        kind: 'treasure_cache',
        referee_notes:
          'The shield has a lantern boss. The chain of office is the one the drowned prior wears.',
        description:
          "Rotten bags lie in the black water at the drowned prior's feet, and a round shield shows under the surface.",
        description_emptied: 'Empty bags rot in the black water beside the bell.',
        description_when: [
          {
            condition: keyedGroup(DUNGEON, 3, 'bell_pit', 'gone'),
            text: 'Rotten bags lie in the black water beside the bell, and a round shield shows under the surface.',
          },
        ],
        coins: { gp: 600, sp: 1000 },
        magic_item_ids: ['shield_plus_1'],
        valuables: [valuable('jewellery', "Prior's chain of office", 400, 20, "the prior's chain of office")],
      },
      {
        id: 'mercy',
        kind: 'custom',
        description: 'Letters run around the lip of the bell: I CALL THE FAITHFUL HOME.',
      },
    ],
  });

level3
  .open([7, 9], 'east')
  .door([6, 9], 'east', { stuck: true })
  .door([4, 10], 'south', { kind: 'secret' })
  .door([4, 14], 'south')
  .open([16, 12], 'east')
  .open([19, 14], 'south')
  .open([13, 12], 'south')
  .open([13, 13], 'south')
  .open([16, 15], 'east')
  .open([17, 15], 'east')
  .door([13, 16], 'south')
  .open([13, 17], 'south')
  .door([19, 17], 'south', { stuck: true })
  .open([18, 21], 'east')
  .open([20, 21], 'east')
  .transition({
    kind: 'stairs_up',
    position: [19, 16],
    to_dungeon_id: DUNGEON,
    to_level_number: 2,
    to_position: [19, 16],
    to_facing: 'north',
    requires: gate(flagEquals('priory.sluice', 'open'), {
      refusal: 'An iron sluice gate closes the foot of the stair. Black water seeps round its edges.',
    }),
  })
  .transition({
    kind: 'passage',
    position: [24, 20],
    side: 'east',
    to_dungeon_id: DUNGEON,
    to_level_number: 2,
    to_position: [18, 22],
    to_facing: 'east',
  });

// ---------------------------------------------------------------------------------------------
// Wandering monsters. The goblins stop wandering once Gashnak is beaten, the dead once the prior is at rest, and the
// kobolds once their warren is empty.

const undercroftTable = wanderingTable('priory_undercroft', 'The Undercroft', 1, [
  [1, 3, 'Giant rats', 'giant_rat', '1d6'],
  [4, 6, 'Red Thumb goblins', 'goblin', '1d4', GASHNAK_LEADS],
  [7, 8, 'Drain Folk kobolds', 'kobold', '1d6', keyedGroup(DUNGEON, 1, 'drain_warren', 'present')],
  [9, 10, 'Fire beetles', 'fire_beetle', '1d2'],
  [11, 12, 'Stirges', 'stirge', '1d4'],
  [13, 14, 'Skeletons', 'skeleton', '1d3', PRIOR_WALKS],
  [15, 17, 'Giant centipedes', 'centipede_giant', '1d3'],
  [18, 18, 'Rival adventurers', 'npc:basic', 3],
  [19, 20, 'Wreck robbers', 'bandit', '1d4'],
]);

const cryptTable = wanderingTable('priory_crypts', 'The Crypts', 2, [
  [1, 4, 'Skeletons', 'skeleton', '1d4', PRIOR_WALKS],
  [5, 7, 'Zombies', 'zombie', '1d2', PRIOR_WALKS],
  [8, 9, 'Giant centipedes', 'centipede_giant', '1d4'],
  [10, 11, 'Oil beetle', 'oil_beetle', 1],
  [12, 13, 'Giant rats', 'giant_rat', '2d4'],
  [14, 15, 'Red Thumb goblins', 'goblin', '1d4', GASHNAK_LEADS],
  [16, 17, 'Fire beetles', 'fire_beetle', '1d3'],
  [18, 18, 'Ghoul', 'ghoul', 1],
  [19, 19, 'Rival adventurers', 'npc:basic', 3],
  [20, 20, 'Giant toad', 'toad_giant', 1],
]);

const belfryTable = wanderingTable('priory_belfry', 'The Drowned Belfry', 3, [
  [1, 6, 'Drowned brothers', 'zombie', '1d3', PRIOR_WALKS],
  [7, 10, 'Skeletons', 'skeleton', '1d4', PRIOR_WALKS],
  [11, 13, 'Giant toads', 'toad_giant', '1d2'],
  [14, 15, 'Oil beetles', 'oil_beetle', '1d2'],
  [16, 17, 'Ghoul', 'ghoul', 1],
  [18, 20, 'Fire beetles', 'fire_beetle', '1d3'],
]);

// ---------------------------------------------------------------------------------------------
// The adventure.

const drownedPrior = {
  id: 'drowned_prior',
  name: 'Drowned Prior',
  display_name: 'robed corpse',
  display_name_plural: 'robed corpses',
  family_id: 'zombie',
  page: '',
  // The players meet a robed corpse, and learn whose it is from the prior's letter.
  intro:
    "A drowned corpse in a prior's rotting robe, with a silver chain of office on its chest. Black water runs from its sleeves.",
  player_intro:
    'A drowned corpse in a rotting robe, with a silver chain on its chest. Black water runs from its sleeves.',
  ac: 7,
  ac_ascending: 12,
  ac_alternates: [],
  attack_roll_required: true,
  hit_dice: { count: 3, die: 8, modifier: 0, asterisks: 0, average_hp: 13, fixed_hp: null },
  attacks: [
    {
      attacks: [
        {
          count: 1,
          name: 'drowning grip',
          damage: '1d8',
          fixed_damage: null,
          fixed_damage_options: [],
          by_weapon: false,
          by_weapon_modifier: 0,
          effects: [],
        },
      ],
      use: 'primary',
    },
  ],
  thac0: 17,
  attack_bonus: 2,
  movement: [{ rate_feet: 60, encounter_rate_feet: 20, descriptor: null }],
  saves: { values: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 }, save_as: '3' },
  morale: 12,
  morale_alternates: [],
  alignment: { options: ['chaotic'], usual: null },
  xp: 35,
  xp_notes: [],
  number_appearing: {
    dungeon: { dice: null, fixed: 1, see_below: false },
    lair: { dice: null, fixed: 1, see_below: false },
  },
  treasure: { letters: [], parenthetical: [], extra_gp: 0, multiplier: 1, special: [], see_below: false },
  abilities: [
    {
      tag: 'undead',
      name: 'Undead',
      prose:
        'Makes no noise until it attacks. Immune to effects that affect living creatures, and to mind-affecting spells such as charm, hold, and sleep.',
      manual: true,
      params: {},
    },
  ],
  defenses: {
    harmed_only_by: [],
    reductions: [],
    energy: {},
    condition_immunities: ['poisoned', 'charmed', 'asleep'],
  },
  categories: ['undead'],
  overrides_applied: [],
};

const gear = (id, name) => ({
  item_type: 'gear',
  id,
  name,
  cost_gp: 0,
  lot_size: 1,
  capacity_coins: null,
  combat: null,
  params: {},
  overrides_applied: [],
});

const areaEntered = (level_number, area_id) => ({
  pattern_type: 'area_entered',
  dungeon_id: DUNGEON,
  level_number,
  area_id,
});
const clause = (pattern, conditions = []) => ({ pattern, conditions });
const objective = (id, name, when, extra = {}) => ({
  id,
  name,
  when,
  hidden: false,
  reveal_when: null,
  narrative: narrative(extra.narrative),
  ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'narrative')),
});
const triggerSpec = (id, when, consequences, beats, extra = {}) => ({
  id,
  when,
  conditions: [],
  repeatable: false,
  consequences,
  narrative: narrative(beats),
  ...extra,
});
const setFlag = (key, value) => ({ command_type: 'set_flag', source: null, key, value });
// Clears a room of the monsters keyed to it, whether or not the party has met them.
const clearRoom = (level_number, area_id) => ({
  command_type: 'resolve_area',
  source: null,
  dungeon_id: DUNGEON,
  level_number,
  area_id,
});
// Opens a door for good. A door that was stuck doesn't stick again if somebody shuts it.
const openDoor = (level_number, [x, y], direction, state) => ({
  command_type: 'set_door_state',
  source: null,
  dungeon_id: DUNGEON,
  level_number,
  x,
  y,
  direction,
  open: true,
  wedged: null,
  discovered: null,
  unlocked: null,
  ...state,
});
// A trigger that opens the stuck doors of a room for good once the party has been inside. A stuck door sticks again
// each time it swings shut, and these are on the ways that a party goes more than once. It has no
// text, because the referee reads which door it opens from the trigger, and the players see the door stand open.
const doorFreed = (id, level_number, area_id, doors) =>
  triggerSpec(
    id,
    areaEntered(level_number, area_id),
    doors.map(([cell, direction]) => openDoor(level_number, cell, direction, { unstuck: true })),
    {},
  );
// A trigger that sets a flag when the party takes an item, or a valuable with an id, and tells nobody.
const takenSpec = (id, item_id, key, value) =>
  triggerSpec(id, { pattern_type: 'item_acquired', item_id }, [setFlag(key, value)], {});

const payload = {
  name: 'The Drowned Bell',
  author: 'Produced by Slophaus Games, with the assistance of AI: Claude Fable 5.2 and Claude Opus 5.6.',
  document_version: '1.0',
  description:
    "On still nights, the people of Hollin Ferry hear a bell tolling under the Grey Mere, from the sunken priory on Corvane's Holm. Since it began, the drowned dead have been seen walking on the causeway.",
  hooks: [
    "Mother Aldis of the temple of the Lantern asks you to bring back the drowned bell's tongue, so the temple can melt it down and end the tolling.",
    'Reeve Tamsin Hale pays 100 gp to whoever rids the Holm of Gashnak One-Ear, the hobgoblin whose goblins rob the ferry.',
    'The brothers of the priory kept a famous relic, the Hand of Saint Corvane. Nobody found it after the flood.',
  ],
  party: { min_level: 1, max_level: 1, min_size: 3, max_size: 6 },
  referee_sections: [
    section(
      'background',
      'The priory and the bell',
      prose(
        'The priory of Saint Corvane stood on the Holm for three hundred years. Its brothers kept a lantern burning in the bell tower to guide the ferry home, and its relic, the Hand of Saint Corvane, drew pilgrims from every shore of the Grey Mere.',
        "Two generations ago a wet spring raised the mere higher than anyone had seen it. The water came into the Crypts first, then the Undercroft. Prior Hadric Vole sent most of the brothers ashore, but he would not leave the priory's treasure. He hid the Hand in the vault below his study, hung the great bell, Mercy, low in the tower where no thief could reach her, and wrote to the bishop that he would stay. The tower fell in the night and drove the bell through the floor of the lower church, and the mere filled the church to its roof. The prior and the brothers who stayed with him drowned there.",
        "This summer the mere has fallen lower than anyone living remembers. A month ago the water in the drowned church dropped below the bell's lip, and on the first still night after, the bell rang. The prior rings it. He is a drowned thing now, and he calls his brothers back to the priory he would not leave. They rise from their niches and walk.",
        'In the years after the flood, looters from across the mere stripped what they could reach in the Undercroft. They gave up after one of them went down the broken stair and never came back.',
        "The Red Thumb goblins crossed to the Holm in the spring, before the bell, to rob the ferry and the eel traps from a den nobody would search. They have stayed, though they hate the noise. The Drain Folk kobolds lived in the priory's drains long before either.",
      ),
    ),
    section(
      'synopsis',
      'The adventure in brief',
      prose(
        'The party crosses to the Holm and works down through three levels to silence the bell.',
        [
          'What happens, in the order most parties meet it:',
          "In the Undercroft, the party meets the Red Thumb goblins and the Drain Folk kobolds. If the party talks with the kobolds, they tell where the Hand lies, where the prior's key is, and how to drain the flooded stair.",
          "Beating Gashnak One-Ear, whether he dies or flees, earns the reeve's bounty. His surviving goblins check morale, and flee the Holm if they fail. His chest holds the prior's iron key.",
          "In the Crypts, the key opens the prior's study, whose letter shows that the prior stayed with the bell. The Hand lies in the relic vault below the study.",
          'Turning the winch in the sluice room drains the flooded stair. The crack in the tilted crypt is a second way down.',
          'In the Drowned Belfry, the prior waits in the bell pit. Destroying or turning him silences the bell, and the tongue of the bell is the proof Mother Aldis wants.',
        ],
        'Each quest pays when the party comes back to Hollin Ferry with what it promised. The bell quest needs both the prior destroyed and the tongue of Mercy brought home, and completing it ends the adventure.',
      ),
    ),
    section(
      'running',
      'Running the Holm',
      prose(
        'Let the bell set the pace. Mention it now and then in the Undercroft, more often in the Crypts, and every turn in the Drowned Belfry. The players should want it to stop before they know what rings it.',
        'The kobolds are the key to the adventure. A party that kills them on sight has to find the Hand, the key, and the sluice by itself, and the adventure runs longer and harder. Give the players every chance to talk first.',
        "The bone hall and the warden's cell are the hardest fights in the Undercroft, and the bell pit is the hardest in the adventure. A party of three, or one without a cleric, should rest in Hollin Ferry before it goes down to the Drowned Belfry.",
      ),
    ),
    section(
      'approach',
      '',
      'The ferryman rows the party from Hollin Ferry to the landing stage on the Holm, and back again whenever it wants to go. He takes no fare. On the way out he talks about the Hand of Saint Corvane. From the water the party sees the roofless cloister and the stump of the tower, and near the Holm the drowned causeway shows as a line of stones just under the surface.',
    ),
    section(
      'aftermath',
      'After the bell',
      prose(
        "With the prior destroyed, the bell is silent, and every skeleton and zombie on the Holm crumbles. Hollin Ferry's temple bell rings again that night.",
        'If the party brings back the Hand, the temple sets it in a new niche, and the pilgrims begin to come again. If the party never beat Gashnak, the Red Thumbs creep back into the Undercroft within a month and the ferry is robbed again. If the party spared the kobolds, they ask it to speak for them in Hollin Ferry, so that they can sell eels at the market.',
        "The ledgers in the prior's study show that the priory owned land along the north shore. Whoever carries them to the bishop may start a quarrel over who owns it now.",
      ),
    ),
  ],
  roster: [
    npc(
      'mother-aldis',
      'Mother Aldis',
      'The priest of the temple of the Lantern in Hollin Ferry: old, stubborn, and frightened, and she hides the fright behind briskness. She wants the bell silenced and its tongue melted on her anvil, and she pays from the alms box. She believes the bell rings by itself, as a curse on the village.',
    ),
    npc(
      'tamsin-hale',
      'Reeve Tamsin Hale',
      'Runs Hollin Ferry and its ferry. Practical, and short of money. She wants Gashnak gone because his goblins rob the ferry, and she cares about the bell only because it keeps travellers away.',
    ),
    npc(
      'the-ferryman',
      'The ferryman',
      'Rows the party to the Holm and back, and talks the whole way. He saw the robed figures on the causeway himself, and he will not set foot on the Holm for any money.',
    ),
    npc(
      'nell-tarrow',
      'Nell Tarrow',
      "For hire as a torchbearer. An eel-catcher's daughter, quick on her feet and slow to complain. Goblins have emptied her family's traps since spring, and the family needs the coin. Her father is one of the two eel-men who saw the robed figures, so she keeps well back from the water.",
    ),
    npc(
      'bram-stott',
      'Bram Stott',
      'For hire as a fighter. He guarded the ferry until the goblins robbed it with him aboard. Gloomy, steady, and ashamed of that day. He saw the goblins drag a pilgrim over the side nine days ago, and he believes the man drowned.',
    ),
    npc(
      'osric-penn',
      'Osric Penn',
      prose(
        "A pilgrim whom the Red Thumbs dragged off the ferry nine days ago. They keep him roped and gagged under Gashnak's bed, and Hollin Ferry believes he drowned. He is weak, polite, and frightened of the bell, and he won't fight. He wants only to get back to Hollin Ferry.",
        [
          'What he knows:',
          'Gashnak has an iron key with a bow shaped like a bell, and no idea what it opens.',
          "A hidden door leads out of the warden's cell, and the goblins use it when they are frightened.",
          'The kobolds go hungry because the goblins steal their eels.',
        ],
      ),
    ),
    npc(
      'widow-marl',
      'Widow Marl',
      "The moneychanger. She pays fair prices for gems and jewellery and keeps her customers' business to herself. A pedlar has sold her goods that the goblins stole from the ferry, and she knows it.",
    ),
    npc(
      'gashnak',
      'Gashnak One-Ear',
      "The hobgoblin chief of the Red Thumbs, with a ragged left ear. Cruel to his goblins and careful of his own skin. He keeps the prior's iron key in his chest because it looks important, and he has no idea what it opens.",
    ),
    npc(
      'hadric-vole',
      'Prior Hadric Vole',
      "The last prior, who drowned in the flood rather than leave the priory's gold. The players see him only as a robed corpse wearing a prior's silver chain. He rings Mercy to call his brothers home, and he cannot speak or be reasoned with.",
    ),
    faction(
      'red-thumbs',
      'The Red Thumbs',
      'A goblin band led by Gashnak One-Ear, named for the red thumbprints they daub on walls. They rob the ferry and the eel traps and hide on the Holm, where nobody follows them. They bully the kobolds and fear the dead.',
    ),
    faction(
      'drain-folk',
      'The Drain Folk',
      prose(
        "A tribe of kobolds who have lived in the priory's drains since before the flood. The Drain Folk kobolds are hungry and afraid of the goblins, who steal their eels. They want the goblins gone and something to eat, and they trade what they know for either.",
        [
          'What they know:',
          "The Hand lies in a vault below the prior's study.",
          "The prior's iron key is in Gashnak's chest.",
          'The flooded stair can be drained from the sluice room.',
          'The "big-bell man" lives under the water and calls the dead.',
        ],
      ),
    ),
    faction(
      'drowned-brothers',
      'The drowned brothers',
      "The dead of the priory, raised by the bell: skeletons in the bone hall, the brothers' crypt, and the relic vault, and zombies in the founders' tomb and the Drowned Belfry. They attack the living on sight, and they crumble when the prior falls.",
    ),
    faction(
      'wreck-robbers',
      'The wreck robbers',
      "Bandits from across the mere who pick over the drowned boats along the Holm's shore. They come and go by boat, fight only for loot, and keep clear of the priory's lower levels.",
    ),
  ],
  town: {
    name: 'Hollin Ferry',
    description:
      "A huddle of reed-thatched houses and smokehouses on the shore of the Grey Mere. A flat-bottomed ferry crosses to Corvane's Holm and back. The temple of the Lantern stands at the top of the street. Its bell has hung silent since the drowned bell began to toll.",
    // Each place has a card of its own, so there is no line for it.
    services: [],
    offered_services: [
      {
        kind: 'outfitter',
        name: "Ostler's store",
        description:
          'The only shop on the street. Rope and lanterns hang from the rafters, and the mail and the blades are behind the counter.',
      },
      {
        kind: 'temple',
        name: 'The temple of the Lantern',
        description:
          'Mother Aldis keeps one lamp lit before the altar. She heals for an offering to the alms box, and she is brisk about it.',
      },
      {
        kind: 'money_changer',
        name: 'Widow Marl, moneychanger',
        description:
          'She weighs each coin on a brass scale by her window and pays out its worth in the coin you ask for.',
      },
      {
        kind: 'treasure_buyer',
        name: 'Widow Marl, gem buyer',
        description:
          "She turns each piece under a lens, names its price once, and keeps her customers' business to herself.",
      },
      {
        kind: 'hiring_hall',
        name: 'The Smoked Eel',
        description:
          'Beds, hot food, and a taproom where the eel-men sit out the evenings. Anyone in the village who will work for pay leaves word here.',
      },
    ],
    features: [
      feature({
        id: 'wat_tarrow',
        kind: 'custom',
        description:
          'Wat Tarrow the eel-catcher sits by the fire in the Smoked Eel, turning an empty mug in his hands.',
        // He has another answer once Gashnak is beaten, and the button is the same.
        uses: [
          featureUse({
            id: 'buy_drink',
            label: 'Buy Wat a drink',
            price: { value_cp: 50 },
            shown_when: [GASHNAK_LEADS],
            narrative: {
              success:
                'Wat drinks before he talks. "I saw them at dusk, on the old causeway. Two, in robes, up to their knees and in no hurry." He wipes his mouth. "Little scaly folk live in the priory drains. They were there before the flood, and they never robbed a trap of mine. It\'s the goblins that rob us."',
            },
          }),
          featureUse({
            id: 'buy_drink_after_gashnak',
            label: 'Buy Wat a drink',
            price: { value_cp: 50 },
            shown_when: [flagEquals('priory.gashnak', 'beaten')],
            narrative: {
              success:
                'Wat drinks before he talks. "I saw them at dusk, on the old causeway. Two, in robes, up to their knees and in no hurry." He wipes his mouth. "Little scaly folk live in the priory drains. They were there before the flood, and they never robbed a trap of mine. One-Ear\'s goblins did that. They have no chief now."',
            },
          }),
        ],
      }),
    ],
    referee_notes: prose(
      'Reeve Tamsin Hale runs Hollin Ferry, and Mother Aldis keeps its temple. Both want the Holm quiet: the reeve for the sake of the ferry, and Mother Aldis because the tolling has silenced her own bell.',
      'Two people here will go to the Holm for pay: Nell Tarrow and Bram Stott. Both answer the first time the party looks for retainers.',
      [
        'What the village knows, and will tell anyone who buys a drink at the Smoked Eel:',
        'The bell began a month ago, on the first still night after the mere fell low.',
        'Two eel-men saw robed figures walking on the drowned causeway at dusk, up to their knees in the water.',
        'Goblins have robbed the ferry and the eel traps along the north shore since spring.',
      ],
      'Nobody from the village has set foot inside the priory since the flood.',
    ),
    travel_turns: { [DUNGEON]: 3 },
    healing_prices: { cure_light_wounds: 20, raise_dead: 1000 },
    // A small village, so a search finds few people besides these two.
    retainers: retainers({
      applicants_dice: '1d4-2',
      candidates: [
        {
          id: 'nell-tarrow',
          name: 'Nell Tarrow',
          class_id: 'normal_human',
          item_ids: ['dagger', 'torch', 'tinder_box', 'sack_large'],
        },
        {
          id: 'bram-stott',
          name: 'Bram Stott',
          class_id: 'fighter',
          item_ids: ['chainmail', 'shield', 'spear', 'hand_axe', 'backpack', 'rations_standard', 'waterskin'],
        },
      ],
    }),
  },
  characters: [
    // The goblins took everything he had, and he keeps no experience, because the party is taking him home.
    character({
      id: 'osric-penn',
      name: 'Osric Penn',
      class_id: 'normal_human',
      hit_points: 2,
      alignment: 'lawful',
      item_ids: [],
      xp_share_pct: 0,
    }),
  ],
  dungeons: [
    {
      id: DUNGEON,
      name: "The priory on Corvane's Holm",
      description:
        "Corvane's Holm is a low island of reeds and fallen walls, a long pull across the Grey Mere from Hollin Ferry. The priory's cloister stands roofless, and at its west end the stump of the bell tower ends in a ragged crown of stone. Grey water fills every hollow in the ground. A path of old flagstones runs up from the shore to the gatehouse.",
      referee_notes: prose(
        'The priory has three levels under its ruins: the Undercroft, where the goblins and the kobolds live; the Crypts below it; and the Drowned Belfry at the bottom, where the prior rings the bell.',
        [
          'The ways down:',
          'The night stair, in the north-west of the Undercroft, comes out at the foot of the night stair in the Crypts.',
          'The stair in the bone hall comes out in the lower ossuary.',
          'The trapdoor in the refectory drops into the midden.',
          'When the trap at the crack in the broken stair springs, the party falls into the cistern.',
          'The flooded stair leads to the Drowned Belfry once the sluice has run.',
          'The crack in the tilted crypt leads to the fallen gallery in the Drowned Belfry, with no sluice needed.',
        ],
        "The bell is the adventure's clock. The party hears it on every level, louder the deeper it goes, and it stops for good when the prior falls.",
      ),
      levels: [
        level1.build({
          entrance: [14, 23],
          name: 'The Undercroft',
          description:
            'Low vaults of grey stone run under the ruined cloister, their joints furred with green. The floor is worn into hollows where the brothers walked, and water stands in every one.',
          referee_notes: prose(
            [
              'What every room on this level shares:',
              'Walls and vaults: grey stone, wet at the joints.',
              'Doors: oak, swollen with damp. Several stick.',
              "Light: none, except the goblins' cookfire in the guardroom and the glow of the fire beetles in the kitchen.",
              'Sound: dripping water, and every few turns a single note of the bell from far below.',
            ],
            "Two small factions share the Undercroft. The Red Thumb goblins hold the guardroom, the dorter, and the warden's cell. The Drain Folk kobolds live in the warren in the north-east and keep out of the goblins' way.",
          ),
          wandering: { chance_in_six: 1, interval_turns: 2, table: undercroftTable },
          guidance:
            'The Undercroft is damp, close, and lived in. Wherever the Red Thumbs have been, describe their mess: fish bones, smoke, and red thumbprints at goblin height. Play the goblins as bullies who turn cowardly when hurt, and the kobolds as thin, frightened, and eager to be useful. Every few turns, mention the bell, a single muffled note from below, felt through the floor more than heard. Never say what rings it.',
        }),
        level2.build({
          name: 'The Crypts',
          description:
            'These are the crypts of the priory, below the Undercroft, where the brothers were laid to rest.',
          referee_notes: prose(
            [
              'What every room on this level shares:',
              'Walls: dressed stone, cut with burial niches in the crypts and bare in the passages.',
              'Air: cold and dry in the north. The midden reeks, and in the south water seeps through the walls and floods the cistern.',
              "Doors: oak bound with iron. Several stick, and the door to the prior's study has no handle.",
              'Light: none.',
            ],
            'The skeletons and zombies here were brothers of the priory. They rise because the bell calls them, and they crumble when the prior falls.',
            'The sluice drains the flooded stair to the Drowned Belfry, and nothing else does.',
          ),
          wandering: { chance_in_six: 1, interval_turns: 2, table: cryptTable },
          guidance:
            'The Crypts are quiet and cold, dry in the north and wet in the south, where water seeps in. The dead here are mindless and never talk. The bell is louder here, and the players should begin to feel that it is calling to someone.',
        }),
        level3.build({
          name: 'The Drowned Belfry',
          description:
            'Black water stands everywhere down here, and it hides the floor. The tolling of the bell fills the dark, slow and close, and each note trembles on the surface of the water.',
          referee_notes: prose(
            [
              'What every room on this level shares:',
              'Water: ankle-deep at the stair, knee-deep in the church, black and cold.',
              'Walls: carved stone, slick with weed.',
              'Light: none.',
              'Sound: the bell tolls once each turn until the prior falls.',
            ],
            'This is the lower church of the priory, which sank when the bell tower fell. The prior and his drowned brothers are here, and so is the bell.',
          ),
          wandering: { chance_in_six: 1, interval_turns: 2, table: belfryTable },
          guidance:
            'Everything here is wet, dark, and slow. Water hides the floor, so describe every step as uncertain. The prior is no thinking villain: he is a drowned miser who cannot let go of his bell and his gold. When he falls, the bell stops, and the silence afterward should feel enormous.',
        }),
      ],
    },
  ],
  monsters: [
    drownedPrior,
    named('hobgoblin', {
      id: 'gashnak',
      name: 'Gashnak One-Ear',
      display_name: 'Gashnak One-Ear',
      display_name_plural: 'Gashnak One-Ears',
      family_id: 'hobgoblin',
      player_intro: 'A big hobgoblin with a ragged stump where his left ear was.',
    }),
  ],
  items: [
    gear('priors_iron_key', "Prior's iron key"),
    gear('hand_of_saint_corvane', 'Hand of Saint Corvane'),
    gear('tongue_of_mercy', 'Tongue of Mercy'),
  ],
  spells: [],
  triggers: [
    triggerSpec('landing', { pattern_type: 'dungeon_entered', dungeon_id: DUNGEON }, [], {
      fired:
        'The party has landed on the Holm. Describe the bell: one note, felt through the soles of the feet.',
      journal:
        "The ferry grounds at the landing stage of Corvane's Holm. As you step ashore, a bell tolls once, somewhere beneath your feet.",
    }),
    // It fires only for kobolds who are there to talk, and only while the Hand still lies where they say.
    triggerSpec(
      'drain_folk_talk',
      areaEntered(1, 'drain_warren'),
      [],
      {
        fired:
          "The kobolds will talk if the party lets them. They know where the Hand lies, that the prior's key went into Gashnak's chest, and how to drain the flooded stair.",
        journal:
          "The kobolds jabber in broken Common. The Red Thumbs stole their eels. The man of the great bell lies under the water. The brothers' shining hand sleeps beneath the old prior's room. The prior's key went into the goblin chief's box.",
      },
      {
        conditions: [
          keyedGroup(DUNGEON, 1, 'drain_warren', 'present'),
          flagEquals('priory.hand', 'taken', { negate: true }),
        ],
      },
    ),
    triggerSpec(
      'gashnak_falls',
      { pattern_type: 'monster_defeated', template_id: 'gashnak' },
      [
        setFlag('priory.gashnak', 'beaten'),
        { command_type: 'join_party', source: null, character_ref: 'osric-penn' },
      ],
      {
        fired:
          "Gashnak is dead, or he has fled the Holm for good. The surviving goblins check morale at a penalty. If they fail, they flee too, and you clear their rooms. Osric Penn, the pilgrim under his bed, joins the party if he hasn't already.",
        journal: 'Gashnak One-Ear is beaten, and the Red Thumbs have no chief.',
      },
    ),
    // His rescue has its own trigger, so the journal is right when the referee adds him by hand too. The flag keeps
    // the last trigger from thanking the party after his death.
    triggerSpec(
      'pilgrim_freed',
      { pattern_type: 'member_joined', character_ref: 'osric-penn', kind: null },
      [setFlag('priory.pilgrim', 'freed')],
      {
        fired:
          "Osric Penn is free. He won't fight, and he leaves the party when it gets back to Hollin Ferry.",
        journal:
          'You cut Osric Penn free of his ropes. The Red Thumbs dragged the pilgrim off the ferry nine days ago. He has lain listening to the bell ever since. He asks you to see him safe to Hollin Ferry.',
      },
    ),
    triggerSpec(
      'pilgrim_dies',
      { pattern_type: 'member_died', character_ref: 'osric-penn' },
      [setFlag('priory.pilgrim', 'dead')],
      {
        fired: 'Osric Penn is dead. His body stays in the party until you remove it.',
        journal: 'Osric Penn is dead. He wanted only to see Hollin Ferry again.',
      },
    ),
    triggerSpec(
      'pilgrim_home',
      { pattern_type: 'town_entered' },
      [{ command_type: 'leave_party', source: null, character_ref: 'osric-penn' }],
      {
        fired: 'Osric Penn is safe in Hollin Ferry and has left the party.',
        journal:
          'Osric Penn thanks each of you by name on the landing stage. Then he walks up the street to the temple to sleep.',
      },
      { conditions: [flagEquals('priory.pilgrim', 'freed')] },
    ),
    triggerSpec('bell_louder', { pattern_type: 'level_entered', dungeon_id: DUNGEON, level_number: 2 }, [], {
      journal: 'In the crypts the tolling is louder, slow and regular, like a summons.',
    }),
    triggerSpec(
      'sluice_runs',
      { pattern_type: 'feature_used', dungeon_id: DUNGEON, level_number: 2, feature_id: 'winch' },
      [setFlag('priory.sluice', 'open'), openDoor(2, [6, 17], 'east', { unlocked: true })],
      {
        fired:
          'The sluice has run. The flooded stair is now open, and so is the gate between the sluice room and the cistern.',
        journal:
          'The rotten pawl snaps. The bars tear free of your hands as the winch spins. Chains roar down through the floor. Somewhere to the east, a great body of water drains away with a long, sucking groan. The gate in the east wall stands open.',
      },
    ),
    triggerSpec(
      'hand_taken',
      { pattern_type: 'item_acquired', item_id: 'hand_of_saint_corvane' },
      [
        {
          command_type: 'spawn_monsters',
          source: null,
          template_id: 'skeleton',
          count_dice: null,
          count_fixed: 3,
          distance_feet: 20,
          // The guardians attack like the rest of the prior's dead. Without a stance, a reaction roll can calm them.
          stance: 'attacks',
        },
        { command_type: 'check_loyalty', source: null, member_id: '@retainers', modifier: 0 },
        setFlag('priory.hand', 'taken'),
      ],
      {
        fired:
          'Three skeletons, the last guardians of the relic, climb out of the walls of the vault. Every retainer checks loyalty.',
        journal: 'As the Hand leaves its casket, the blue tiles crack, and bony arms reach out of the walls.',
      },
      { conditions: [PRIOR_WALKS] },
    ),
    triggerSpec(
      'hand_taken_in_peace',
      { pattern_type: 'item_acquired', item_id: 'hand_of_saint_corvane' },
      [setFlag('priory.hand', 'taken')],
      {
        fired:
          'The prior is at rest, so the three guardians of the relic never rise. Their bones fall out of the walls of the vault.',
        journal:
          'As the Hand leaves its casket, the blue tiles crack. Old bones slide out of the walls and lie still.',
      },
      // A Hand that the party drops and picks up again has left its casket already.
      {
        conditions: [
          flagEquals('priory.prior', 'laid_to_rest'),
          flagEquals('priory.hand', 'taken', { negate: true }),
        ],
      },
    ),
    triggerSpec(
      'choir_toll',
      areaEntered(3, 'choir'),
      [],
      {
        fired:
          'Each time the party crosses the choir, the bell beyond the south doors tolls once, close and loud.',
        journal:
          'Beyond the south doors the bell tolls once, close and loud, and the water under the planks shivers.',
      },
      // The bell is silent once the prior is laid to rest.
      { repeatable: true, conditions: [PRIOR_WALKS] },
    ),
    triggerSpec(
      'prior_falls',
      { pattern_type: 'monster_defeated', template_id: 'drowned_prior' },
      // The dead who still stand crumble in every room that holds them, met or not. This fires when the prior's fight
      // ends, because the game reports no defeat before then, so the room he fought in can be cleared too.
      [
        setFlag('priory.prior', 'laid_to_rest'),
        clearRoom(1, 'bone_hall'),
        clearRoom(2, 'brothers_crypt'),
        clearRoom(2, 'founders_tomb'),
        clearRoom(3, 'drowned_nave'),
        clearRoom(3, 'bell_pit'),
      ],
      {
        fired:
          "The prior is destroyed or turned, and the bell falls silent for good. Every skeleton and zombie of the priory crumbles where it stands. The bone hall, the brothers' crypt, the founders' tomb, the drowned nave, and the bell pit are clear, and the dead no longer wander. Monsters removed this way give no experience. The ghoul is not one of them.",
        journal:
          'The drowned prior sinks into the black water. For the first time since you landed, the bell is silent. All over the Holm, the dead he called from their graves crumble where they stand.',
      },
    ),
    doorFreed('bone_hall_door_freed', 1, 'bone_hall', [[[20, 22], 'east']]),
    doorFreed('wardens_door_freed', 1, 'wardens_cell', [[[26, 15], 'south']]),
    doorFreed('tomb_doors_freed', 2, 'founders_tomb', [
      [[19, 3], 'east'],
      [[22, 5], 'south'],
    ]),
    doorFreed('sluice_door_freed', 2, 'sluice_room', [[[5, 15], 'south']]),
    doorFreed('belfry_door_freed', 3, 'bell_pit', [[[19, 17], 'south']]),
    // Each of these five sets a flag that a room's text reads once the party has taken what the room showed. They
    // have no text, because the players know what they took.
    takenSpec('altar_emptied', 'altar_candlestick', 'priory.altar', 'emptied'),
    takenSpec('coffin_opened', 'abbots_ring', 'priory.coffin', 'opened'),
    takenSpec('niche_emptied', 'niche_sapphire', 'priory.niche', 'emptied'),
    takenSpec('vestment_chest_opened', 'sacristy_chalice', 'priory.vestment_chest', 'opened'),
    takenSpec('tongue_taken', 'tongue_of_mercy', 'priory.tongue', 'taken'),
  ],
  // The quest that ends the adventure comes last, so that when one return to town completes
  // several quests, the others pay out before the session ends in victory.
  quests: [
    {
      id: 'red_thumbs',
      name: 'Break the Red Thumbs',
      activation: null,
      objectives: [
        objective(
          'beat_gashnak',
          'Beat Gashnak One-Ear',
          clause({ pattern_type: 'monster_defeated', template_id: 'gashnak' }),
          {
            narrative: { progress: 'The Holm is rid of Gashnak One-Ear.' },
          },
        ),
        objective(
          'report_to_reeve',
          'Report to Reeve Tamsin Hale',
          clause({ pattern_type: 'town_entered' }, [flagEquals('priory.gashnak', 'beaten')]),
          {
            narrative: {
              progress: "The reeve hears your story and sends a boy running for the ferry's strongbox.",
            },
          },
        ),
      ],
      rewards: [
        { command_type: 'grant_coins', source: null, character_id: '@first', coins: coins({ gp: 100 }) },
        { command_type: 'award_xp', source: null, character_id: '@party', amount: 100 },
      ],
      completion: 'all',
      concludes_adventure: false,
      narrative: narrative({
        offer:
          'Reeve Tamsin Hale has posted a bounty on the ferry house door. She offers 100 gp to whoever rids the Holm of the hobgoblin Gashnak One-Ear. His goblins rob the ferry and the eel traps.',
        completion: 'The reeve counts out the bounty and shakes each of your hands.',
      }),
    },
    {
      id: 'saints_hand',
      name: 'The Hand of Saint Corvane',
      activation: clause({ pattern_type: 'dungeon_entered', dungeon_id: DUNGEON }),
      objectives: [
        objective(
          'learn_where',
          'Learn where the brothers hid the Hand',
          clause(areaEntered(2, 'relic_vault')),
          {
            hidden: true,
            reveal_when: clause(areaEntered(1, 'drain_warren'), [
              keyedGroup(DUNGEON, 1, 'drain_warren', 'present'),
            ]),
            narrative: {
              offer:
                "The kobolds told you that the brothers' shining hand sleeps beneath the old prior's room.",
              progress: 'You have found the relic vault of the priory.',
            },
          },
        ),
        objective(
          'find_hand',
          'Recover the Hand',
          clause({ pattern_type: 'item_acquired', item_id: 'hand_of_saint_corvane' }),
          {
            narrative: { progress: 'The Hand of Saint Corvane is yours to carry home.' },
          },
        ),
        objective(
          'return_hand',
          'Return the Hand to the temple',
          clause({ pattern_type: 'town_entered' }, [hasItem('hand_of_saint_corvane')]),
          { narrative: { progress: 'The temple bell-ringer weeps when she sees what you have brought.' } },
        ),
      ],
      rewards: [
        {
          command_type: 'remove_item',
          source: null,
          character_id: '@carrier',
          item_id: 'hand_of_saint_corvane',
          quantity: 1,
        },
        { command_type: 'grant_coins', source: null, character_id: '@first', coins: coins({ gp: 150 }) },
        { command_type: 'award_xp', source: null, character_id: '@party', amount: 200 },
      ],
      completion: 'all',
      concludes_adventure: false,
      narrative: narrative({
        offer:
          "As the ferry grounds, the ferryman tells you about the priory's relic, the Hand of Saint Corvane, lost in the flood. The temple would pay well to have it back.",
        completion:
          'The Hand of Saint Corvane goes back into the temple of the Lantern, and Mother Aldis pays you from the alms box.',
      }),
    },
    {
      id: 'silence_the_bell',
      name: 'Silence the drowned bell',
      activation: null,
      objectives: [
        objective(
          'find_belfry',
          'Find the drowned belfry',
          clause({ pattern_type: 'level_entered', dungeon_id: DUNGEON, level_number: 3 }),
          {
            narrative: {
              progress: 'You have found the drowned church beneath the priory. The bell is close.',
            },
          },
        ),
        objective(
          'lay_the_prior',
          'Lay the drowned prior to rest',
          clause({ pattern_type: 'monster_defeated', template_id: 'drowned_prior' }),
          {
            hidden: true,
            reveal_when: clause(areaEntered(2, 'priors_study')),
            narrative: {
              offer:
                "The unsent letter lies on the prior's desk. Hadric Vole wrote that he would not leave Mercy, his great bell. He never left. He still rings her.",
              progress: 'Prior Hadric Vole lies still at last.',
            },
          },
        ),
        objective(
          'take_tongue',
          'Take the tongue of Mercy',
          clause({ pattern_type: 'item_acquired', item_id: 'tongue_of_mercy' }),
          {
            narrative: { progress: 'The iron tongue of the bell is yours, heavy and cold.' },
          },
        ),
        objective(
          'bring_tongue',
          'Bring the tongue to Hollin Ferry',
          clause({ pattern_type: 'town_entered' }, [hasItem('tongue_of_mercy')]),
          {
            narrative: {
              progress: 'You carry the tongue of Mercy up the street to the temple of the Lantern.',
            },
          },
        ),
      ],
      rewards: [
        {
          command_type: 'remove_item',
          source: null,
          character_id: '@carrier',
          item_id: 'tongue_of_mercy',
          quantity: 1,
        },
        { command_type: 'grant_coins', source: null, character_id: '@party', coins: coins({ gp: 50 }) },
        { command_type: 'award_xp', source: null, character_id: '@party', amount: 400 },
        { command_type: 'set_flag', source: null, key: 'quest.bell', value: 'silenced' },
      ],
      completion: 'all',
      concludes_adventure: true,
      // The bell's silence is the ending, wherever the party stands.
      wins_on: 'completion',
      narrative: narrative({
        offer:
          "Mother Aldis asks you to cross to the priory on Corvane's Holm, find the bell that tolls under the water, and bring back its tongue so the temple can melt it down.",
        completion:
          "Mother Aldis lays the iron tongue on the temple anvil and says a long prayer over it. That night the Grey Mere is silent, and the temple's own bell rings for the first time in a month.",
      }),
    },
  ],
};

export const file = 'the-drowned-bell.json';
export const document = envelope(payload);
