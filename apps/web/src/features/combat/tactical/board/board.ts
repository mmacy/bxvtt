/**
 * Draws the battlefield in an oblique view: the floor seen from above, and walls, columns, and figures that stand
 * up from it. Rows are painted from north to south, so whatever stands nearer the viewer covers what is behind it.
 *
 * The picture is pixel art, and one unit of the battlefield is one pixel of that art. The board paints it at a
 * whole number of screen pixels to the unit, so every pixel of the art is a square, and then scales that picture
 * down to the size the camera asks for. Names and numbers go on afterward, as ordinary text.
 *
 * The board owns its canvas, its listeners, its timers, and its animation frame. Call `destroy` when the canvas goes
 * away, and the board releases all of them.
 */
import {
  betweenCameras,
  centreCamera,
  feetOf,
  fitCamera,
  fitScale,
  frameCamera,
  showCamera,
  showsSquare,
  squareCentre,
  zoomCamera,
  type Camera,
  type Viewport,
} from './camera';
import {
  canStandOn,
  clampCursor,
  describeSquare,
  describeTerrain,
  exitPast,
  startCursor,
  stepCursor,
  tokenOn,
  ARROW_STEPS,
} from './cursor';
import { hitTest, tokenBox } from './hit';
import { CLOSE_SCALE, TILE_H, TILE_W } from './metrics';
import { drawUnseenMark, drawUnseenShade } from './lens';
import { drawPlayedMark } from './playedMark';
import { barTop, NAME_ABOVE_HEAD, NAME_BELOW_FEET, nameSide } from './labels';
import { fieldOf, planScenery, type SceneField, type ScenePlan } from './plan';
import { buildScenery, flames, pixelArt, type Scenery } from './scenery';
import type {
  BoardBody,
  BoardClick,
  BoardCursor,
  BoardEffect,
  BoardField,
  BoardHandlers,
  BoardHighlights,
  BoardHit,
  BoardToken,
  Facing,
  Point,
  Side,
  Square,
} from './types';
import { at, context2d, keyOfSquare, squareKey, squareOfKey } from './util';

export { TILE_H, TILE_W };

type Rgb = readonly [number, number, number];
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// The board's own marks are art, as the figures are, so these stay the same whatever the theme of the page.
const COLOURS = {
  void: '#08070d',
  party: [92, 200, 255] as Rgb,
  monsters: [255, 93, 93] as Rgb,
  selected: [255, 215, 94] as Rgb,
  target: [255, 255, 255] as Rgb,
  move: [96, 190, 255] as Rgb,
  moveEnds: [255, 176, 72] as Rgb,
  area: [255, 120, 50] as Rgb,
  cursor: '#fff3b0',
  cursorEdge: 'rgba(8, 7, 13, 0.9)',
};
const rgba = ([red, green, blue]: Rgb, alpha: number): string => `rgba(${red}, ${green}, ${blue}, ${alpha})`;

const FACING_VECTORS: Record<Facing, Point> = {
  north: [0, -1],
  northeast: [0.7, -0.7],
  east: [1, 0],
  southeast: [0.7, 0.7],
  south: [0, 1],
  southwest: [-0.7, 0.7],
  west: [-1, 0],
  northwest: [-0.7, -0.7],
};

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** How far, in screen pixels, a Shift and arrow key press moves the camera. */
const PAN_STEP = 72;
/** How many squares the keyboard cursor keeps between itself and the edge of the view. */
const CURSOR_MARGIN = 2;
/** How far a hand can tremble on a mouse at rest, in CSS pixels, before the pointer takes the target from the keyboard. */
const TREMBLE = 3;
/** How long the view glides to a square, in milliseconds at normal speed, which is a beat of the playback. */
const GLIDE_MS = 250;
/** The smallest square, in CSS pixels, that shows the mark in its corner. */
const MARKED_SQUARE = 24;
/** How long a finger stays down, without moving, to ask for the menu of choices. */
const LONG_PRESS_MS = 500;

interface Remains {
  canvas: OffscreenCanvas | null;
}
const remains: Remains = { canvas: null };

/** The pile of bones that marks a fallen creature. */
function remainsPicture(): OffscreenCanvas {
  remains.canvas ??= pixelArt(
    `
.ccc.......
ckckc.c...c
ccccc..cCc.
.c.c..c...c`,
    { c: '#d9d2bd', C: '#a9a28f', k: '#17131c' },
  );
  return remains.canvas;
}

interface Ellipse {
  fill: [number, number, number][];
  edge: [number, number][];
}
const ellipses = new Map<string, Ellipse>();

/** Return the pixels of an ellipse as runs: `fill` has [dx, dy, width] and `edge` has [dx, dy]. */
function ellipseOf(rx: number, ry: number): Ellipse {
  const id = `${rx},${ry}`;
  let found = ellipses.get(id);
  if (!found) {
    const half = (dy: number): number =>
      Math.abs(dy) > ry ? 0 : Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / (ry + 0.5)) ** 2)));
    const fill: Ellipse['fill'] = [];
    const edge: Ellipse['edge'] = [];
    for (let dy = -ry; dy <= ry; dy++) {
      const width = half(dy);
      if (!width) continue;
      fill.push([-width, dy, width * 2]);
      const inner = Math.min(half(dy - 1), half(dy + 1));
      for (let dx = -width; dx < width; dx++) {
        if (dx < -inner || dx >= inner || dx === -width || dx === width - 1) edge.push([dx, dy]);
      }
    }
    found = { fill, edge };
    ellipses.set(id, found);
  }
  return found;
}

function phaseOf(id: string): number {
  let sum = 0;
  for (const char of id) sum += char.charCodeAt(0);
  return sum;
}

/** A figure on the board: what the screen gave it, and what the animations change. */
interface Placed extends BoardToken {
  size: number;
  alpha: number;
  offset: [number, number];
  hurt: number;
  /** Where the figure is drawn now, which moves between squares in a walk. */
  pos: [number, number];
  flip: boolean;
  phase: number;
  /** How many animations are running on the figure. While there are any, a new set of figures leaves its motion alone. */
  busy: number;
  /** Set while the figure fades out, and cleared when a figure of the same id is set again. */
  leaving: boolean;
}

interface Tween {
  start: number;
  duration: number;
  step: (t: number) => void;
  done: () => void;
}

interface Sleeper {
  done: () => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Shot {
  from: Point;
  to: Point;
  t: number;
}

type SparkShape =
  | { kind: 'cut'; x: number; y: number; flip: boolean }
  | { kind: 'chip'; x: number; y: number; vx: number; vy: number }
  | { kind: 'ring'; x: number; y: number; colour: string };

type Spark = SparkShape & { start: number; duration: number };

interface Floater {
  x: number;
  base: number;
  y: number;
  text: string;
  colour: string;
  start: number;
  duration: number;
}

/**
 * A pointer that is down on the board, from its press to its release or its cancel. The click or the long press that it
 * makes belongs to the turn and the square in which it began.
 */
interface Press {
  /** Where the pointer is now. */
  at: Point;
  /** The turn on the board when the press began, by the board's own count. */
  turn: number;
  square: string | null;
  /** Whether the press only points, because the view had moved another square under a mouse at rest. */
  points: boolean;
}

type Drag =
  | { kind: 'pan'; start: Point; last: Point; moved: boolean }
  | { kind: 'pinch'; spread: { distance: number; centre: Point } };

/**
 * What the camera shows: the whole battlefield, a group of squares that the screen framed, or a view that stays where the
 * turns and the user take it.
 */
type View =
  { kind: 'whole' } | { kind: 'squares'; squares: readonly Square[]; maxScale: number } | { kind: 'close' };

/** The size of `--text-2xs`, the kit's smallest text, in CSS pixels. */
function smallestText(): number {
  const root = getComputedStyle(document.documentElement);
  const rem = parseFloat(root.getPropertyValue('--text-2xs')) || 0.6875;
  return rem * (parseFloat(root.fontSize) || 16);
}

/** Where the camera goes: over a beat or at once, and whether the fight sends it there and not the user. */
interface Goal {
  camera: Camera;
  glide: boolean;
  auto: boolean;
}

export class Board {
  readonly canvas: HTMLCanvasElement;
  private currentSpeed = 1;
  /** Set by `rush` and cleared by the next change of speed. While set, every animation and pause is instant. */
  private rushing = false;
  private following = false;
  private view: View = { kind: 'whole' };
  /** The scale of the close view, which the user's zoom sets. */
  private closeScale = CLOSE_SCALE;
  /** Whether the battle's first turn has yet to start, which is when the view closes in by itself. */
  private opening = true;
  /** Whether the user chose the scale of the view by hand. */
  private scaled = false;
  /** Whether the user moved the view since the camera last went anywhere by itself. */
  private strayed = false;
  /** Whose turn started last, and how many squares to keep around them, or null between rounds. */
  private subject: { id: string; margin: number } | null = null;
  /** Where the camera is going, while it glides there or waits. */
  private goal: Goal | null = null;
  /** Whether a pick is open, so the camera goes nowhere by itself. */
  private still = false;
  /** Whether the view stopped on its way to the close scale, so the next turn goes on closing in. */
  private cutShort = false;
  private glide: Tween | null = null;
  /** How much of the canvas's right edge and of its bottom the screen covers, in CSS pixels. Set with `setCovered`. */
  private covered = 0;
  private coveredBottom = 0;
  /** The size of the canvas when the camera was last laid out in it, in CSS pixels. */
  private laidOut = { width: 0, height: 0 };
  private markText = 11;

