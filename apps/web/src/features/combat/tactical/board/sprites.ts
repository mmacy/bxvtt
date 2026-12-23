/**
 * Pixel figures for the board, drawn from the character grids below. Each grid is 16 columns by 22 rows and shows
 * a figure that faces east. A letter picks a colour from the figure's palette, and a capital is its shade:
 * s skin, h hair, helm, or hat, a main colour (l is its light), c cloth or bone, w metal, d leather or wood,
 * g gold, e eye, r red, k black.
 */
import type { Sprite } from './types';
import { at, context2d } from './util';

const GRIDS = {
  fighter: `
................
......hhhh......
.....hhhhhh.....
....hhhhhhhh..w.
....hHHhhhhh..w.
....hHssses...w.
....hHsssss...w.
.....HSsss....w.
....laaSSaa...w.
...laaaaaaaa..w.
..ccccaaaaAasdgd
.ccgccaaaAAss.d.
.cgggcaaaAA.....
.ccgccAaaAA.....
..ccccddgdd.....
...cc.aaAAA.....
....laa.aAA.....
....aaa..AA.....
....aaA..AA.....
....aaA..AA.....
...dddD..ddD....
...dddD..dddD...`,
  cleric: `
................
................
.....hhhhh....w.
....hhhhhhh..www
....hHsssse..wwW
....hHsssss...d.
.....HSsss....d.
....aaaSSa....d.
...laaaaaaaa..d.
..laaaagaaaAasd.
..laaagggaaAss..
..laaaagaaaA....
..saaaagaaAA....
..sddddgdddd....
...aaaaaaaAA....
...laaaaaaAA....
...laaaaaaAA....
...laaaaaaAA....
..laaaaaaaaAA...
..laaaaaaaaAA...
...dd....dd.....
..ddd...ddd.....`,
  magic_user: `
.......hh.......
......hhH.......
......hhH.....g.
.....hhhHH...geg
.....hhhHH....g.
...hhhhhhHHH..d.
..hhhhgghhhHH.d.
.....ssses....d.
.....sssss....d.
.....cccc.....d.
....acccca...sd.
...laaccaaAaasd.
..laaaacaaAAa.d.
..laaaaaaaAA..d.
..sldddgddAA..d.
...laaaaaaAA..d.
...laagaaaAA..d.
...laaaaaaAA..d.
..laaaaaagAAA.d.
..laaaaaaaAAA.d.
..laaaaaaaAAA...
...dd.....dd....`,
  thief: `
................
................
......hhhh......
.....hhhhhh.....
....hhhhhhhh....
....hhHsssh.....
....hhHsses.....
....hhhSss......
....ahhhhaa.....
...laaaaaaaa....
..laaaaaaaAas...
..laAaaaaAAassww
..laAaaaaAA..d..
..lAAdddgdd.....
..lAAaaaAAA.....
..lA.aaa.AA.....
.....aa..AA.....
....laa..AA.....
....aaA...AA....
....aaA...AA....
...dddD...ddD...
...dddD...dddD..`,
  dwarf: `
................
................
................
................
................
...w..hhhh..w.ww
...wwhhhhhhww.ww
....hhhhhhhh.wwW
....hHssses..wwW
....sssssss...d.
....ccsssccc..d.
...lcccccccca.d.
..laaccccccaasd.
..laaaccccaAAsd.
..laaaaccaaAA.d.
..sddddgddddA.d.
...aaaaaaaAA....
...laaa.aaAA....
...laa...aAA....
...laa...aAA....
..dddD...dddD...
..dddD...ddddD..`,
  elf: `
................
.....hhhhh......
....hhhhhhh.....
....hhhhhhh..d..
...shHssses..cd.
....hHsssss..cd.
....hhSsss...cd.
....hhaSSa...c.d
....hlaaaaa..c.d
...hlaaaaaaa.c.d
...laaaaaaAasssd
...laaaaaaAA.cd.
...laaaaaaAA.cd.
...sdddgdddd.cd.
....laaaaAA..d..
....laa.aAA.....
....laa.aAA.....
....aaA..AA.....
....aaA..AA.....
....aaA..AA.....
...dddD..ddD....
...dddD..dddD...`,
  halfling: `
................
................
................
................
................
................
................
.....hhhhh......
....hhhhhhh.....
....hHssses..w..
....hsssss...w..
.....Ssss....w..
....laaaaa...w..
...laaaaaaAasgd.
...laaaaaaAs.d..
...sdddgddd.....
....laaaaAA.....
....laa.aAA.....
....aaA..AA.....
....aaA..AA.....
...sssS..ssS....
...sssS..sssS...`,
  humanoid: `
................
................
................
................
.s....hhh.......
.ss.ssssss..s...
..sssssssssss...
...sSssesses..w.
...sSsssssss..w.
....SSskkss..ww.
.....Sssss...ww.
....aaaSSa...w..
...laaaaaaa..w..
..slaaaaaAassd..
..slaaaaaAAs.d..
..s.dddddAA.....
....aaaaAAA.....
....ss..SS......
....ss..SS......
....ss...SS.....
...sss...SS.....
..ssss...SSS....`,
  brute: `
................
............dd..
.....hhhh..dddd.
....ssssss.dddD.
....sSseses.ddD.
....sSsssss.dd..
...ssSskkss.dd..
..sssssSSsssdd..
.ssssssssssssd..
.sssSssssssSssd.
sssSSsssssssSss.
sss.SsssssssS...
sss.Sssssssss...
ss..aaaaaaaaa...
ss..aadaaaAAA...
....aaaaaaAAA...
....sss..sSS....
....sss..sSS....
....sss..sSS....
....sss..sSS....
...ssss..sSSS...
...ssss..sSSSS..`,
  beast: `
................
................
................
................
................
................
............a.a.
...........aaaa.
.a.........aaaaa
aa........aaeaaa
aA.......aaaaaak
.aAlllllllaaaac.
.aaaaaaaaaaaaa..
..aaaaaaaaaaaA..
..aaaaaaaaaaAA..
..aAAAaaaaaAA...
..aa.AA..aa.AA..
..aa.AA..aa.AA..
..aa..A..aa..A..
..aa..A..aa..A..
..aa..A..aa..A..
.aaa.AA.aaa.AA..`,
  skeleton: `
................
.....cccc.......
....cccccc......
....ccccccc...w.
....cckckcc...w.
....ccccccC...w.
.....ckckC....w.
......ccC.....w.
...ccccccccc..w.
..cc.cCcCc.cc.w.
..c..ccccc..ccgd
..c..cCcCc...cd.
..c...ccc.......
.cc..ccccc......
.....cC.Cc......
.....c...c......
.....c...c......
.....cc..cc.....
.....c...c......
.....c...c......
.....c...c......
....ccc..ccc....`,
  undead: `
................
................
......hhhh......
.....sssshh.....
.....sSsese.....
.....sSssss.....
......Sskks.....
......SSss......
....aaaSSaa.....
...laaaaaaassss.
...laaaaaaAsssss
...laAaaaaAA...s
...laAaaaaAssss.
...lAAaaaaAsssss
....AAa.aaA....s
....aaaaaAA.....
....aa.a.AA.....
....ss...SS.....
....ss...SS.....
....ss....SS....
...sss....SS....
...sss....SSS...`,
  ghost: `
................
.....aaaaa......
....aaaaaaa.....
...laaaaaaaa....
...laakaakaA....
...laaeaaeaA....
...laaaaaaaA....
...laaakkaaA....
..llaaaaaaaAA...
.llaaaaaaaaaAAa.
llaaaaaaaaaaaAaa
la.laaaaaaaAA.aa
a..laaaaaaaAA..a
...laaaaaaaAA...
...laaaaaaaAA...
....laaaaaAA....
....laaaaaAA....
.....laaaAA.....
.....laa.AA.....
......la..A.....
.......a........
................`,
  serpent: `
................
................
................
................
................
................
.........aaaa...
........aaaeaa..
........aaaaaarr
........aAaaa...
........aAa.....
.......laAa.....
......laaA......
.....laaAA......
....laaAA.......
...laaaaaaaa....
..laaAAaaaaaaa..
.laaA...AAaaaaa.
.laa.aaaa..AaaA.
.laaaaaaaaaaaAA.
..aaAAAAaaaaAA..
...AA....AAAA...`,
  winged: `
................
................
................
.a............a.
aaa..........aaa
aaAa..a..a..aAaa
aaAAa.aaaa.aAAaa
aaAAAaaeaeaAAAaa
a.aAAaaaaaaAAa.a
...aAAaakaAAa...
....a.aaaa.a....
......aaaa......
......a..a......
.....dd..dd.....
................
................
................
................
................
................
................
................`,
  dragon: `
................
...........hh.h.
..........aaaaa.
....aa...aaeaaaa
...aAAa..aaaaarr
..aAAAAa.aaAcc..
.aAAAAAAaaaA....
.aAAAAAAaaA.....
.aAAAAAaaaA.....
..aAAAaaaaaA....
...aaaaaaaaaA...
a..aaaaaaaaaaA..
aa.aaaccccaaaA..
aaaaaaccccaaAA..
.aaaaaaccaaaAA..
..aaAAaaaaaAAA..
..aa.AA..aaaAA..
..aa.AA..aa.AA..
..aa..A..aa..A..
..aa..A..aa..A..
.aaa.AA.aaa.AA..
.gaa.gA.gaa.gA..`,
  blob: `
................
................
................
................
................
................
................
................
......aaaa......
....aaaaaaaa....
...aallaaaaaa...
..aalllaaaaaaa..
..aallaaaaaaaA..
.aaaaaaaaaaaaAA.
.aaaakeaaakeaAA.
.aaaakkaaakkaAA.
aaaaaaaaaaaaaAAA
aaaaaaaaaaaaaAAA
aaaaaaaAaaaaAAAA
aaAaaaaaaaaAAAAA
.aAAaaaaAAAAAAA.
..AAAA.AAAAAA...`,
  insect: `
................
................
................
................
................
................
................
................
..d...d..d...d..
..d..d....d..d..
.d...d.aa.d...d.
.d..dlaaaadd..d.
.d.dlaaaaaaaed.w
..dlaaaAaaaaeaw.
...aaaaAAaaaaaw.
..daaaAAAaaaadw.
.d.dAAAAAaaAd..w
.d..dAAAAAdd..d.
.d...d....d...d.
d....d....d....d
d...d......d...d
................`,
  normal_human: `
................
................
................
......hhhh......
.....hhhhhh.....
.....hhsssh.....
.....hssess.....
......ssss......
.....aaSaa......
...claaaaaa.....
..ccaaaaaaAa....
..ccaaaaaaAAs...
..ccsaaaaA..s...
..cc.dddddd.g...
...c.aaaaAA.gg..
.....aaaaAA.gg..
.....lla.AA.gg..
.....la..AA.....
.....sa..sA.....
.....ss..sS.....
....dddD.ddD....
....dddD.dddD...`,
};

