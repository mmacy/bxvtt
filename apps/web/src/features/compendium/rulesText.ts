/**
 * The pages of the compendium's Rules section: prose about how the table plays, which no bxapi catalog holds, and a page
 * for each terrain with its figures from bxapi. Each page is plain data, so the entry page, the section index, and search
 * all read the same text.
 */
import type { RulesResponse } from '@/app/rules';
import { formatFeet } from '@bxvtt/shared/text';
import { terrainLabel } from '@/hexmap';

/** One part of a block: a paragraph, or a bulleted list. */
export type RulePart = { type: 'paragraph'; text: string } | { type: 'list'; items: readonly string[] };

/** A titled part of a rules page. */
export interface RuleBlock {
  title: string;
  parts: readonly RulePart[];
}

/** One page of the Rules section. */
export interface RulePage {
  /** The ID in the entry's route. */
  id: string;
  title: string;
  /** The opening paragraph, which the page sets under its title. */
  lede?: string;
  /** A second paragraph of a page that has no blocks. */
  after?: string;
  /** The figures of a page that has some, each with its label. */
  facts?: readonly { label: string; value: string }[];
  blocks: readonly RuleBlock[];
  /** The heading that the section lists the page under, or nothing for a page at the head of the section. */
  group?: string;
  /** Further words that find the page in a search. */
  tags: string;
}

/** The terrain figures of the wilderness rules, by terrain. */
export type Terrains = RulesResponse<'/v1/rules/wilderness'>['terrains'];

const paragraph = (text: string): RulePart => ({ type: 'paragraph', text });
const list = (...items: string[]): RulePart => ({ type: 'list', items });

/** The page for a battle fought on a grid of 5-foot squares. */
export const BATTLES_ON_A_GRID: RulePage = {
  id: 'battles-on-a-grid',
  title: 'Battles on a grid',
  tags: 'rules battle tactical combat map squares',
  lede: 'The default rules use a grid of 5-foot squares and individual initiative. The battle rules you start with apply throughout the game.',
  blocks: [
    {
      title: 'The battlefield',
      parts: [
        paragraph(
          'The map shows the ground the party has seen. Each party member, and each monster the party can see, stands on one square and faces one way. Walls, closed doors, and solid rock block movement and sight. An exit is an edge of the map that a combatant crosses to leave the battle.',
        ),
      ],
    },
    {
      title: 'A round',
      parts: [
        paragraph(
          "A round is 10 seconds. Each round begins with the party's declarations and an initiative roll, and then everyone takes their turn. When the last turn is over, the round ends, and the next one begins with declarations again.",
        ),
      ],
    },
    {
      title: 'Declaring',
      parts: [
        paragraph('Before initiative, a member declares only these:'),
        list(
          "A spell to cast, or a scroll to read. A member who declares one can't move that round, and the cast is their only action.",
          'A slow weapon, such as a two-handed sword, to attack with.',
          "A fighting withdrawal or a retreat, for a member next to an enemy. A member next to an enemy can't move at all without one.",
          "A guard against a monster's gaze.",
        ),
        paragraph(
          'A member who declares nothing can still move and act on their turn. Each player declares for their own characters, or chooses "Declare nothing". Then someone who can move the party starts the round.',
        ),
        paragraph(
          'If a member who declared a spell is hit, or fails a saving throw, before their turn, the spell is disrupted and lost.',
        ),
      ],
    },
    {
      title: 'Initiative and turns',
      parts: [
        paragraph(
          "With side initiative, the side that wins acts first. The game's rules decide how the party shares its turn:",
        ),
        list(
          "In phases: the party moves, then makes missile attacks, then casts spells, then fights in melee. Within a phase, any member who hasn't finished can act, in any order. An action from a later phase closes the earlier phases for the whole party.",
          'One member at a time: each member takes a whole turn before the next one starts, in the order the players choose.',
        ),
        paragraph(
          'With individual initiative, every combatant takes a whole turn in the order the dice set.',
        ),
        paragraph(
          'A monster whose description fixes its place, such as a zombie, which always loses initiative, takes its turn first or last whatever the roll.',
        ),
      ],
    },
    {
      title: 'Moving',
      parts: [
        paragraph(
          "A member moves along a path of squares, and can split their movement over several moves in a turn. A diagonal step costs more than a straight one, and a diagonal step can't cut the corner of a wall. A member can pass through a living ally's square but can't stop on it.",
        ),
        paragraph(
          "A move ends when the member steps next to an enemy they can see who is able to fight. After that, the member can move only by a fighting withdrawal or a retreat declared for the round. That move can't bring them nearer to the enemies they were next to, and it has to end away from all of them.",
        ),
      ],
    },
    {
      title: 'Melee and missiles',
      parts: [
        paragraph(
          "A melee attack reaches the eight squares around the attacker, but not through a wall or around a corner. A party member's melee attack from behind a creature ignores the creature's shield. A creature attacked in melee turns to face its attacker, unless the attack came from behind or it has already turned toward another attacker since its last turn.",
        ),
        paragraph(
          "A missile attack needs a target farther than 5 feet away, within the weapon's range, and in sight.",
        ),
        paragraph(
          "A thief can back-stab a monster that isn't aware of them: in the free round after the party surprises the monsters, from hiding, or, in a game that allows it, from behind a monster that someone else has attacked in melee since that monster's last turn.",
        ),
        paragraph(
          "Taking an action ends the member's turn. Moving doesn't, so a member can move and then act.",
        ),
      ],
    },
    {
      title: 'Spells and areas',
      parts: [
        paragraph(
          "A spell aimed at creatures needs each one in range and in the caster's sight, and a touch needs the target next to the caster. A spell or item with an area, such as fire ball, is aimed at a square. Before you cast, the board shows the squares the area covers and the creatures it catches. It catches party members only in a game that allows friendly fire.",
        ),
      ],
    },
    {
      title: 'Doors and exits',
      parts: [
        paragraph(
          'A member beside a door can open or close it. A locked door opens only for the member who carries its key, and a stuck door stays shut, because nobody forces a door in a battle.',
        ),
        paragraph(
          'A member who crosses an exit leaves the battle and takes no further part in it. When every member who can still move has left, the party flees, and the monsters may pursue it.',
        ),
      ],
    },
    {
      title: 'Acting last',
      parts: [
        paragraph(
          'With individual initiative, Act last moves a member to the end of the order. A member can act last once a round, before doing anything in their turn.',
        ),
      ],
    },
    {
      title: 'What the party can see',
      parts: [
        paragraph(
          "The board shows every monster in the battle except an invisible one, which can still stop a member's move. A monster on the board can be out of a member's sight, behind a wall or around a corner, and that member can't fire a missile or cast a spell at it. The board shows the ground the party has explored or lit and the ground along each member's view of a monster. The rest is dark.",
        ),
      ],
    },
    {
      title: 'Using the keyboard',
      parts: [
        paragraph(
          'Every action in a battle works from the keyboard. Press ? during a battle to see the keys.',
        ),
      ],
    },
  ],
};