  private readonly context: CanvasRenderingContext2D;
  private readonly scene = new OffscreenCanvas(1, 1);
  private readonly sceneContext: OffscreenCanvasRenderingContext2D;
  private handlers: BoardHandlers;
  private field: SceneField | null = null;
  private plan: ScenePlan | null = null;
  private scenery: Scenery | null = null;
  private signature: string | null = null;
  private unseen: readonly Square[] = [];
  private placed = new Map<string, Placed>();
  private highlights: BoardHighlights = {};
  private bodies: readonly BoardBody[] = [];
  private effects: readonly BoardEffect[] = [];
  private floaters: Floater[] = [];
  private sparks: Spark[] = [];
  private shot: Shot | null = null;
  private tweens = new Set<Tween>();
  private sleepers = new Set<Sleeper>();
  private frame: number | null = null;
  private pointers = new Map<number, Press>();
  /** The turn in which the right button went down, until its menu comes. Some systems send that with the release. */
  private rightPress: number | null = null;
  /** The turn that the board takes orders for, and how many it has had, so a turn that comes back is another one. */
  private turn = '';
  private turns = 0;
  private drag: Drag | null = null;
  private longPress: ReturnType<typeof setTimeout> | null = null;
  /** Whether the press that is down, or just lifted, was a long press, so it makes no click. */
  private longPressed = false;
  private pointed: string | null = null;
  /** The square that the pointer chose last, or null. Enter, a click, and the tip are all about it or the cursor's. */
  private hovered: Square | null = null;
  /** Where a mouse was on the page when it moved last, or when the user went on with the keys. */
  private rest: Point | null = null;
  /** Whether the keyboard chose the target square last. */
  private byKeys = false;
  /** Whether the cursor is away because the pointer went where it can't be, so it comes back with the pointer. */
  private cursorAway = false;
  /** Which of the pointer and the keyboard cursor moved last, which decides whose figure shows its name. */
  private lastPointed: 'hover' | 'cursor' = 'hover';
  private stopRatio: (() => void) | null = null;
  private cursorSquare: Square | null = null;
  private destroyed = false;
  private cam: Camera = { scale: 1, x: 0, y: 0 };
  /** The camera of the last frame on screen, which is what the user aims at. */
  private painted: Camera | null = null;
  /** The camera on screen when the press began, which the click is read against. */
  private pressed: Camera | null = null;
  // Flames flicker and marks pulse, unless the user asked their system for less motion. A figure moves only when it
  // acts.
  private readonly ambient: boolean;
  private readonly cleanup: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement, handlers: BoardHandlers = {}) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The browser gave no 2D drawing context.');
    this.canvas = canvas;
    this.context = context;
    this.sceneContext = context2d(this.scene);
    this.handlers = handlers;
    this.ambient = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const ticker = setInterval(() => {
      if (this.ambient && canvas.isConnected && !document.hidden) this.redraw();
    }, 125);
    this.cleanup.push(() => clearInterval(ticker));

