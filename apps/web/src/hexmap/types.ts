/**
 * What the hex map draws. The player view's `travel.chart` and `travel.moves` fit these types as they are. A chart
 * from somewhere else, such as a referee's map of the whole country, fits them too, and can mark a hex as faint and an
 * entrance as hollow.
 */
import type { ChartView, HexView, MoveView, RouteView, SiteView } from '@bxvtt/shared/bxapi';
import type { ReactNode } from 'react';
import type { MenuEntry } from '@/ui';
import type { Point } from './geometry';
import type { ChartColours } from './theme';

export type ChartRoute = RouteView;
export type HexMove = MoveView;

export interface ChartHex extends HexView {
  /** Draws the hex at about half strength. A player's chart never sets it. */
  faint?: boolean;
}

export interface ChartSite extends SiteView {
  /** Draws the entrance as an outline. A player's chart never sets it. */
  hollow?: boolean;
}

export interface HexChart extends Omit<ChartView, 'hexes' | 'sites'> {
  hexes: ChartHex[];
  sites: ChartSite[];
}

/** A rectangle on screen, in CSS pixels, as `[left, top, right, bottom]`. */
export type Box = readonly [left: number, top: number, right: number, bottom: number];

/** A name for the map to place, once it knows every mark that a name keeps clear of. */
export interface HexLabel {
  at: string;
  text: string;
  /** Where the label comes in the order. The party's hex is 0, towns 1, entrances 2, places 3, and tags follow. */
  rank: number;
  /** A small label in the interface font, such as a marker's tag, in place of a name in the display font. */
  tag?: boolean;
  /** How far the mark that a tag belongs to reaches from the centre of its hex, in pixels. */
  reach?: number;
  /** Drawn in rubric, as an entrance's name is. */
  rubric?: boolean;
  faint?: boolean;
}

/** What a layer draws with: the canvas, in CSS pixels, and where the hexes are on it. */
export interface HexBrush {
  ctx: CanvasRenderingContext2D;
  /** The width of a hex on screen, in CSS pixels. */
  hexWidth: number;
  colours: ChartColours;
  /** The centre of a hex on screen. */
  centre: (at: string) => Point;
  /** The six corners of a hex on screen, drawn in by `inset` pixels. */
  corners: (at: string, inset?: number) => Point[];
}

/**
 * Something that a screen adds to the map from outside, such as a referee's marks. It draws over the sheet and under the
 * party's marker, and can add to a hex's menu, its popover, and its sentence. The map knows nothing about who added it.
 */
export interface HexLayer {
  id: string;
  /** Draws the layer's marks, and returns the rectangles that a name keeps clear of. */
  draw?: (brush: HexBrush) => readonly Box[];
  /** Names and tags to place with the map's own. */
  labels?: readonly HexLabel[];
  /** Rows for a hex's menu, under **Inspect**. */
  menu?: (at: string) => MenuEntry[];
  /** Content for the end of a hex's popover. */
  popover?: (at: string) => ReactNode;
  /** A sentence for the cursor on a hex, or `null`. */
  sentence?: (at: string) => string | null;
}