export const SPRITE_WIDTH = 16;
export const SPRITE_HEIGHT = 22;

export type ShapeName = keyof typeof GRIDS;

/** The name of every figure's shape. */
export const SHAPES = Object.keys(GRIDS) as ShapeName[];

type Palette = Record<string, string>;

const CLASS_COLOURS = {
  fighter: { a: '#c2413b', h: '#aeb6c2', s: '#e8bd92', c: '#3f6fb5' },
  cleric: { a: '#e4dccb', h: '#aeb6c2', s: '#e8bd92' },
  magic_user: { a: '#6a55c9', h: '#4b3a9c', s: '#e8bd92', c: '#e6e2d6' },
  thief: { a: '#55684d', h: '#39462f', s: '#dcae84' },
  dwarf: { a: '#9a6230', h: '#a5adb8', s: '#e0aa80', c: '#c9743a' },
  elf: { a: '#3f9a62', h: '#f0db84', s: '#f0cfaa', c: '#efe7d2' },
  halfling: { a: '#cc9a36', h: '#70482a', s: '#e8bd92' },
  normal_human: { a: '#8d7a5c', h: '#6b4a2c', s: '#e3b48a', c: '#5f4a34' },
} satisfies Record<string, Palette>;

type ClassShape = keyof typeof CLASS_COLOURS;