const WILDERNESS = 'Wilderness';
const TRAVEL_TAGS = 'rules wilderness travel march hex map';

/** What the march asks of a party. Every figure is on a terrain's page or on the party's own screen. */
const MARCHES: readonly RulePage[] = [
  {
    id: 'days-march',
    title: "Day's march",
    group: WILDERNESS,
    tags: `${TRAVEL_TAGS} pace road trail river`,
    lede: "The slowest member sets the party's pace. Off road, the time to cross a hex depends on its terrain.",
    blocks: [],
    after: 'The party stays on course when it follows a road, trail or river. Roads speed the march.',
  },
  {
    id: 'forced-march',
    title: 'Forced march',
    group: WILDERNESS,
    tags: `${TRAVEL_TAGS} force rest`,
    lede: "The party owes a full day of rest if it goes beyond the day's march.",
    blocks: [],
  },
  {
    id: 'rest-owed',
    title: 'Rest owed',
    group: WILDERNESS,
    tags: `${TRAVEL_TAGS} tired weary`,
    lede: "The party can owe a full day of rest even if it stays within the day's march.",
    blocks: [],
  },
];

/** A terrain's page, whose ID is the terrain's own key. */
function terrainPage(id: string, terrain: Terrains[string]): RulePage {
  const page = {
    id,
    title: terrainLabel(id),
    group: WILDERNESS,
    tags: `${TRAVEL_TAGS} terrain lost ${id}`,
    blocks: [],
  };
  // The party never enters water, so its figures are for no march.
  if (id === 'water') return { ...page, lede: "The party can't cross water on foot." };
  return {
    ...page,
    facts: [
      { label: 'Base rate for a four-hour crossing off road', value: formatFeet(terrain.cost) },
      { label: 'Losing direction', value: `${terrain.lost_in_six} in 6` },
      { label: 'Wandering monsters', value: `${terrain.encounter_in_six} in 6` },
    ],
  };
}

/**
 * Every page of the Rules section, in the order the section lists them.
 *
 * @param terrains - The terrains of the wilderness rules, or `null` before they load, which leaves their pages out.
 */
export function rulePages(terrains: Terrains | null): readonly RulePage[] {
  return [
    BATTLES_ON_A_GRID,
    ...MARCHES,
    ...Object.entries(terrains ?? {}).map(([id, terrain]) => terrainPage(id, terrain)),
  ];
}

/** All the words of a page, for search to read. */
export function rulePageText(page: RulePage): string {
  return [
    page.lede ?? '',
    page.after ?? '',
    ...(page.facts ?? []).map((fact) => `${fact.label} ${fact.value}`),
    ...page.blocks.flatMap((block) => [
      block.title,
      ...block.parts.flatMap((part) => (part.type === 'paragraph' ? [part.text] : part.items)),
    ]),
  ].join(' ');
}
