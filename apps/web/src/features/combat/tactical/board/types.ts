/**
 * The types the board takes and reports. They are the board's own: the battle screen converts bxapi's tactical view
 * into them, and the board imports nothing from bxapi or the rest of the app.
 */

/** A square of the battlefield as `[x, y]`, where x grows to the east and y to the south. */
export type Square = readonly [number, number];

export type Side = 'party' | 'monsters';

export type Facing =
  'north' | 'northeast' | 'east' | 'southeast' | 'south' | 'southwest' | 'west' | 'northwest';

/** A door of a battlefield built from a dungeon map. */
export interface BoardDoor {
  /** The edges of the squares the door covers, as `"x,y:north"` or `"x,y:west"`. */
  edges: readonly string[];
  open: boolean;
}

/**
 * The battlefield: the floor and what stands on it. A square is 5 feet across, and an edge key names the side of a
 * square as `"x,y:north"` or `"x,y:west"`. The east side of a square is the west side of the next one.
 */
export interface BoardField {
  wilderness?: boolean;
  ground?: { base: string; reeds?: string };
  /** Edges that the selected member's turn preview offers. */
  reachableExits?: readonly string[];
  width: number;
  height: number;
  /** The northwest square. Defaults to `[0, 0]`. */
  origin?: Square;
  blocked: readonly Square[];
  walls: readonly string[];
  exits: readonly string[];
  /** The squares the party has seen, or `null` or absent when all of the battlefield is seen. */
  seen?: readonly Square[] | null;
  /**
   * Squares to draw darker, which a referee's lens passes for the squares of the battlefield that the party hasn't
   * seen. The floor stays drawn, so the referee sees the whole battlefield.
   */
  unseen?: readonly Square[];
  doors?: readonly BoardDoor[];
  /**
   * Whether the battlefield was built from a dungeon map. Such a field is cut out of rock. With `seen`, rock stands
   * only behind the walls, doors, and blocked squares the view lists, and the rest of the ground the party hasn't
   * seen is dark. Without it, everything that isn't floor is rock. A field that a referee supplied (a hall) has a
   * tall wall behind it and low walls at its sides.
   */
  derived?: boolean;
}

/** The pictures of one figure. `figure` faces east. */
export interface Sprite {
  figure: OffscreenCanvas;
  /** A darker copy, for a figure whose turn is over. */
  dim: OffscreenCanvas;
  /** The figure's shape in white, laid over it for a moment when it takes a hit. */
  flash: OffscreenCanvas;
  /** The first row of the picture that the figure reaches. */
  top: number;
  /** Whether the picture is a counter with letters, which never turns to face the other way. */
  counter?: boolean;
}

export interface BoardToken {
  id: string;
  groupId?: string | null;
  square: Square;
  facing?: Facing | null;
  side: Side;
  /** Shown over the figure that the pointer or the cursor is on. */
  name?: string;
  /** A short mark in the corner of the square, such as the number of a monster in its group or a member's initials. */
  badge?: string;
  sprite: Sprite;
  /** How large the figure is drawn, 1 for a creature of ordinary size. */
  size?: number;
  /**
   * The hit points to show as a bar, or null or absent for no bar. The board draws whatever it is given, so the
   * screen passes a monster's hit points only to a referee with the lens on.
   */
  hp?: { current: number; max: number } | null;
  /** False for a figure that can't act, which lies on its side. */
  able?: boolean;
  /** Whether the member's turn is over, which darkens a party figure. */
  turnOver?: boolean;
  acting?: boolean;
  selected?: boolean;
  /** Whether the selected member can attack or choose this figure. */
  target?: boolean;
  /** Whether the game plays the member's turn this round, so nobody gives them orders. */
  played?: boolean;
  /** A figure the party can't see, which only a referee's board shows. */
  unseen?: boolean;
  /** Whether to draw the hit point bar of a figure that is unhurt, as the referee's lens does for every monster. */
  showHp?: boolean;
}