const isClassShape = (name: string | undefined): name is ClassShape =>
  name !== undefined && Object.hasOwn(CLASS_COLOURS, name);

// A monster's figure comes from the first row with a word that is one of the words of its id.
const MONSTER_SHAPES: readonly (readonly [ShapeName, RegExp])[] = (
  [
    ['dragon', 'dragon wyvern hydra chimera basilisk salamander draco manticore'],
    ['skeleton', 'skeleton bone'],
    ['undead', 'zombie ghoul wight mummy vampire thoul'],
    ['ghost', 'wraith spectre shadow elemental djinni efreeti stalker'],
    ['blob', 'ooze jelly pudding slime mould cube shrieker'],
    ['brute', 'ogre troll bugbear minotaur cyclops golem statue treant gnoll owl caveman'],
    ['brute', 'hill_giant cloud_giant fire_giant frost_giant stone_giant storm_giant'],
    ['serpent', 'snake serpent worm leech viper cobra python rattler caecilia'],
    [
      'winged',
      'bat hawk roc stirge harpy gargoyle pegasus griffon hippogriff cockatrice pixie sprite fly bee',
    ],
    ['winged', 'pteranodon pterodactyl'],
    [
      'insect',
      'spider beetle ant centipede scorpion crab termite crawler rust tarantella widow rhagodessa swarm',
    ],
    ['insect', 'locust squid octopus'],
    ['humanoid', 'goblin hobgoblin kobold orc lizard troglodyte merman doppelganger medusa'],
    ['cleric', 'acolyte'],
    ['magic_user', 'medium'],
    ['fighter', 'veteran noble berserker dervish'],
    ['thief', 'bandit brigand buccaneer pirate nomad merchant trader human'],
    ['dwarf', 'dwarf'],
    ['elf', 'elf dryad nixie'],
    ['halfling', 'halfling gnome'],
    // Four-legged animals, and what looks like one.
    [
      'beast',
      'bear dog boar camel swine wolf warg horse mule elephant mastodon rhinoceros titanothere unicorn',
    ],
    ['beast', 'ferret weasel shrew rat lion tiger panther gorgon hellhound herd_animal warp_beast'],
    ['beast', 'werebear wereboar wererat weretiger werewolf'],
  ] as const
).map(([shape, words]) => [shape, new RegExp(`(?:^|_)(?:${words.replaceAll(' ', '|')})(?:_|$)`)] as const);