    this.#listen();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => this.#resize());
      observer.observe(canvas);
      this.cleanup.push(() => observer.disconnect());
    }

    this.#watchRatio();
    this.cleanup.push(() => this.stopRatio?.());
  }

  /** Redraw at the new density when the canvas moves to a screen with another pixel ratio, or the page is zoomed. */
  #watchRatio(): void {
    this.stopRatio?.();
    this.stopRatio = null;
    if (this.destroyed || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    const changed = (): void => {
      this.#resize();
      // The query names the ratio it was made for, so the next change needs a new one.
      this.#watchRatio();
    };
    query.addEventListener('change', changed);
    this.stopRatio = () => query.removeEventListener('change', changed);
  }

  /** The camera: `screen = world * scale + [x, y]`. */
  get camera(): Camera {
    return this.cam;
  }

  /** The figures on the board. */
  get tokens(): ReadonlyMap<string, BoardToken> {
    return this.placed;
  }

  /** The figures the party sees, at their current positions even between steps. */
  get foesInPlay() {
    return [...this.placed.values()].flatMap((token) =>
      token.side === 'monsters' && !token.unseen ? [{ group_id: token.groupId, square: token.pos }] : [],
    );
  }

  /** The room above and below the selected figure in the uncovered part of the canvas. */
  get roomBySelection() {
    const { height } = this.clearSize;
    if (!this.field || height <= 0) return null;
    for (const token of this.placed.values()) {
      if (!token.selected) continue;
      const box = tokenBox(token, this.field.origin);
      return {
        above: box.head * this.cam.scale + this.cam.y,
        below: height - ((box.y + box.h) * this.cam.scale + this.cam.y),
      };
    }
    return null;
  }

  /** Animation speed: 1 is normal, 0 shows each result at once, and more than 1 is slower. */
  get speed(): number {
    return this.currentSpeed;
  }

  /** Setting the speed also ends the instant playback that `rush` started. */
  set speed(speed: number) {
    this.currentSpeed = speed;
    this.rushing = false;
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  /** Whether animations and pauses take no time. */
  get instant(): boolean {
    return this.rushing || this.currentSpeed === 0;
  }

  /** Replace the handlers, such as when the screen's callbacks change. */
  setHandlers(handlers: BoardHandlers): void {
    this.handlers = handlers;
  }

  /** Stop everything the board started: its timers, listeners, observer, and animation frame. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.#cancelLongPress();
    for (const undo of this.cleanup.splice(0)) undo();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    // Whatever awaits an animation or a pause goes on.
    for (const sleeper of this.sleepers) {
      clearTimeout(sleeper.timer);
      sleeper.done();
    }
    this.sleepers.clear();
    for (const tween of this.tweens) {
      tween.step(1);
      tween.done();
    }
    this.tweens.clear();
    this.pointers.clear();
    this.drag = null;
    delete this.canvas.dataset['boardCursor'];
  }

  // Scene

  /**
   * Set the battlefield. Setting the same one again does nothing. The camera shows all of a new one when it was showing
   * the whole battlefield, and otherwise stays where it is.
   */
  setField(field: BoardField): void {
    const origin = field.origin ?? [0, 0];
    const signature = JSON.stringify([
      field.width,
      field.height,
      origin,
      field.blocked,
      field.walls,
      field.exits,
      field.wilderness,
      field.reachableExits,
      field.seen ?? null,
      field.unseen ?? null,
      field.doors ?? [],
      Boolean(field.derived),
    ]);
    if (signature === this.signature) return;
    const before = this.field?.origin ?? origin;
    this.field = fieldOf({ ...field, origin });
    this.unseen = field.unseen ?? [];
    this.plan = planScenery(this.field);
    this.signature = signature;
    this.scenery = buildScenery(this.plan);
    // The battlefield can grow to the north or the west as the party sees more, and what is in view stays where it is.
    this.#shift((origin[0] - before[0]) * TILE_W, (origin[1] - before[1]) * TILE_H);
    this.#resize();
    // A cursor that is now off the battlefield comes back to it, and the screen hears of it.
    if (this.cursorSquare && !canStandOn(this.field, this.cursorSquare)) {
      this.cursorSquare = clampCursor(this.field, this.cursorSquare);
      this.#cursorMoved();
    }
  }

  /**
   * Replace the figures on the board with the settled state. A figure that is already there keeps the motion of an
   * animation that is running on it, and a figure that fades out stays until it has gone.
   */
  setTokens(tokens: readonly BoardToken[]): void {
    const heard = this.#cursorFigure();
    const next = new Map<string, Placed>();
    for (const token of tokens) {
      const before = this.placed.get(token.id);
      next.set(token.id, before ? this.#updated(before, token) : this.#placed(token, undefined));
    }
    for (const [id, token] of this.placed) if (token.leaving && !next.has(id)) next.set(id, token);
    this.placed = next;
    this.figuresChanged = true;
    this.#cursorFigureChanged(heard);
    this.redraw();
  }

  /** Change fields of one figure, like its facing or hit points. */
  patchToken(id: string, changes: Partial<Omit<BoardToken, 'id'>>): void {
    const token = this.placed.get(id);
    if (!token) return;
    const heard = this.#cursorFigure();
    Object.assign(token, changes);
    if (changes.facing) token.flip = this.#flip(token, token);
    if (changes.square) {
      token.pos = [changes.square[0], changes.square[1]];
      this.figuresChanged = true;
    }
    this.#cursorFigureChanged(heard);
    this.redraw();
  }

  hasToken(id: string): boolean {
    return this.placed.has(id);
  }

  addToken(token: BoardToken): void {
    const heard = this.#cursorFigure();
    this.placed.set(token.id, this.#placed(token, undefined));
    this.figuresChanged = true;
    this.#cursorFigureChanged(heard);
    this.redraw();
  }

  setBodies(bodies: readonly BoardBody[]): void {
    const heard = this.#cursorFigure();
    this.bodies = bodies;
    this.#cursorFigureChanged(heard);
    this.redraw();
  }

  /** Leave a body on a square, until the next `setBodies`. */
  addBody(square: Square, name?: string): void {
    const heard = this.#cursorFigure();
    this.bodies = [...this.bodies, { square, name }];
    this.#cursorFigureChanged(heard);
    this.redraw();
  }

  setEffects(effects: readonly BoardEffect[]): void {
    this.effects = effects;
    this.redraw();
  }

  /** Set what the floor shows: the squares a move reaches, a route, an area, the square pointed at, and an aim. */
  setHighlights(highlights: BoardHighlights): void {
    const hover = highlights.hover;
    if (hover && (!this.highlights.hover || keyOfSquare(hover) !== keyOfSquare(this.highlights.hover))) {
      this.lastPointed = 'hover';
    }
    this.highlights = highlights;
    this.redraw();
  }

  #placed(token: BoardToken, before: Placed | undefined): Placed {
    return {
      alpha: 1,
      offset: [0, 0],
      hurt: 0,
      ...token,
      size: token.size ?? 1,
      pos: [token.square[0], token.square[1]],
      flip: this.#flip(token, before),
      phase: phaseOf(token.id),
      busy: 0,
      leaving: false,
    };
  }

  /** Give a figure that is on the board the display fields of a new one, and leave the motion of its animations. */
  #updated(placed: Placed, token: BoardToken): Placed {
    placed.side = token.side;
    placed.groupId = token.groupId;
    placed.name = token.name;
    placed.badge = token.badge;
    placed.sprite = token.sprite;
    placed.facing = token.facing;
    placed.size = token.size ?? 1;
    placed.hp = token.hp;
    placed.able = token.able;
    placed.turnOver = token.turnOver;
    placed.acting = token.acting;
    placed.selected = token.selected;
    placed.target = token.target;
    placed.unseen = token.unseen;
    placed.played = token.played;
    placed.showHp = token.showHp;
    if (placed.leaving) {
      // A figure of the same id has come back, so the one that was fading stays.
      placed.leaving = false;
      placed.alpha = 1;
      placed.offset = [0, 0];
    }
    if (placed.busy === 0) {
      placed.square = token.square;
      placed.pos = [token.square[0], token.square[1]];
      placed.offset = [0, 0];
      placed.hurt = 0;
      placed.alpha = 1;
      placed.flip = this.#flip(token, placed);
    }
    return placed;
  }

  /** Run an animation that moves a figure, and keep a new set of figures from undoing it. */
  async #hold(token: Placed, work: () => Promise<void>): Promise<void> {
    token.busy += 1;
    try {
      await work();
    } finally {
      token.busy -= 1;
    }
  }

  #flip(token: BoardToken, before: Placed | undefined): boolean {
    if (token.facing?.includes('west')) return true;
    if (token.facing?.includes('east')) return false;
    return before ? before.flip : token.side === 'monsters';
  }

  // Animation

  #tween(duration: number, step: (t: number) => void): Promise<void> {
    if (this.destroyed || this.instant || duration <= 0) {
      step(1);
      this.redraw();
      return Promise.resolve();
    }
    return new Promise((done) => {
      this.tweens.add({ start: performance.now(), duration: duration * this.currentSpeed, step, done });
      this.redraw();
    });
  }

  /** Walk a figure along a path of squares. */
  async walk(id: string, path: readonly Square[]): Promise<void> {
    const token = this.placed.get(id);
    if (!token || path.length === 0) return;
    await this.#hold(token, () => this.#walk(token, path));
  }

  async #walk(token: Placed, path: readonly Square[]): Promise<void> {
    const perStep = Math.min(120, 760 / path.length);
    let from: Point = token.pos;
    for (const square of path) {
      const start: Point = [from[0], from[1]];
      if (square[0] !== start[0]) token.flip = square[0] < start[0];
      await this.#tween(perStep, (t) => {
        this.figuresChanged = true;
        token.pos = [start[0] + (square[0] - start[0]) * t, start[1] + (square[1] - start[1]) * t];
        // Each step is a small hop.
        token.offset = [0, -Math.sin(t * Math.PI) * 1.6];
      });
      from = square;
    }
    const heard = this.#cursorFigure();
    token.square = [from[0], from[1]];
    token.pos = [from[0], from[1]];
    token.offset = [0, 0];
    this.#cursorFigureChanged(heard);
  }

  /** Show an attack: a lunge and a cut in melee, or a missile that flies to the defender. */
  async strike(attackerId: string, defenderId: string, missile: boolean): Promise<void> {
    const attacker = this.placed.get(attackerId);
    const defender = this.placed.get(defenderId);
    if (!attacker || !defender || !this.field) return;
    await this.#hold(attacker, () => this.#strike(attacker, defender, missile));
  }

  async #strike(attacker: Placed, defender: Placed, missile: boolean): Promise<void> {
    const dx = defender.pos[0] - attacker.pos[0];
    const dy = defender.pos[1] - attacker.pos[1];
    if (dx !== 0) attacker.flip = dx < 0;
    if (missile) {
      const shot: Shot = {
        from: this.#feet(attacker.pos),
        to: this.#feet(defender.pos),
        t: 0,
      };
      this.shot = shot;
      await this.#tween(Math.min(460, 140 + Math.hypot(dx, dy) * 24), (t) => (shot.t = t));
      if (this.shot === shot) this.shot = null;
    } else {
      const reach = 0.36 / Math.max(1, Math.hypot(dx, dy));
      let cut = false;
      await this.#tween(190, (t) => {
        const swing = Math.sin(t * Math.PI);
        attacker.offset = [dx * reach * swing * TILE_W, dy * reach * swing * TILE_H];
        if (t > 0.4 && !cut) {
          cut = true;
          const [x, y] = this.#feet(defender.pos);
          this.#spark({ kind: 'cut', x, y: y - 10, duration: 200, flip: dx < 0 });
        }
      });
      attacker.offset = [0, 0];
    }
    this.redraw();
  }

  /** Flash and shake a figure that took a hit. */
  async flinch(id: string): Promise<void> {
    const token = this.placed.get(id);
    if (!token || !this.field) return;
    await this.#hold(token, () => this.#flinch(token));
  }

  async #flinch(token: Placed): Promise<void> {
    const [x, y] = this.#feet(token.pos);
    for (let index = 0; index < 7; index++) {
      const angle = (index / 7) * Math.PI * 2 + token.phase;
      this.#spark({
        kind: 'chip',
        x,
        y: y - 11,
        vx: Math.cos(angle) * 26,
        vy: Math.sin(angle) * 20 - 14,
        duration: 360,
      });
    }
    await this.#tween(200, (t) => {
      token.hurt = 1 - t;
      token.offset = [Math.sin(t * Math.PI * 4) * 1.6 * (1 - t), 0];
    });
    token.offset = [0, 0];
    token.hurt = 0;
    this.redraw();
  }

  /** Fade a figure out and take it off the board. */
  async remove(id: string): Promise<void> {
    const token = this.placed.get(id);
    if (!token) return;
    token.leaving = true;
    await this.#tween(300, (t) => {
      // A figure of the same id may have been set again, and then it stays as it is.
      if (!token.leaving) return;
      token.alpha = 1 - t;
      token.offset = [0, t * 3];
    });
    // The figure goes unless a figure of the same id came back while it faded.
    if (token.leaving && this.placed.get(id) === token) {
      const heard = this.#cursorFigure();
      this.placed.delete(id);
      this.figuresChanged = true;
      this.#cursorFigureChanged(heard);
    }
    this.redraw();
  }

  /** Send a ring of light out from a figure, as when it casts a spell. */
  flare(id: string, colour: string): void {
    const token = this.placed.get(id);
    if (!token || this.instant || !this.field) return;
    const [x, y] = this.#feet(token.pos);
    this.#spark({ kind: 'ring', x, y: y - 1, duration: 520, colour });
  }

  /** Float a short text up from a figure or a square. It shows at every speed, so no result goes by unseen. */
  floater(where: string | Square, text: string, colour: string): void {
    const pos = typeof where === 'string' ? this.placed.get(where)?.pos : where;
    if (!pos || !this.field) return;
    const [x, y] = this.#feet(pos);
    // Texts that start on the same spot stack upward, so one doesn't cover another.
    const now = performance.now();
    const stacked = this.floaters.filter(
      (other) => other.x === x && other.base === y && now - other.start < 500,
    ).length;
    this.floaters.push({
      x,
      base: y,
      y: y - 26 - stacked * 9,
      text,
      colour,
      start: now,
      duration: 1100 * Math.max(0.8, this.currentSpeed),
    });
    this.redraw();
  }

  /** Wait, at the animation speed. */
  pause(ms: number): Promise<void> {
    if (this.destroyed || this.instant) return Promise.resolve();
    return new Promise((done) => {
      const sleeper: Sleeper = {
        done,
        timer: setTimeout(() => {
          this.sleepers.delete(sleeper);
          done();
        }, ms * this.currentSpeed),
      };
      this.sleepers.add(sleeper);
    });
  }

  /**
   * Skip the playback: finish every movement and pause that's under way, and make each one that follows take no
   * time, until `endRush` or the next `setSpeed`.
   */
  rush(): void {
    this.rushing = true;
    for (const sleeper of this.sleepers) {
      clearTimeout(sleeper.timer);
      sleeper.done();
    }
    this.sleepers.clear();
    const running = [...this.tweens];
    this.tweens.clear();
    for (const tween of running) {
      tween.step(1);
      tween.done();
    }
    this.sparks = [];
    this.redraw();
  }

  /** Go back to the animation speed after a `rush`. */
  endRush(): void {
    this.rushing = false;
  }

  #spark(spark: SparkShape & { duration: number }): void {
    if (this.instant) return;
    this.sparks.push({
      ...spark,
      start: performance.now(),
      duration: spark.duration * Math.max(0.6, this.currentSpeed),
    });
  }

  // Camera

  private viewers = new Set<() => void>();

  private figuresChanged = false;

  /** Notify controls when figures move or the view changes. */
  watchView(listener: () => void): () => void {
    this.viewers.add(listener);
    return () => {
      this.viewers.delete(listener);
    };
  }

  get clearSize() {
    const { width, height } = this.#viewport();
    return { width: width - this.covered, height: height - this.coveredBottom };
  }

  /** Frame the party between rounds or follow a turn on a wide outdoor field. */
  showField(squares: readonly Square[]): void {
    if (!this.field || !this.field.wilderness) return;
    if (fitScale(this.field, this.#viewport()) * TILE_W >= 20) this.fit();
    else this.frameOn(squares, CLOSE_SCALE);
  }

  #viewport(): Viewport {
    const { covered, coveredBottom } = this;
    return { width: this.canvas.clientWidth, height: this.canvas.clientHeight, covered, coveredBottom };
  }

  /**
   * Say how much of the canvas's right edge and of its bottom the screen covers, in CSS pixels. What the camera shows fits
   * clear of both, and it fits again each time that they change. The close view keeps its scale and shows the target of a
   * pick, or the acting figure. As with a new size of the canvas, a view that the user has moved stays with Follow off.
   */
  setCovered(right: number, bottom = 0): void {
    if (this.covered === right && this.coveredBottom === bottom) return;
    const opened = this.coveredBottom !== bottom;
    this.covered = right;
    this.coveredBottom = bottom;
    if (opened && this.following) this.strayed = false;
    this.#refit();
    this.redraw();
    if (!opened || this.strayed || this.view.kind !== 'close') return;
    // A sheet that covered part of the view can be why it closed in on a battlefield that fits.
    if (this.following && !this.scaled && this.#fits()) {
      this.fit();
      return;
    }
    // The control that moves the sheet takes the focus, and the cursor with it, but the pick keeps its target.
    const target = this.still ? (this.cursorSquare ?? this.handlers.cursorStart?.()) : null;
    if (target) this.#showNow(target, CURSOR_MARGIN);
    else this.#showSubject(true);
  }

  /** Show a square of a pick at once, though the pick holds the view. The user moved what covers the square. */
  #showNow(square: Square, margin: number): void {
    if (!this.field || !this.following) return;
    this.#moveTo(showCamera(this.cam, this.field, this.#viewport(), square, margin), false);
  }

  /**
   * Hold the view still, such as while a pick is open, so nothing moves under what the user aims at. A turn or a blow
   * that would move the view waits, and the user still can move it.
   */
  setStill(still: boolean): void {
    if (this.still === still) return;
    this.still = still;
    if (still && this.goal?.auto) this.#stopGlide();
    else this.#proceed();
  }

  /** Lay out again a view that the canvas's size decides, unless the user has moved it. */
  #refit(): void {
    if (this.strayed) return;
    if (this.view.kind === 'whole') this.fit();
    else if (this.view.kind === 'squares') this.frameOn(this.view.squares, this.view.maxScale);
  }

  #resize(): void {
    if (this.destroyed) return;
    const ratio = window.devicePixelRatio || 1;
    const { width, height } = this.#viewport();
    if (width === 0 || height === 0) return;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.markText = smallestText();
    const was = this.laidOut;
    if (this.field) {
      const resized = was.width !== width || was.height !== height;
      if (resized && this.following) this.strayed = false;
      this.laidOut = { width, height };
      this.#refit();
      if (this.view.kind === 'close' && was.width === 0) this.#closeIn(false);
      // The close view stays where it is, and shows the acting figure again when it follows the fight.
      else if (this.view.kind === 'close' && resized) this.#showSubject(false);
    }
    this.redraw();
  }

  /** Whether the camera shows the whole battlefield, and no turn moves it. */
  get whole(): boolean {
    return this.view.kind === 'whole';
  }

  /** Say whether the camera follows the fight. Turning it on shows the acting figure, and turning it off stops the view. */
  setFollow(follow: boolean): void {
    if (this.following === follow) return;
    this.following = follow;
    if (follow) this.#showSubject(true);
    else if (this.goal?.auto) {
      this.#dropGoal();
      this.#pointAgain();
    }
  }

  #setView(view: View): void {
    const was = this.whole;
    this.view = view;
    if (this.whole !== was) this.handlers.onCamera?.(this.whole);
  }

  /** Show the whole battlefield. */
  fit(): void {
    this.#fit(false);
  }

  #fit(glide: boolean): void {
    this.#setView({ kind: 'whole' });
    const view = this.#viewport();
    if (this.field && view.width > 0) this.#moveTo(fitCamera(this.field, view), glide);
  }

  /** Show the whole battlefield, or go back to the acting figure in the close view. */
  toggleWhole(): void {
    this.scaled = true;
    if (this.whole) this.#closeIn(true);
    else this.#fit(true);
  }

  /**
   * Show a group of squares with room around them, no nearer than `maxScale` and no farther than the whole
   * battlefield. The camera keeps them in view as the canvas changes size, until a turn or the user moves it.
   */
  frameOn(squares: readonly Square[], maxScale = 3): void {
    if (squares.length === 0) return;
    // The squares are kept even before the canvas has a size, so the first layout frames them.
    this.#setView({ kind: 'squares', squares: squares.map(([x, y]) => [x, y]), maxScale });
    const view = this.#viewport();
    if (this.field && view.width > 0) this.#moveTo(frameCamera(this.field, view, squares, maxScale), false);
  }

  /** Put a square in the middle of the close view. A battlefield that fits at the close scale shows whole instead. */
  centreOn(square: Square): void {
    this.scaled = true;
    this.#close(square, true, false);
  }

  /**
   * Note whose turn starts, and show them when the camera follows the fight. The first turn of the battle closes in from
   * the whole battlefield, unless the user chose a scale. A creature that the party can't see moves nothing, because a
   * pan would say where it is. Squares that the screen framed, such as for the referee's lens, stay framed.
   *
   * @param id - The combatant, or null between rounds, when the selected member stands in for them.
   * @param margin - How many squares to keep between them and the edge of the view.
   * @param glide - Whether the view glides there. It jumps when the board opens in the middle of a battle.
   */
  startTurn(id: string | null, margin = 0, glide = true): void {
    this.subject = id === null ? null : { id, margin };
    if (id === null) return;
    if (this.field?.wilderness && this.following) {
      const square = this.#squareOf(id);
      if (square) this.showField([square]);
      return;
    }
    if (!this.following) this.opening = false;
    else if (this.view.kind === 'squares') this.#showSubject(glide);
    else if (!this.opening || (this.scaled && !this.whole)) {
      this.opening = false;
      this.#showSubject(glide);
    } else if (this.#squareOf(id)) {
      this.opening = false;
      if (!this.#fits()) this.#closeIn(glide, true);
    }
  }

  /**
   * Show a square of the fight, by the smallest pan that puts it `margin` squares inside the view. It does nothing while the
   * camera doesn't follow the fight or shows the whole battlefield, or for a square the party hasn't seen. Squares that the
   * screen framed stay as they are until the fight leaves the view.
   */
  show(square: Square, margin: number, glide = true): void {
    if (!this.field || !this.following || this.whole || !this.#seen(square)) return;
    // A view that the user is dragging is theirs.
    if (this.#dragging()) return;
    const now = this.goal?.camera ?? this.cam;
    if (this.view.kind === 'squares') {
      if (showsSquare(now, this.field, this.#viewport(), square)) return;
      this.opening = false;
    }
    const next = showCamera(now, this.field, this.#viewport(), square, margin);
    if (next === now) return;
    this.#setView({ kind: 'close' });
    this.#moveTo(next, glide, true);
  }

  #showSubject(glide: boolean): void {
    // While a creature that nobody sees acts, the view goes nowhere.
    const square = this.subject ? this.#squareOf(this.subject.id) : this.#subjectSquare();
    if (!square) return;
    if (this.cutShort && this.following && this.view.kind === 'close' && !this.#dragging())
      this.#closeIn(glide, true);
    else this.show(square, this.subject?.margin ?? CURSOR_MARGIN, glide);
  }

  /**
   * Say whose turn the board takes orders for. A press or a long press during which this changes does nothing.
   *
   * @param turn - A text that names the turn.
   */
  setTurn(turn: string): void {
    if (turn === this.turn) return;
    this.turn = turn;
    this.turns += 1;
  }

  /** Whether the user is moving the view with a pointer. */
  #dragging(): boolean {
    return this.drag?.kind === 'pinch' || (this.drag?.kind === 'pan' && this.drag.moved);
  }

  /** Where the acting figure stands, or the selected member when no turn is under way. */
  #subjectSquare(): Square | null {
    const acting = this.subject && this.#squareOf(this.subject.id);
    if (acting) return acting;
    for (const token of this.placed.values())
      if (token.selected && this.#seen(token.square)) return token.square;
    return null;
  }

  /** The square of a figure that the board draws, or null. */
  #squareOf(id: string): Square | null {
    const square = this.placed.get(id)?.square;
    return square && this.#seen(square) ? square : null;
  }

  /** Whether a square is on the battlefield and the party has seen it, so a figure on it is drawn. */
  #seen([x, y]: Point): boolean {
    if (!this.field || !this.plan) return true;
    const [ox, oy] = this.field.origin;
    const [column, row] = [Math.round(x) - ox, Math.round(y) - oy];
    return this.plan.inside(column, row) && this.plan.seen(column, row);
  }

  /** Go to the close view of the acting figure. `auto` says that the user didn't ask for it. */
  #closeIn(glide: boolean, auto = false): void {
    if (!this.field) return;
    const [ox, oy] = this.field.origin;
    const middle: Square = [ox + Math.floor(this.field.width / 2), oy + Math.floor(this.field.height / 2)];
    this.#close(this.#subjectSquare() ?? middle, glide, true, auto);
  }

  /** Whether all of the battlefield fits at the close scale or larger, so there is no closer view to go to. */
  #fits(): boolean {
    const view = this.#viewport();
    return this.field !== null && view.width > 0 && fitScale(this.field, view) >= this.closeScale;
  }

  #close(square: Square, glide: boolean, within: boolean, auto = false): void {
    if (!this.field) return;
    const view = this.#viewport();
    if (this.#fits()) {
      this.#fit(glide);
      return;
    }
    this.#setView({ kind: 'close' });
    if (view.width > 0)
      this.#moveTo(centreCamera(this.field, view, square, this.closeScale, { within }), glide, auto);
  }

  /**
   * Move the camera, over a beat of the playback or at once. `auto` says that the fight moves it and not the user, so it
   * waits while a pick is open.
   */
  #moveTo(camera: Camera, glide: boolean, auto = false): void {
    this.#stopGlide();
    this.goal = null;
    this.strayed = false;
    this.cutShort = false;
    const from = this.cam;
    if (camera.scale === from.scale && camera.x === from.x && camera.y === from.y) return;
    this.goal = { camera, glide, auto };
    this.#proceed();
  }

  /**
   * Set off for the goal, unless something holds the view: a press, which lands on what it was aimed at, or for a move that
   * the user didn't ask for, a pick.
   */
  #proceed(): void {
    const { goal } = this;
    if (!goal || this.glide || this.pointers.size > 0 || (goal.auto && this.still)) return;
    if (goal.glide && !this.instant && !this.destroyed) {
      this.#startGlide(goal.camera);
      return;
    }
    this.goal = null;
    this.cam = goal.camera;
    if (goal.glide) this.#pointAgain();
    this.redraw();
  }

  #startGlide(goal: Camera): void {
    const from = this.cam;
    const view = this.#viewport();
    this.glide = {
      start: performance.now(),
      duration: GLIDE_MS * this.currentSpeed,
      step: (t) => (this.cam = t >= 1 ? goal : betweenCameras(from, goal, t * (2 - t), view)),
      done: () => {
        this.glide = null;
        this.goal = null;
        this.#pointAgain();
      },
    };
    this.tweens.add(this.glide);
    this.redraw();
  }

  /** Stop the view where it is on its way. `goal` still says where it was going. */
  #stopGlide(): void {
    if (this.glide) this.tweens.delete(this.glide);
    this.glide = null;
  }

  /** Take a view that is on its way to its end at once, and drop a move that waits. */
  #settle(): void {
    if (this.glide && this.goal) this.cam = this.goal.camera;
    this.#dropGoal();
  }

  /** Stop the view where it is, and forget where it was going. */
  #dropGoal(): void {
    if (this.goal && this.goal.camera.scale !== this.cam.scale) this.cutShort = true;
    this.#stopGlide();
    this.goal = null;
  }

  /** Report the target square again where it is now, after the view moved. A mouse that rests chooses no other one. */
  #pointAgain(): void {
    if (this.destroyed) return;
    if (this.cursorSquare) this.#announceCursor(this.cursorSquare);
    // The tip names the way that the user points: with the mouse, or with the keys.
    if (this.hovered && !this.byKeys) this.handlers.onHover?.(this.#placeOf(this.hovered));
  }

  /** Make the square under the mouse the target. */
  #pointAt(hit: BoardHit): void {
    this.hovered = hit.cell;
    this.byKeys = false;
    this.#bringCursor(hit.cell);
    this.lastPointed = 'hover';
    this.handlers.onHover?.(hit);
  }

  /** Put the cursor, while it shows, on a square that the pointer chose. */
  #bringCursor(square: Square | null, shows = this.cursorSquare !== null || this.cursorAway): void {
    if (!shows) return;
    if (square && this.takesCursor(square)) {
      this.cursorAway = false;
      this.cursorSquare = square;
      this.#announceCursor(square);
    } else {
      this.#hideCursor();
      this.cursorAway = true;
    }
  }

  /** Whether the user moved the mouse since the target was chosen. After an arrow key, a tremble of the hand is no move. */
  #moved(at: Point): boolean {
    const from = this.rest;
    if (!from) return true;
    const distance = Math.hypot(at[0] - from[0], at[1] - from[1]);
    return distance > (this.byKeys ? TREMBLE : 0);
  }

  /** Move the world under the camera by a distance in units of the art. */
  #shift(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    if (this.glide) this.#settle();
    const moved = ({ scale, x, y }: Camera): Camera => ({ scale, x: x + dx * scale, y: y + dy * scale });
    this.cam = moved(this.cam);
    if (this.painted) this.painted = moved(this.painted);
    if (this.pressed) this.pressed = moved(this.pressed);
    if (this.goal) this.goal = { ...this.goal, camera: moved(this.goal.camera) };
  }

  /** The point of the canvas over a square's middle, or over a figure's head. */
  pointOf(where: string | Square): Point | null {
    if (!this.field) return null;
    if (typeof where !== 'string') return squareCentre(this.cam, this.field, where);
    const token = this.placed.get(where);
    if (!token) return null;
    const box = tokenBox(token, this.field.origin);
    return [box.feetX * this.cam.scale + this.cam.x, box.head * this.cam.scale + this.cam.y];
  }

  /** Zoom by hand. The new scale is the close view's from then on. */
  zoom(factor: number, centre?: Point): void {
    const { width, height } = this.#viewport();
    this.#settle();
    this.cam = zoomCamera(this.cam, factor, centre ?? [width / 2, height / 2]);
    this.closeScale = this.cam.scale;
    this.cutShort = false;
    this.scaled = true;
    this.#setView({ kind: 'close' });
    this.redraw();
  }

  /** Move the camera by hand, by a number of screen pixels. */
  pan(dx: number, dy: number): void {
    this.#settle();
    this.cam = { ...this.cam, x: this.cam.x + dx, y: this.cam.y + dy };
    this.strayed = true;
    if (this.view.kind === 'squares') this.#setView({ kind: 'close' });
    this.redraw();
  }

  /** What the terrain of a square is, such as `Floor`, `Door, closed`, `Exit`, or `Solid rock`, for the screen's tip. */
  terrainOf(square: Square): string[] {
    return this.plan ? describeTerrain(this.plan, square) : [];
  }

  // Keyboard cursor

  /** The square the keyboard cursor is on, or null while it isn't showing. */
  get cursor(): Square | null {
    return this.cursorSquare;
  }

  /** What is under the keyboard cursor now, or null while it isn't showing. */
  get cursorPlace(): BoardCursor | null {
    return this.cursorSquare ? this.#cursorInfo(this.cursorSquare) : null;
  }

  /** Put the keyboard cursor on a square, keep it in view, and report it. Null takes the cursor away. */
  setCursor(square: Square | null): void {
    if (!square || !this.field) {
      this.#hideCursor();
      return;
    }
    this.cursorSquare = canStandOn(this.field, square)
      ? [square[0], square[1]]
      : clampCursor(this.field, square);
    this.#cursorMoved();
  }

  /** Whether the keyboard cursor can be on a square: a cone can be aimed past the field's edge, where it can't. */
  takesCursor(square: Square): boolean {
    return this.field !== null && canStandOn(this.field, square);
  }

  /** Shows the cursor where the screen wants it, or on the selected member when the screen doesn't say. */
  #showCursor(start: Square | null | undefined): void {
    if (!this.field) return;
    if (start) {
      this.setCursor(start);
      return;
    }
    const middle = this.#viewport();
    const centre = hitTest([middle.width / 2, middle.height / 2], this.cam, this.field, []).cell;
    this.cursorSquare = startCursor(this.field, this.placed.values(), centre ?? this.field.origin);
    this.#cursorMoved();
  }

  #hideCursor(): void {
    this.cursorAway = false;
    if (!this.cursorSquare) return;
    this.cursorSquare = null;
    delete this.canvas.dataset['boardCursor'];
    this.handlers.onCursor?.(null);
    this.redraw();
  }

  #cursorMoved(): void {
    const square = this.cursorSquare;
    if (!square || !this.field) return;
    this.lastPointed = 'cursor';
    // The user moved the cursor, so the view goes with it, whether or not it follows the fight. A move that waits for a
    // pick to end still comes after it.
    if (this.glide) this.#settle();
    this.cam = showCamera(this.cam, this.field, this.#viewport(), square, CURSOR_MARGIN);
    this.cursorAway = false;
    this.hovered = null;
    this.byKeys = true;
    this.#announceCursor(square);
  }

  #announceCursor(square: Square): void {
    this.canvas.dataset['boardCursor'] = 'on';
    this.handlers.onCursor?.(this.#cursorInfo(square));
    this.redraw();
  }

  /** Who stands and who lies on the target square, which is what the screen reader hears first. */
  #cursorFigure(): string | null {
    const square = this.cursorSquare ?? this.hovered;
    if (!square) return null;
    const key = keyOfSquare(square);
    const bodies = this.bodies.filter((body) => keyOfSquare(body.square) === key);
    return [tokenOn(this.placed.values(), square)?.id, ...bodies.map(({ name }) => name)].join('|');
  }

  /** Report the target square again when a figure or a body came onto it or left it. */
  #cursorFigureChanged(before: string | null): void {
    if (this.#cursorFigure() !== before) this.#pointAgain();
  }

  /** What is on a square, as a pointer there would say it. */
  #placeOf(square: Square): BoardHit {
    const token = tokenOn(this.placed.values(), square);
    return {
      square: this.#inField(square) ? square : null,
      cell: square,
      exitEdge: this.#exitEdge(square),
      tokenId: token?.id ?? null,
      point: token ? this.pointOf(token.id) : this.pointOf(square),
    };
  }

  #cursorInfo(square: Square): BoardCursor {
    return {
      ...this.#placeOf(square),
      cell: square,
      text: this.plan
        ? describeSquare(
            { plan: this.plan, tokens: this.placed.values(), bodies: this.bodies, effects: this.effects },
            square,
          )
        : '',
    };
  }

  #inField(square: Square): boolean {
    const field = this.field;
    if (!field) return false;
    const [ox, oy] = field.origin;
    return (
      square[0] >= ox && square[1] >= oy && square[0] < ox + field.width && square[1] < oy + field.height
    );
  }

  // Input

  #listen(): void {
    const canvas = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ): void => {
      canvas.addEventListener(type, handler, options);
      this.cleanup.push(() => canvas.removeEventListener(type, handler, options));
    };
    const point = (event: { clientX: number; clientY: number }): Point => {
      const box = canvas.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
    };
    canvas.style.touchAction = 'none';

    on('pointerdown', (event) => {
      this.longPressed = false;
      // A right or middle button belongs to the context menu and the browser, not to a click or a pan.
      this.rightPress = event.button === 2 ? this.turns : null;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // A pointer that is no longer active can't be captured. The gesture goes on without it.
      }
      this.pressed = this.painted;
      const hit = this.hit(point(event), this.painted);
      const press: Press = {
        at: point(event),
        turn: this.turns,
        square: hit.cell && keyOfSquare(hit.cell),
        points: false,
      };
      this.pointers.set(event.pointerId, press);
      if (event.pointerType !== 'touch') {
        const target = this.cursorSquare ?? this.hovered;
        if (target && hit.cell && keyOfSquare(target) !== keyOfSquare(hit.cell)) {
          press.points = true;
          this.#pointAt(hit);
        }
        this.rest = [event.clientX, event.clientY];
      }
      // The press is on what the view shows now, so a view on its way stops until the pointer lifts.
      this.#stopGlide();
      if (this.pointers.size === 1) {
        this.drag = { kind: 'pan', start: point(event), last: point(event), moved: false };
        if (event.pointerType === 'touch') this.#startLongPress(press);
      } else {
        this.#cancelLongPress();
        this.drag = { kind: 'pinch', spread: this.#spread() };
      }
    });
    on('pointermove', (event) => {
      const at = point(event);
      const press = this.pointers.get(event.pointerId);
      if (!press) {
        const moved: Point = [event.clientX, event.clientY];
        if (!this.#moved(moved)) return;
        this.rest = moved;
        this.#pointAt(this.hit(at, this.painted));
        return;
      }
      press.at = at;
      const drag = this.drag;
      if (this.pointers.size >= 2 && drag?.kind === 'pinch') {
        const spread = this.#spread();
        this.zoom(spread.distance / drag.spread.distance, spread.centre);
        this.cam = {
          ...this.cam,
          x: this.cam.x + spread.centre[0] - drag.spread.centre[0],
          y: this.cam.y + spread.centre[1] - drag.spread.centre[1],
        };
        drag.spread = spread;
        return;
      }
      if (drag?.kind !== 'pan') return;
      const [dx, dy] = [at[0] - drag.start[0], at[1] - drag.start[1]];
      if (!drag.moved && Math.hypot(dx, dy) > 6) {
        drag.moved = true;
        this.#cancelLongPress();
        // The view is the user's now. It drops where it was going, but not the scale it was going to.
        if (this.goal) this.cam = zoomCamera(this.cam, this.goal.camera.scale / this.cam.scale, at);
        this.goal = null;
      }
      if (drag.moved) this.pan(at[0] - drag.last[0], at[1] - drag.last[1]);
      drag.last = at;
    });
    const release = (event: PointerEvent, onBoard = true): void => {
      const press = this.pointers.get(event.pointerId);
      if (!press) return;
      const where = point(event);
      this.pointers.delete(event.pointerId);
      const drag = this.drag;
      if (this.pointers.size === 0) this.drag = null;
      this.#cancelLongPress();
      const clicked = onBoard && event.type === 'pointerup' && drag?.kind === 'pan' && !drag.moved;
      const hit = this.hit(where, this.pressed);
      // A click is on one square and in one turn: where and when the press began, and where and when it lifts.
      const same = press.turn === this.turns && press.square === (hit.cell && keyOfSquare(hit.cell));
      if (clicked && !this.longPressed && same && !press.points) {
        const touch = event.pointerType === 'touch';
        if (touch) this.#bringCursor(hit.cell);
        this.handlers.onClick?.({ ...hit, touch, keyboard: false });
      }
      if (this.pointers.size === 0) this.pressed = null;
      this.#proceed();
    };
    on('pointerup', (event) => release(event));
    on('contextmenu', (event) => {
      event.preventDefault();
      // A long press on a phone can raise this event too, after the board's own timer has answered it.
      if (this.longPressed) return;
      this.#cancelLongPress();
      this.longPressed = true;
      const began = [...this.pointers.values()].map((press) => press.turn);
      if (this.rightPress !== null) began.push(this.rightPress);
      this.rightPress = null;
      if (began.some((turn) => turn !== this.turns)) return;
      const hit = this.hit(point(event), this.pressed ?? this.painted);
      const touch = (event as PointerEvent).pointerType === 'touch';
      if (!touch) this.#pointAt(hit);
      this.handlers.onContext?.({ ...hit, touch, keyboard: false });
    });
    on('pointercancel', (event) => release(event));
    // The browser can take the pointer away without a release, and this event also follows each release.
    on('lostpointercapture', (event) => release(event));
    on('pointerleave', (event) => {
      // A finger leaves the board each time it lifts, and what it tapped stays the thing pointed at.
      if (event.pointerType !== 'touch') {
        this.hovered = null;
        if (this.cursorSquare) this.#announceCursor(this.cursorSquare);
        else
          this.handlers.onHover?.({ square: null, cell: null, exitEdge: null, tokenId: null, point: null });
      }
    });
    on(
      'wheel',
      (event) => {
        event.preventDefault();
        this.zoom(Math.exp(-event.deltaY * 0.0015), point(event));
      },
      { passive: false },
    );
    on('focus', () => {
      const start = this.handlers.cursorStart?.();
      if (!focusVisible(canvas)) {
        // A click that brings the focus back to a choice of targets leaves the cursor where it would be if the focus had
        // never gone, for Space and the arrow keys. The view stays, because the click is on what it shows.
        if (start) this.#bringCursor(start, true);
        return;
      }
      // A keyboard user who tabs to the board gets the cursor at once.
      // The nearest square that takes the cursor is another aim, so the cursor waits for an arrow key.
      if (start === null || (start && !this.takesCursor(start))) return;
      this.#showCursor(start);
    });
    on('blur', () => {
      this.#hideCursor();
    });

    // The keys run in the capture phase on the window, before an ancestor's own key handlers, such as a battle
    // screen that has keys of its own.
    const win = canvas.ownerDocument.defaultView;
    if (win) {
      const capture = (event: KeyboardEvent): void => {
        if (event.target !== canvas || !this.#key(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      win.addEventListener('keydown', capture, true);
      this.cleanup.push(() => win.removeEventListener('keydown', capture, true));
      // A press that the canvas couldn't capture can end outside it, where it makes no click.
      const outside = (event: PointerEvent): void => {
        if (event.target !== canvas) release(event, false);
      };
      for (const type of ['pointerup', 'pointercancel'] as const) {
        win.addEventListener(type, outside, true);
        this.cleanup.push(() => win.removeEventListener(type, outside, true));
      }
      // When a menu or a dialog over the board closes, the browser reports a mouse at rest there as a move on the canvas.
      const elsewhere = (event: PointerEvent): void => {
        if (event.target !== canvas) this.rest = [event.clientX, event.clientY];
      };
      win.addEventListener('pointermove', elsewhere, true);
      this.cleanup.push(() => win.removeEventListener('pointermove', elsewhere, true));
    }
  }

  /** Raises the context request when a finger stays down on the board, without moving, for about half a second. */
  #startLongPress(press: Press): void {
    const { at } = press;
    this.#cancelLongPress();
    this.longPress = setTimeout(() => {
      this.longPress = null;
      this.longPressed = true;
      if (press.turn !== this.turns) return;
      this.handlers.onContext?.({ ...this.hit(at, this.pressed), touch: true, keyboard: false });
    }, LONG_PRESS_MS);
  }

  #cancelLongPress(): void {
    if (this.longPress !== null) clearTimeout(this.longPress);
    this.longPress = null;
  }

  #spread(): { distance: number; centre: Point } {
    const [a, b] = [...this.pointers.values()].map(({ at }) => at);
    if (!a || !b) return { distance: 1, centre: a ?? [0, 0] };
    return {
      distance: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])),
      centre: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
    };
  }

  /**
   * Handle a key on the focused board and return whether it was used. The arrow keys move the cursor, and Shift and
   * an arrow key pan. Enter chooses the cursor's square when it is showing, and Escape takes the cursor away. Plus and minus zoom, and
   * zero shows the whole battlefield or goes back from it. Every other key, and every key with Ctrl, Cmd, or Alt, goes on to the screen.
   */
  #key(event: KeyboardEvent): boolean {
    if (event.metaKey || event.ctrlKey || event.altKey || !this.field) return false;
    const key = event.key;
    const arrow = ARROW_STEPS.get(key);
    if (arrow) {
      if (event.shiftKey) {
        this.pan(-arrow[0] * PAN_STEP, -arrow[1] * PAN_STEP);
        return true;
      }
      const from = this.cursorSquare;
      if (!from) this.#showCursor(this.handlers.cursorStart?.());
      else {
        this.cursorSquare = stepCursor(this.field, from, key);
        this.#cursorMoved();
      }
      return true;
    }
    if (key === 'Enter') {
      const square = this.cursorSquare;
      // With no cursor showing, Enter belongs to the screen, such as to confirm what a click picked.
      if (!square) return !event.repeat && this.handlers.onEnter?.() === true;
      // The next character is selected after an act, so a held key would act for them on the same square.
      if (event.repeat) return true;
      const info = this.#cursorInfo(square);
      const click: BoardClick = { ...info, touch: false, keyboard: true };
      this.handlers.onClick?.(click);
      return true;
    }
    if ((key === 'F10' && event.shiftKey) || key === 'ContextMenu') {
      const square = this.cursorSquare;
      if (!square) return false;
      // The turn can pass while the key is held, and the menu would be the next character's.
      if (event.repeat) return true;
      this.handlers.onContext?.({ ...this.#cursorInfo(square), touch: false, keyboard: true });
      return true;
    }
    if (key === ' ' && this.cursorSquare)
      return this.handlers.onChoose?.(this.#cursorInfo(this.cursorSquare)) ?? false;
    if (key === 'Escape' && this.cursorSquare) {
      if (this.handlers.leavesEscape?.() === true) return false;
      this.#hideCursor();
      this.handlers.onCancel?.();
      return true;
    }
    if (key === '+' || key === '=') this.zoom(1.25);
    else if (key === '-' || key === '_') this.zoom(0.8);
    else if (key === '0') this.toggleWhole();
    else return false;
    return true;
  }

  /**
   * Return what's under a point of the canvas: `square` is the battlefield's square there, or null off the
   * battlefield. `cell` is the square the grid would have there either way, which is how a click just past an exit is
   * told from a click on nothing. A point on a figure is on the figure's own square, also where its head stands over the
   * one behind.
   *
   * @param point - The point, in CSS pixels.
   * @param camera - The camera to read it against, such as the one on screen. Without one, it's the camera as it is now.
   */
  hit(point: Point, camera: Camera | null = null): BoardHit {
    if (!this.field) return { square: null, cell: null, exitEdge: null, tokenId: null, point };
    const hit = hitTest(point, camera ?? this.cam, this.field, this.placed.values());
    const figure = hit.tokenId === null ? undefined : this.placed.get(hit.tokenId);
    // The rest of a square is its figure's too, so a click there means what Enter means there.
    if (!figure) return hit.cell ? { ...this.#placeOf(hit.cell), point } : hit;
    return { ...this.#placeOf([figure.square[0], figure.square[1]]), tokenId: figure.id, point };
  }

  /** The exit that a square lies just past, by its edge key. */
  #exitEdge(cell: Square | null): string | null {
    return cell && this.plan ? exitPast(this.plan, cell) : null;
  }

  // Drawing

  /** Draw at the next animation frame. */
  redraw(): void {
    if (this.destroyed || this.frame !== null) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = null;
      if (this.destroyed) return;
      for (const tween of [...this.tweens]) {
        // A frame's time can be a little before the start of a tween that began while the frame was on its way.
        const t = Math.max(0, Math.min(1, (now - tween.start) / tween.duration));
        tween.step(t);
        if (t >= 1) {
          this.tweens.delete(tween);
          tween.done();
        }
      }
      this.floaters = this.floaters.filter((floater) => now - floater.start < floater.duration);
      this.sparks = this.sparks.filter((spark) => now - spark.start < spark.duration);
      this.#draw(now);
      if (this.tweens.size || this.floaters.length || this.sparks.length) this.redraw();
    });
  }

  /** The point on the floor where a figure on a square stands, in units of the art. */
  #feet(square: Point): Point {
    return feetOf(square, this.field?.origin ?? [0, 0]);
  }

  #draw(now: number): void {
    const moved = this.painted !== this.cam;
    this.painted = this.cam;
    if (moved || this.figuresChanged) {
      this.figuresChanged = false;
      for (const listener of this.viewers) listener();
    }
    const main = this.context;
    const ratio = window.devicePixelRatio || 1;
    const { width: clientWidth, height: clientHeight } = this.#viewport();
    main.setTransform(1, 0, 0, 1, 0, 0);
    main.fillStyle = COLOURS.void;
    main.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.field || !this.scenery) return;

    // Paint the scene at a whole number of pixels to the unit, covering what the camera sees.
    const { scale, x: camX, y: camY } = this.cam;
    const density = scale * ratio;
    const whole = Math.max(1, Math.ceil(density - 0.02));
    const view = {
      left: -camX / scale,
      top: -camY / scale,
      width: clientWidth / scale,
      height: clientHeight / scale,
    };
    const left = Math.floor(view.left * whole) / whole;
    const top = Math.floor(view.top * whole) / whole;
    const sceneW = Math.ceil(view.width * whole) + whole + 1;
    const sceneH = Math.ceil(view.height * whole) + whole + 1;
    if (this.scene.width !== sceneW || this.scene.height !== sceneH) {
      this.scene.width = sceneW;
      this.scene.height = sceneH;
    }
    const hover = this.highlights.hover ?? null;
    const pointed =
      hover && this.cursorSquare
        ? this.lastPointed === 'hover'
          ? hover
          : this.cursorSquare
        : (hover ?? this.cursorSquare);
    this.pointed = pointed ? keyOfSquare(pointed) : null;
    const scene = this.sceneContext;
    scene.setTransform(1, 0, 0, 1, 0, 0);
    scene.clearRect(0, 0, sceneW, sceneH);
    scene.setTransform(whole, 0, 0, whole, -left * whole, -top * whole);
    scene.imageSmoothingEnabled = false;
    this.#drawScene(scene, this.scenery, this.field, now, view);

    main.imageSmoothingEnabled = true;
    main.imageSmoothingQuality = 'high';
    const shrink = density / whole;
    main.drawImage(
      this.scene,
      (left - view.left) * density,
      (top - view.top) * density,
      sceneW * shrink,
      sceneH * shrink,
    );

    main.setTransform(ratio, 0, 0, ratio, 0, 0);
    const shadow = main.createRadialGradient(
      clientWidth / 2,
      clientHeight / 2,
      Math.min(clientWidth, clientHeight) * 0.42,
      clientWidth / 2,
      clientHeight / 2,
      Math.hypot(clientWidth, clientHeight) * 0.6,
    );
    shadow.addColorStop(0, 'rgba(4, 3, 9, 0)');
    shadow.addColorStop(1, 'rgba(4, 3, 9, 0.62)');
    main.fillStyle = shadow;
    main.fillRect(0, 0, clientWidth, clientHeight);
    this.#drawCursor(main, this.field);
    this.#drawText(main, this.field, now);
  }

  #drawScene(
    scene: Ctx,
    scenery: Scenery,
    field: SceneField,
    now: number,
    view: { left: number; top: number; width: number; height: number },
  ): void {
    const { height } = field;
    const [, oy] = field.origin;
    const { floor, left, top, rows } = scenery;
    scene.drawImage(floor, left, top);
    drawUnseenShade(scene, field.origin, this.unseen);
    this.#drawFloorMarks(scene, field, now);

    const firstRow = Math.max(0, Math.floor(view.top / TILE_H) - 1);
    const lastRow = Math.min(height - 1, Math.ceil((view.top + view.height) / TILE_H) + 2);
    const standing = new Map<number, Placed[]>();
    for (const token of this.placed.values()) {
      const row = Math.round(token.pos[1]) - oy;
      const list = standing.get(row) ?? [];
      list.push(token);
      standing.set(row, list);
    }
    for (let row = firstRow; row <= lastRow; row++) {
      const strip = rows[row];
      if (strip) scene.drawImage(strip.canvas, left, strip.top);
      const tokens = standing.get(row);
      if (!tokens) continue;
      tokens.sort((a, b) => a.pos[0] - b.pos[0]);
      for (const token of tokens) this.#drawToken(scene, field, token, now);
    }
    // Hit points go on top of every figure, so a figure in the next row doesn't cover them.
    for (const token of this.placed.values()) this.#drawHitPoints(scene, field, token);
    for (const token of this.placed.values()) this.#drawMark(scene, field, token);
    this.#drawSparks(scene, now);
  }

  #drawFloorMarks(scene: Ctx, field: SceneField, now: number): void {
    const [ox, oy] = field.origin;
    const corner = ([x, y]: Square): Point => [(x - ox) * TILE_W, (y - oy) * TILE_H];
    const fill = (square: Square, colour: string): void => {
      const [x, y] = corner(square);
      scene.fillStyle = colour;
      scene.fillRect(x + 1, y + 1, TILE_W - 1, TILE_H - 1);
    };
    // Draw a line along each side of a group of squares that has no square of the group beyond it.
    const outline = (
      squares: readonly Square[],
      has: (x: number, y: number) => boolean,
      colour: string,
    ): void => {
      scene.fillStyle = colour;
      for (const [sx, sy] of squares) {
        const [x, y] = corner([sx, sy]);
        if (!has(sx, sy - 1)) scene.fillRect(x + 1, y + 1, TILE_W - 1, 1);
        if (!has(sx, sy + 1)) scene.fillRect(x + 1, y + TILE_H - 1, TILE_W - 1, 1);
        if (!has(sx - 1, sy)) scene.fillRect(x + 1, y + 1, 1, TILE_H - 1);
        if (!has(sx + 1, sy)) scene.fillRect(x + TILE_W - 1, y + 1, 1, TILE_H - 1);
      }
    };
    const brackets = (square: Square, colour: string, length = 4, inset = 1): void => {
      const [x, y] = corner(square);
      const [l, t, r, b] = [x + inset, y + inset, x + TILE_W - inset + 1, y + TILE_H - inset + 1];
      scene.fillStyle = colour;
      const corners: readonly (readonly [number, number, number, number])[] = [
        [l, t, 1, 1],
        [r, t, -1, 1],
        [l, b, 1, -1],
        [r, b, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        scene.fillRect(dx > 0 ? cx : cx - length, dy > 0 ? cy : cy - 1, length, 1);
        scene.fillRect(dx > 0 ? cx : cx - 1, dy > 0 ? cy : cy - length, 1, length);
      }
    };
    const pulse = this.ambient ? 0.5 + 0.5 * Math.sin(now / 260) : 0.5;
    const { moves, path, area, hover, aim } = this.highlights;

    for (const body of this.bodies) {
      const [x, y] = this.#feet(body.square);
      scene.fillStyle = 'rgba(96, 14, 20, 0.5)';
      scene.beginPath();
      scene.ellipse(x, y - 2, 8, 3.5, 0, 0, Math.PI * 2);
      scene.fill();
      scene.drawImage(remainsPicture(), Math.round(x) - 5, Math.round(y) - 5);
    }
    for (const effect of this.effects) {
      for (const square of effect.squares) {
        if (effect.kind === 'web') this.#drawWeb(scene, corner(square));
        else this.#drawBurning(scene, corner(square), now);
      }
    }
    if (moves) {
      for (const ends of [false, true]) {
        const squares: Square[] = [];
        for (const [key, move] of moves) if (move.endsMove === ends) squares.push(squareOfKey(key));
        const colour = ends ? COLOURS.moveEnds : COLOURS.move;
        for (const square of squares) fill(square, rgba(colour, 0.13));
        outline(squares, (x, y) => moves.get(squareKey(x, y))?.endsMove === ends, rgba(colour, 0.85));
      }
    }
    if (area) {
      const within = new Set(area.map(([x, y]) => squareKey(x, y)));
      for (const square of area) fill(square, rgba(COLOURS.area, 0.22 + pulse * 0.14));
      outline(area, (x, y) => within.has(squareKey(x, y)), rgba(COLOURS.area, 0.95));
    }
    if (path && path.length > 1) {
      scene.fillStyle = '#ffffff';
      const centres = path.map((square): Point => {
        const [x, y] = corner(square);
        return [x + TILE_W / 2, y + TILE_H / 2 + 1];
      });
      for (let index = 1; index < centres.length; index++) {
        const [ax, ay] = at(centres, index - 1);
        const [bx, by] = at(centres, index);
        scene.fillRect(Math.round((ax + bx) / 2) - 1, Math.round((ay + by) / 2) - 1, 2, 2);
        if (index < centres.length - 1) scene.fillRect(bx - 2, by - 2, 3, 3);
      }
      const goal = at(path, path.length - 1);
      brackets(goal, '#ffffff', 5);
      const [gx, gy] = this.#feet(goal);
      for (const [dx, dy] of ellipseOf(8, 4).edge) scene.fillRect(gx + dx, gy - 1 + dy, 1, 1);
    }
    if (aim) brackets(aim, '#ffb347', 6, 0);
    if (hover) brackets(hover, 'rgba(255, 255, 255, 0.8)');
  }

  #drawWeb(scene: Ctx, [x, y]: Point): void {
    const cx = x + TILE_W / 2;
    const cy = y + TILE_H / 2;
    scene.strokeStyle = 'rgba(236, 240, 250, 0.62)';
    scene.lineWidth = 0.75;
    scene.beginPath();
    const spokes: readonly Point[] = [
      [0, 0],
      [TILE_W / 2, 0],
      [TILE_W, 0],
      [TILE_W, TILE_H / 2],
    ];
    for (const [ex, ey] of spokes) {
      scene.moveTo(x + ex, y + ey);
      scene.lineTo(x + TILE_W - ex, y + TILE_H - ey);
    }
    for (const size of [0.33, 0.66, 1]) {
      scene.moveTo(cx - (TILE_W / 2) * size, cy);
      scene.lineTo(cx, cy - (TILE_H / 2) * size);
      scene.lineTo(cx + (TILE_W / 2) * size, cy);
      scene.lineTo(cx, cy + (TILE_H / 2) * size);
      scene.closePath();
    }
    scene.stroke();
    scene.fillStyle = 'rgba(236, 240, 250, 0.1)';
    scene.fillRect(x + 1, y + 1, TILE_W - 1, TILE_H - 1);
  }

  #drawBurning(scene: Ctx, [x, y]: Point, now: number): void {
    scene.fillStyle = 'rgba(24, 14, 10, 0.55)';
    scene.beginPath();
    scene.ellipse(x + TILE_W / 2, y + TILE_H / 2 + 1, 10, 6, 0, 0, Math.PI * 2);
    scene.fill();
    const glow = scene.createRadialGradient(x + 12, y + 8, 0, x + 12, y + 8, 16);
    glow.addColorStop(0, 'rgba(255, 150, 60, 0.4)');
    glow.addColorStop(1, 'rgba(255, 110, 30, 0)');
    scene.globalCompositeOperation = 'lighter';
    scene.fillStyle = glow;
    scene.fillRect(x - 4, y - 8, TILE_W + 8, TILE_H + 16);
    scene.globalCompositeOperation = 'source-over';
    const beat = this.ambient ? Math.floor(now / 125) : 0;
    const pictures = flames();
    const spots: readonly Point[] = [
      [4, 12],
      [10, 9],
      [16, 13],
      [13, 16],
      [7, 16],
    ];
    spots.forEach(([dx, dy], index) => {
      scene.drawImage(at(pictures, (beat + index + x) % pictures.length), x + dx - 2, y + dy - 7);
    });
  }

  #drawToken(scene: Ctx, field: SceneField, token: Placed, now: number): void {
    const box = tokenBox(token, field.origin);
    const [fx, fy] = [box.feetX + token.offset[0], box.feetY];
    const side = COLOURS[token.side];
    const size = token.size;
    const pulse = this.ambient ? 0.5 + 0.5 * Math.sin(now / 200) : 1;
    const rx = Math.min(11, Math.round(8 * Math.sqrt(size)));
    const ry = Math.round(rx / 2);
    const fade = token.alpha * (token.unseen ? 0.55 : 1);

    // The disc a figure stands on shows its side, and the stud on its rim shows its facing.
    scene.globalAlpha = fade;
    scene.fillStyle = 'rgba(6, 5, 12, 0.42)';
    scene.beginPath();
    scene.ellipse(fx + 1, fy, rx + 1.5, ry + 1.5, 0, 0, Math.PI * 2);
    scene.fill();
    const disc = ellipseOf(rx, ry);
    const ring = token.target ? COLOURS.target : token.selected ? COLOURS.selected : side;
    const live = token.selected || token.target || token.acting;
    scene.fillStyle = rgba(ring, token.selected ? 0.3 + pulse * 0.2 : live ? 0.3 : 0.16);
    for (const [dx, dy, width] of disc.fill) scene.fillRect(fx + dx, fy - 1 + dy, width, 1);
    scene.fillStyle = rgba(ring, token.target ? 0.55 + pulse * 0.45 : live ? 1 : 0.6);
    disc.edge.forEach(([dx, dy], index) => {
      if (token.unseen && index % 3 === 0) return;
      scene.fillRect(fx + dx, fy - 1 + dy, 1, 1);
    });
    if (token.selected) {
      scene.fillStyle = rgba(ring, 0.35 + pulse * 0.35);
      for (const [dx, dy] of ellipseOf(rx + 2, ry + 1).edge) scene.fillRect(fx + dx, fy - 1 + dy, 1, 1);
    }
    const [vx, vy] = (token.facing ? FACING_VECTORS[token.facing] : undefined) ?? [0, 0];
    if (vx || vy) {
      // A small arrowhead on the rim points the way the figure faces.
      const [sx, sy] = [Math.round(fx + vx * (rx + 1)), Math.round(fy - 1 + vy * (ry + 1))];
      const [ax, ay] = [Math.sign(Math.round(vx)), Math.sign(Math.round(vy))];
      const head = (grow: number, colour: string): void => {
        scene.fillStyle = colour;
        if (ax && ay) scene.fillRect(sx - 1 - grow, sy - 1 - grow, 2 + grow * 2, 2 + grow * 2);
        else {
          scene.fillRect(
            sx - (ay ? 1 : 0) - grow,
            sy - (ax ? 1 : 0) - grow,
            (ay ? 3 : 1) + grow * 2,
            (ax ? 3 : 1) + grow * 2,
          );
          scene.fillRect(sx + ax - grow, sy + ay - grow, 1 + grow * 2, 1 + grow * 2);
        }
      };
      head(1, 'rgba(6, 5, 12, 0.85)');
      head(0, rgba(ring, 1));
    }
    if (token.target) {
      // Four marks close in on a figure the selected member can attack or choose: red on a monster, and blue on
      // one of the party, so a spell that would take a friend doesn't look like an attack on an enemy.
      const gap = Math.round(pulse * 2);
      scene.fillStyle = rgba(COLOURS[token.side], 1);
      const corners: readonly Point[] = [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ];
      for (const [dx, dy] of corners) {
        const cx = Math.round(fx) + dx * (rx + 1 + gap);
        const cy = Math.round((box.head + fy) / 2) + dy * (Math.round((fy - box.head) / 2) + gap);
        scene.fillRect(dx < 0 ? cx : cx - 4, dy < 0 ? cy : cy - 1, 4, 2);
        scene.fillRect(dx < 0 ? cx : cx - 2, dy < 0 ? cy : cy - 3, 2, 4);
      }
    }

    // A member whose turn is over goes dark. The monsters stay bright, so they're easy to find.
    const resting = (token.turnOver && token.side === 'party') || token.able === false;
    const image = resting ? token.sprite.dim : token.sprite.figure;
    const paint = (picture: OffscreenCanvas, alpha: number): void => {
      scene.save();
      scene.globalAlpha = fade * alpha;
      if (token.able === false) {
        // A helpless figure lies on its side.
        scene.translate(fx, fy - 4 * size + token.offset[1]);
        scene.rotate(Math.PI / 2);
        scene.drawImage(picture, -box.w / 2, -box.h / 2, box.w, box.h);
      } else {
        if (token.flip && token.sprite.counter !== true) {
          scene.translate(box.x + box.w, box.y);
          scene.scale(-1, 1);
        } else scene.translate(box.x, box.y);
        scene.drawImage(picture, 0, 0, box.w, box.h);
      }
      scene.restore();
    };
    paint(image, 1);
    if (token.hurt > 0) paint(token.sprite.flash, Math.min(1, token.hurt * 1.4));
    scene.globalAlpha = 1;
  }

  #drawHitPoints(scene: Ctx, field: SceneField, token: Placed): void {
    const hp = token.hp;
    if (!hp) return;
    const box = tokenBox(token, field.origin);
    const x = Math.round(box.feetX + token.offset[0]);
    const y = barTop(box.feetY + token.offset[1]);
    scene.globalAlpha = token.alpha * (token.unseen ? 0.6 : 1);
    // The bar stands against the figure's own feet. Over the head it would sit on the feet of the figure above.
    // A bar on every figure hides the floor behind, so a whole figure shows its bar only when it's picked out.
    const noted = token.selected || token.target || keyOfSquare(token.square) === this.pointed;
    if (noted || token.showHp || hp.current < hp.max) {
      const fraction = Math.max(0, Math.min(1, hp.current / Math.max(1, hp.max)));
      const lit = hp.current > 0 ? Math.max(1, Math.round(12 * fraction)) : 0;
      scene.fillStyle = '#0e0c14';
      scene.fillRect(x - 7, y, 14, 4);
      scene.fillStyle = '#3a2f38';
      scene.fillRect(x - 6, y + 1, 12, 2);
      scene.fillStyle = fraction > 0.5 ? '#6fdc6c' : fraction > 0.25 ? '#f0bd3e' : '#f0574d';
      scene.fillRect(x - 6, y + 1, lit, 2);
      scene.fillStyle = 'rgba(255, 255, 255, 0.35)';
      scene.fillRect(x - 6, y + 1, lit, 1);
    }
    scene.globalAlpha = 1;
  }

  /**
   * The mark on a figure: an eye with a slash to the right of the hit point bar of a creature that the party can't see,
   * or a barred ring on a member who takes no orders. The ring stays in the member's own square, over the bar, so it
   * never reads as the mark of the figure beside them. No figure has both.
   */
  #drawMark(scene: Ctx, field: SceneField, token: Placed): void {
    if (!token.unseen && !token.played) return;
    const box = tokenBox(token, field.origin);
    const x = Math.round(box.feetX + token.offset[0]);
    const y = barTop(box.feetY + token.offset[1]);
    scene.globalAlpha = token.unseen ? token.alpha * 0.9 : token.alpha;
    if (token.unseen) drawUnseenMark(scene, x + 9, y - 4);
    else drawPlayedMark(scene, x + 3, y - 10);
    scene.globalAlpha = 1;
  }

  #drawSparks(scene: Ctx, now: number): void {
    const shot = this.shot;
    if (shot) {
      const [dx, dy] = [shot.to[0] - shot.from[0], shot.to[1] - shot.from[1]];
      const rise = Math.min(14, 4 + Math.hypot(dx, dy) * 0.06);
      const x = shot.from[0] + dx * shot.t;
      const y = shot.from[1] + dy * shot.t - 11 - Math.sin(shot.t * Math.PI) * rise;
      scene.save();
      scene.translate(x, y);
      scene.rotate(Math.atan2(dy - Math.cos(shot.t * Math.PI) * rise * 2, dx));
      scene.fillStyle = '#0e0c14';
      scene.fillRect(-6, -1.5, 12, 3);
      scene.fillStyle = '#d9c59a';
      scene.fillRect(-5, -0.5, 9, 1);
      scene.fillStyle = '#eef2f6';
      scene.fillRect(3, -1, 2, 2);
      scene.fillStyle = '#d4523f';
      scene.fillRect(-5, -1, 2, 2);
      scene.restore();
    }
    for (const spark of this.sparks) {
      const t = (now - spark.start) / spark.duration;
      if (spark.kind === 'cut') {
        scene.strokeStyle = `rgba(255, 255, 255, ${1 - t})`;
        scene.lineWidth = 2.5 * (1 - t) + 0.5;
        scene.beginPath();
        const from = spark.flip ? Math.PI * 0.65 : -Math.PI * 0.35;
        scene.arc(spark.x, spark.y, 8, from + t * 0.8, from + 1.2 + t * 1.6);
        scene.stroke();
      } else if (spark.kind === 'chip') {
        const seconds = (t * spark.duration) / 1000;
        scene.fillStyle = `rgba(255, 236, 170, ${1 - t * t})`;
        scene.fillRect(
          spark.x + spark.vx * seconds - 0.5,
          spark.y + spark.vy * seconds + 60 * seconds * seconds - 0.5,
          1.5,
          1.5,
        );
      } else {
        scene.strokeStyle = spark.colour;
        scene.globalAlpha = (1 - t) * 0.9;
        scene.lineWidth = 1.5;
        for (const lag of [0, 0.25]) {
          const grown = Math.max(0, t - lag);
          scene.beginPath();
          scene.ellipse(spark.x, spark.y, 6 + grown * 22, 3 + grown * 11, 0, 0, Math.PI * 2);
          scene.stroke();
        }
        scene.globalAlpha = 1;
      }
    }
  }

  /** The keyboard cursor: a frame around its square, in screen pixels so it reads at every zoom. */
  #drawCursor(main: CanvasRenderingContext2D, field: SceneField): void {
    const square = this.cursorSquare;
    if (!square) return;
    const { scale, x: camX, y: camY } = this.cam;
    const [ox, oy] = field.origin;
    const x = (square[0] - ox) * TILE_W * scale + camX;
    const y = (square[1] - oy) * TILE_H * scale + camY;
    const w = TILE_W * scale;
    const h = TILE_H * scale;
    main.save();
    main.fillStyle = 'rgba(255, 243, 176, 0.16)';
    main.fillRect(x, y, w, h);
    main.lineJoin = 'miter';
    main.lineWidth = 5;
    main.strokeStyle = COLOURS.cursorEdge;
    main.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    main.lineWidth = 2.5;
    main.strokeStyle = COLOURS.cursor;
    main.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    main.restore();
  }

  /** Names and floating numbers, drawn as text over the finished picture. */
  #drawText(main: CanvasRenderingContext2D, field: SceneField, now: number): void {
    const { scale, x: camX, y: camY } = this.cam;
    const place = (x: number, y: number): Point => [x * scale + camX, y * scale + camY];
    main.textAlign = 'center';
    main.lineJoin = 'round';
    // A name takes more room than a square has, so only the figure under the pointer shows its name. The rest
    // show a short badge in the corner of their square.
    const size = Math.max(11, Math.min(14, Math.round(scale * 4.4)));
    const markSize = Math.max(this.markText, size - 2);
    const [ox, oy] = field.origin;
    const sideColour: Record<Side, string> = { party: '#eef3f8', monsters: '#ffd9d4' };
    // The figures on the board that a name could cover: every other figure that shows.
    const showing = (token: Placed): boolean => this.#seen(token.pos);
    const others = (self: Placed): Placed[] =>
      [...this.placed.values()].filter((token) => token !== self && showing(token));
    for (const token of this.placed.values()) {
      // A creature that left the battlefield, such as one that fled, or stands where the party hasn't seen has no
      // figure on the board, so its badge would float over nothing.
      if (!showing(token)) continue;
      const named = keyOfSquare(token.square) === this.pointed;
      main.globalAlpha = token.alpha * (token.unseen ? 0.6 : 1);
      main.strokeStyle = 'rgba(8, 7, 13, 0.92)';
      main.fillStyle = sideColour[token.side];
      if (named && token.name) {
        // The name goes over the head, where it covers only the feet of a figure behind. When a figure stands in the
        // square above, it goes under the feet instead, so it never covers that figure.
        const box = tokenBox(token, field.origin);
        const below = nameSide(token.pos, others(token)) === 'below';
        const [x, y] = below
          ? place(box.feetX + token.offset[0], box.feetY + token.offset[1] + NAME_BELOW_FEET)
          : place(box.feetX + token.offset[0], box.head - NAME_ABOVE_HEAD);
        main.font = `600 ${size}px ${FONT}`;
        main.textAlign = 'center';
        main.textBaseline = below ? 'top' : 'bottom';
        main.lineWidth = 3.5;
        main.strokeText(token.name, x, y);
        main.fillText(token.name, x, y);
      } else if (token.badge && scale * TILE_W >= MARKED_SQUARE - 0.01) {
        const [x, y] = place((token.pos[0] - ox + 1) * TILE_W - 1, (token.pos[1] - oy + 1) * TILE_H - 1);
        main.font = `700 ${markSize}px ${FONT}`;
        main.textAlign = 'right';
        main.textBaseline = 'bottom';
        main.lineWidth = 3;
        main.strokeText(token.badge, x, y);
        main.fillText(token.badge, x, y);
      }
    }
    main.textAlign = 'center';
    main.textBaseline = 'alphabetic';
    main.font = `800 ${Math.max(14, Math.min(22, Math.round(scale * 6.5)))}px ${FONT}`;
    for (const floater of this.floaters) {
      const t = (now - floater.start) / floater.duration;
      const [x, y] = place(floater.x, floater.y - Math.sin(Math.min(1, t * 1.4) * Math.PI * 0.5) * 12);
      main.globalAlpha = Math.max(0, 1 - t ** 3);
      main.lineWidth = 4;
      main.strokeStyle = 'rgba(8, 7, 13, 0.95)';
      main.strokeText(floater.text, x, y);
      main.fillStyle = floater.colour;
      main.fillText(floater.text, x, y);
    }
    main.globalAlpha = 1;
  }
}

/** Whether the element shows keyboard focus. Old engines without `:focus-visible` count every focus. */
function focusVisible(element: HTMLElement): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}
