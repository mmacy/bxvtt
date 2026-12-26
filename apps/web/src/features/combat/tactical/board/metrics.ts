/** The size of the art, in pixels of the art. One unit of the battlefield is one of them. */
export const TILE_W = 24;
export const TILE_H = 24;
/** The height of the tall wall behind a hall. */
export const BACK_H = 30;
/** The width of the low walls at the sides of a hall. */
export const RIM = 6;

/** How far the scenery reaches beyond the floor on each side, for a camera that shows all of it. */
export const REACH = { left: RIM + 3, right: RIM + 3, top: BACK_H + 8, bottom: RIM + 12 };

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 10;
/** The largest scale that a camera fitted to the whole battlefield reaches. */
export const FIT_SCALE = 6;
/** The scale of the close view until the user zooms: each pixel of the art is 2 by 2, and a square is 48 CSS pixels. */
export const CLOSE_SCALE = 2;
/** A figure's feet stand this far down its square. */
export const FEET = 21;