/**
 * The shape of the figure for a monster, from the words of its family id, such as `hill_giant`, or `undefined` when
 * no word matches. A creature with no figure is drawn as a counter with its initials, and never as a guess.
 */
export function monsterShapeOf(familyId: string): ShapeName | undefined {
  return MONSTER_SHAPES.find(([, pattern]) => pattern.test(familyId))?.[0];
}

/** The shape a party member is drawn with. A class with no figure of its own is drawn as a fighter. */
export function partyShape(classId: string | undefined): ClassShape {
  return isClassShape(classId) ? classId : 'fighter';
}

// A word in a monster's id sets its hue and how strong the colour is. The longest word that matches decides.
const NAMED_TINTS: readonly (readonly [RegExp, readonly [number, number]])[] = [
  [/red|fire|flame|hell/, [6, 62]],
  [/blue|frost|storm|water/, [212, 52]],
  [/green/, [118, 44]],
  [/gold|yellow|ochre|amber/, [44, 62]],
  [/white|polar|cloud|crystal|air/, [205, 12]],
  [/black|shadow|iron/, [250, 10]],
  [/gr[ae]y|stone|rock|hill/, [220, 7]],
  [/purple|violet/, [282, 42]],
  [/gelatinous/, [186, 42]],
  [/goblin/, [96, 42]],
  [/hobgoblin/, [24, 48]],
  [/kobold/, [12, 54]],
  [/orc/, [72, 24]],
  [/gnoll|lion|tiger|camel/, [36, 42]],
  [/bugbear|bear|boar|weasel|horse|mule/, [26, 36]],
  [/ogre/, [42, 40]],
  [/troll|lizard|troglodyte|crocodile|toad/, [146, 30]],
  [/wolf|rat|bat|ape|shrew|spider|elephant/, [28, 14]],
];
const HUES = [96, 146, 22, 200, 276, 332, 46, 172];
// The clothes of the people a party meets: muted, so the party's own colours stand out.
const CLOTHES = ['#7d3b3b', '#4d4a66', '#6a5a2e', '#3d5a5a', '#5a3d5a', '#6b6b6b'];