export interface BoardBody {
  square: Square;
  /** Whose body it is, which the cursor's sentence names. */
  name?: string;
}

export interface BoardEffect {
  kind: 'web' | 'burning_oil_pool';
  squares: readonly Square[];
}

/** What the floor shows. */
export interface BoardHighlights {
  /** The squares a move can reach, by `"x,y"`, and whether arriving there ends the member's move. */
  moves?: ReadonlyMap<string, { endsMove: boolean }>;
  /** The route to draw, from the member's square to the goal. */
  path?: readonly Square[];
  /** The squares an area spell or device covers. */
  area?: readonly Square[];
  /** The square the pointer is over. */
  hover?: Square | null;
  /** The square an area is aimed at. */
  aim?: Square | null;
}

export type Point = readonly [number, number];

/** What is under a point of the canvas. */
export interface BoardHit {
  /** The battlefield's square there, or null off the battlefield. */
  square: Square | null;
  /**
   * The square the grid would have there either way, which is how a click just past an exit is told from a click on
   * nothing.
   */
  cell: Square | null;
  /**
   * The edge key of the exit that `cell` lies just past, or null. `Board.hit` and the board's events fill it in, and
   * `hitTest` leaves it null. A battlefield sized from the bounding box of `seen` can hold both squares of an
   * exit, so the square past the exit has a `square` and `square === null` doesn't tell it from any other cell. Tell
   * a choice to leave by this edge instead: the party leaves through the exit it names.
   */
  exitEdge: string | null;
  tokenId: string | null;
  /** The point on the canvas, in CSS pixels. Null for a hit that came from the keyboard cursor with no canvas. */
  point: Point | null;
}

/** A request for the menu of every choice at a place: a right-click, a long press, or Shift+F10. */
export interface BoardContext extends BoardHit {
  /** Whether a finger's long press made it. */
  touch: boolean;
  /** Whether Shift+F10 made it, on the keyboard cursor's square. */
  keyboard: boolean;
}

export interface BoardClick extends BoardHit {
  /** Whether a finger's tap made it. */
  touch: boolean;
  /** Whether Enter made it, on the keyboard cursor's square. */
  keyboard: boolean;
}

/** The keyboard cursor's square, with the sentence a screen reader hears for it. */
export interface BoardCursor extends BoardHit {
  /** The cursor's square, which is `cell` and is never null. */
  cell: Square;
  /** What lies there, such as "Wren, a member of the party. 2 squares east of Wren." */
  text: string;
}

export interface BoardHandlers {
  /** Takes what `hit` returns for the point under the pointer. */
  onHover?: (hit: BoardHit) => void;
  /** A click, a tap, or Enter on the keyboard cursor's square. */
  onClick?: (click: BoardClick) => void;
  /** The camera began to show the whole battlefield, or stopped. */
  onCamera?: (whole: boolean) => void;
  /** The keyboard cursor appeared or moved, or went away (`null`). */
  onCursor?: (cursor: BoardCursor | null) => void;
  /** Escape, with the keyboard cursor showing. */
  onCancel?: () => void;
  /** Whether Escape belongs to the screen now, such as to skip what plays, so the board leaves it and keeps the cursor. */
  leavesEscape?: () => boolean;
  /** A right-click, a long press, or Shift+F10 on the keyboard cursor's square. */
  onContext?: (context: BoardContext) => void;
  /** Space on the keyboard cursor's square. Return true when the screen used it, so the board keeps it from the page. */
  onChoose?: (cursor: BoardCursor) => boolean;
  /** Enter while no keyboard cursor shows. Return true when the screen used it. */
  onEnter?: () => boolean;
  /**
   * Where the keyboard cursor appears when the board takes focus or an arrow key brings it back. `undefined` leaves it to
   * the board, which starts on the selected member when the focus comes from the keyboard, and shows no cursor when it comes
   * from a pointer. `null` shows no cursor until an arrow key asks for one.
   */
  cursorStart?: () => Square | null | undefined;
}