function hashOf(text: string): number {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function hsl(hue: number, saturation: number, lightness: number): string {
  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}

function tintOf(familyId: string): readonly [number, number] {
  let best: { length: number; tint: readonly [number, number] } | null = null;
  for (const [pattern, tint] of NAMED_TINTS) {
    const found = familyId.match(pattern)?.[0];
    if (found && (!best || found.length > best.length)) best = { length: found.length, tint };
  }
  return best?.tint ?? [at(HUES, hashOf(familyId) % HUES.length), 40];
}

const MONSTER_BASE: Palette = {
  h: '#2a2622',
  w: '#cfd4da',
  d: '#4a3626',
  c: '#e9e4d0',
  e: '#ffe14a',
  g: '#e8b93e',
  r: '#d63a3a',
};

interface Look {
  shape: ShapeName;
  palette: Palette;
}

function classLook(classId: string | undefined): Look {
  const shape = partyShape(classId);
  return {
    shape,
    palette: {
      w: '#e3e8ee',
      d: '#5a3d24',
      c: '#efe7d2',
      e: '#1c1c1c',
      g: '#f0c040',
      r: '#d63a3a',
      ...CLASS_COLOURS[shape],
    },
  };
}

function monsterLook(familyId: string, shape: ShapeName): Look {
  const [hue, strength] = tintOf(familyId);
  if (isClassShape(shape)) {
    const clothes = at(CLOTHES, hashOf(familyId) % CLOTHES.length);
    const person: Palette = {
      ...classLook(shape).palette,
      a: clothes,
      h: tone(clothes, 0.6),
      c: '#b9b2a2',
      s: '#d9a67c',
    };
    if (shape === 'dwarf' || shape === 'elf' || shape === 'halfling') person['h'] = '#6b5a48';
    return { shape, palette: person };
  }
  if (shape === 'skeleton') return { shape, palette: { ...MONSTER_BASE, c: '#ece6d2', w: '#b8bcc2' } };
  if (shape === 'undead') {
    return { shape, palette: { ...MONSTER_BASE, s: '#93a385', a: '#6b5b4d', h: '#3b3a33', e: '#f4f0b0' } };
  }
  if (shape === 'ghost') return { shape, palette: { ...MONSTER_BASE, a: hsl(hue, 22, 74), e: '#7ef3ff' } };
  if (shape === 'blob') {
    const dark = /black/.test(familyId);
    return { shape, palette: { ...MONSTER_BASE, a: hsl(hue, dark ? 12 : 55, dark ? 24 : 46), e: '#fff6cf' } };
  }
  if (shape === 'insect')
    return { shape, palette: { ...MONSTER_BASE, a: hsl(hue, strength, 38), d: '#2b2420' } };
  if (shape === 'humanoid') {
    return {
      shape,
      palette: { ...MONSTER_BASE, a: '#7a5a3c', s: hsl(hue, strength, 50), h: '#2f2a26', d: '#4a3626' },
    };
  }
  return {
    shape,
    palette: { ...MONSTER_BASE, a: hsl(hue, strength, 44), s: hsl(hue, strength, 52), d: '#5a3d24' },
  };
}

const OUTLINE = '#0e0c14';

let probe: OffscreenCanvasRenderingContext2D | null = null;

/** Mix a CSS colour toward black (amount below 1) or toward white (amount above 1). */
function tone(colour: string, amount: number): string {
  probe ??= (() => {
    const context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('The browser gave no 2D drawing context.');
    return context;
  })();
  probe.fillStyle = colour;
  probe.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = probe.getImageData(0, 0, 1, 1).data;
  const mix = (value: number): number =>
    Math.round(amount <= 1 ? value * amount : value + (255 - value) * (amount - 1));
  return `rgb(${mix(red)}, ${mix(green)}, ${mix(blue)})`;
}

function fullPalette(palette: Palette): Palette {
  const full: Palette = { k: '#17131c', ...palette };
  for (const letter of 'ashcwdg') {
    const colour = full[letter];
    if (colour) full[letter.toUpperCase()] = tone(colour, 0.68);
  }
  const main = full['a'];
  if (main) full['l'] = tone(main, 1.28);
  return full;
}

function paint(shape: ShapeName, palette: Palette): Sprite {
  const rows = GRIDS[shape].trim().split('\n');
  const colours = fullPalette(palette);
  // One spare pixel on every side holds the outline.
  const figure = new OffscreenCanvas(SPRITE_WIDTH + 2, SPRITE_HEIGHT + 2);
  const flash = new OffscreenCanvas(SPRITE_WIDTH + 2, SPRITE_HEIGHT + 2);
  const context = context2d(figure);
  const flashContext = context2d(flash);
  const filled = (x: number, y: number): boolean => {
    const letter = rows[y]?.[x];
    return letter !== undefined && letter !== '.';
  };
  context.fillStyle = OUTLINE;
  flashContext.fillStyle = '#ffffff';
  for (let y = -1; y <= SPRITE_HEIGHT; y++) {
    for (let x = -1; x <= SPRITE_WIDTH; x++) {
      if (filled(x, y)) continue;
      if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) {
        context.fillRect(x + 1, y + 1, 1, 1);
      }
    }
  }
  rows.forEach((row, y) => {
    [...row].forEach((letter, x) => {
      if (letter === '.') return;
      context.fillStyle = colours[letter] ?? '#ff00ff';
      context.fillRect(x + 1, y + 1, 1, 1);
      flashContext.fillRect(x + 1, y + 1, 1, 1);
    });
  });
  // A darker copy, for a figure whose turn is over.
  const dim = new OffscreenCanvas(figure.width, figure.height);
  const dimContext = context2d(dim);
  dimContext.drawImage(figure, 0, 0);
  dimContext.globalCompositeOperation = 'source-atop';
  dimContext.fillStyle = 'rgba(14, 12, 26, 0.5)';
  dimContext.fillRect(0, 0, dim.width, dim.height);
  // The first row with a painted pixel, so the board can put a figure's hit points just above its head.
  const top = rows.findIndex((row) => row.replaceAll('.', ''));
  return { figure, dim, flash, top };
}

/** The sides of the round counter for a creature with no figure, in units of the art. */
const COUNTER_SIZE = 18;

/** A plain round counter with a creature's initials. */
function paintCounter(initials: string): Sprite {
  const draw = (rim: string, face: string, ink: string): OffscreenCanvas => {
    const canvas = new OffscreenCanvas(COUNTER_SIZE, COUNTER_SIZE);
    const context = context2d(canvas);
    const middle = (COUNTER_SIZE - 1) / 2;
    for (let y = 0; y < COUNTER_SIZE; y++) {
      for (let x = 0; x < COUNTER_SIZE; x++) {
        const far = Math.hypot(x - middle, y - middle);
        if (far > COUNTER_SIZE / 2) continue;
        context.fillStyle = far > COUNTER_SIZE / 2 - 1 ? OUTLINE : far > COUNTER_SIZE / 2 - 2 ? rim : face;
        context.fillRect(x, y, 1, 1);
      }
    }
    const letters = new OffscreenCanvas(COUNTER_SIZE, COUNTER_SIZE);
    const pen = context2d(letters);
    pen.font = `bold ${initials.length > 1 ? 9 : 12}px sans-serif`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillStyle = ink;
    pen.fillText(initials, COUNTER_SIZE / 2, COUNTER_SIZE / 2 + 1);
    context.drawImage(letters, 0, 0);
    return canvas;
  };
  return {
    figure: draw('#cfc6b4', '#4a4450', '#f3ecdc'),
    dim: draw('#6d675f', '#2b2830', '#8d877b'),
    flash: draw('#ffffff', '#ffffff', '#ffffff'),
    top: 0,
    counter: true,
  };
}

const cache = new Map<string, Sprite>();

/** Who a figure is, for choosing its picture. */
export type SpriteWho =
  { side: 'party'; classId?: string } | { side: 'monsters'; familyId?: string; initials: string };

/**
 * Return the figure for a combatant: a small canvas that faces east, a darker copy, its shape in white, and the first
 * row of the canvas that the figure reaches. A party member's figure comes from their class. A monster's comes from
 * the words of its family id, tinted by those words. A monster with no word of its own gets a counter with its initials.
 */
export function spriteFor(who: SpriteWho): Sprite {
  const shape = who.side === 'party' ? undefined : monsterShapeOf(who.familyId ?? '');
  const id =
    who.side === 'party'
      ? `class:${who.classId}`
      : shape === undefined
        ? `counter:${who.initials}`
        : `monster:${who.familyId}`;
  let sprite = cache.get(id);
  if (!sprite) {
    if (who.side === 'monsters' && shape === undefined) sprite = paintCounter(who.initials);
    else {
      const look =
        who.side === 'party' || shape === undefined
          ? classLook(who.side === 'party' ? who.classId : undefined)
          : monsterLook(who.familyId ?? '', shape);
      sprite = paint(look.shape, look.palette);
    }
    cache.set(id, sprite);
  }
  return sprite;
}

for (const [name, grid] of Object.entries(GRIDS)) {
  const rows = grid.trim().split('\n');
  if (rows.length !== SPRITE_HEIGHT || rows.some((row) => row.length !== SPRITE_WIDTH)) {
    throw new Error(`The ${name} figure isn't ${SPRITE_WIDTH} by ${SPRITE_HEIGHT}.`);
  }
}
