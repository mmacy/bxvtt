/**
 * Draws the whole sheet. The map has no tiles and no cache, so a new view of the game can never show beside a part of the
 * old one: each change draws everything again. A hex off the screen is left out, so a large map costs no more to move over
 * than a small one.
 *
 * Everything here is in CSS pixels. The caller scales the context for the screen's density first.
 */
import type { HexDirection } from '@bxvtt/shared/bxapi';
import { screenToWorld, worldToScreen, type Camera, type Viewport } from '@/map/camera';
import { addressesIn, centreOf, cornersOf, sideOf, towardSide, type Point } from './geometry';
import { DIRECTION_KEYS } from './text';
import { overlap, placeLabels, type PlacedLabel } from './labels';
import {
  ARCH,
  ARCH_DOOR,
  PILE_MARK,
  SIGN_DROP,
  SIGN_REACH,
  SIGN_WIDTH,
  TERRAIN_SIGN,
  TOWN_MARK,
  TOWN_REACH,
} from './signs';
import { VELLUM, type ChartColours } from './theme';
import type { Box, HexBrush, HexChart, HexLabel, HexLayer, HexMove } from './types';
import { sheetBounds } from './view';

/** The narrowest hex, in pixels across, that still shows its number. */
export const NUMBER_MIN_WIDTH = 56;

export interface HexScene {
  chart: HexChart;
  /** The hex with the party's marker. */
  at: string;
  /** Where the marker is on its way to that hex, in the world. The hex's centre when it stands. */
  marker: Point;
  /** How much of the hex the party has crossed, from 0 to 100. */
  crossedPercent: number;
  moves: readonly HexMove[];
  /** The hex that the moves lead from. */
  movesFrom: string;
  chosen: HexDirection | null;
  /** Whether each target shows its key. */
  keycaps: boolean;
  /** How much of the night lies on the sheet, from 0 to 1. */
  night: number;
  /** The hex with the keyboard's cursor, or `null`. */
  cursor: string | null;
  layers: readonly HexLayer[];
}

/** The rectangle around some points. */
function boxAround(points: readonly Point[]): Box {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** An SVG path as a `Path2D`, made once. Where there is no `Path2D`, as in jsdom, nothing draws. */
const paths = new Map<string, Path2D>();
function pathOf(d: string): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  const made = paths.get(d) ?? new Path2D(d);
  paths.set(d, made);
  return made;
}

/**
 * Draws a scene, and returns the names it drew.
 *
 * @param ctx - A context scaled to CSS pixels.
 * @param scene - What to draw.
 * @param camera - The part of the world on screen.
 * @param viewport - The canvas's size.
 * @param colours - The theme's colours.
 */
export function paintChart(
  ctx: CanvasRenderingContext2D,
  scene: HexScene,
  camera: Camera,
  viewport: Viewport,
  colours: ChartColours,
): PlacedLabel[] {
  const { chart } = scene;
  const w = camera.zoom;
  const scale = w / SIGN_WIDTH;
  const on = (point: Point) => worldToScreen(camera, viewport, point);
  const centre = (at: string) => on(centreOf(at));
  const corners = (at: string, inset = 0) => cornersOf(at, inset / w).map(on);
  const start = screenToWorld(camera, viewport, { x: 0, y: 0 });
  const end = screenToWorld(camera, viewport, { x: viewport.width, y: viewport.height });
  /** Every hex on the screen, and the ones of them that the party knows. */
  const all = addressesIn({ minX: start.x, minY: start.y, maxX: end.x, maxY: end.y }, chart);
  const onScreen = new Set(all);
  const hexes = chart.hexes.filter((hex) => onScreen.has(hex.at));
  const known = new Set(hexes.map((hex) => hex.at));

  const outline = (points: readonly Point[]) => {
    ctx.beginPath();
    points.forEach(({ x, y }, i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
  };
  const line = (from: Point, to: Point) => {
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  };
  /** Runs a drawing with its own state, so no style leaks into the next. */
  const own = (draw: () => void) => {
    ctx.save();
    draw();
    ctx.restore();
  };
  const sign = (d: string, { x, y }: Point, size: number, draw: (path: Path2D) => void) => {
    const path = pathOf(d);
    if (path === null) return;
    own(() => {
      ctx.translate(x, y);
      ctx.scale(size, size);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      draw(path);
    });
  };

  ctx.clearRect(0, 0, viewport.width, viewport.height);

  // The sheet.
  const bounds = sheetBounds(chart);
  const topLeft = on({ x: bounds.minX, y: bounds.minY });
  const bottomRight = on({ x: bounds.maxX, y: bounds.maxY });
  const sheet = [topLeft.x, topLeft.y, bottomRight.x - topLeft.x, bottomRight.y - topLeft.y] as const;
  own(() => {
    ctx.shadowColor = 'rgb(0 0 0 / 0.6)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = colours.paper;
    ctx.fillRect(...sheet);
  });

  // Each terrain's tint, and every hex's outline.
  for (const hex of hexes) {
    own(() => {
      ctx.globalAlpha = VELLUM.wash[hex.terrain][1] * (hex.faint ? 0.55 : 1);
      ctx.fillStyle = colours.wash[hex.terrain];
      outline(corners(hex.at));
      ctx.fill();
    });
  }
  own(() => {
    ctx.strokeStyle = colours.rule;
    ctx.lineWidth = 1;
    for (const at of all) {
      outline(corners(at));
      ctx.stroke();
    }
  });

  // Routes, and the water beyond a side.
  for (const hex of hexes) {
    const middle = centre(hex.at);
    own(() => {
      if (hex.faint) ctx.globalAlpha = 0.5;
      for (const route of hex.routes) {
        for (const direction of route.directions) {
          const side = on(towardSide(hex.at, direction));
          ctx.lineCap = route.kind === 'trail' ? 'butt' : 'round';
          ctx.setLineDash(route.kind === 'trail' ? VELLUM.trail.dash.map((n) => n * w) : []);
          if (route.kind === 'river') {
            ctx.strokeStyle = colours.water;
            ctx.lineWidth = VELLUM.river * w;
            line(middle, side);
            continue;
          }
          ctx.strokeStyle = colours.ink;
          ctx.lineWidth = (route.kind === 'road' ? VELLUM.road.outer : VELLUM.trail.width) * w;
          line(middle, side);
        }
      }
      // The paper between a road's two lines goes on after all of them, so that they join where its arms meet.
      for (const route of hex.routes) {
        if (route.kind !== 'road') continue;
        ctx.setLineDash([]);
        ctx.lineCap = 'round';
        ctx.strokeStyle = colours.paper;
        ctx.lineWidth = VELLUM.road.inner * w;
        for (const direction of route.directions) line(middle, on(towardSide(hex.at, direction)));
      }
      if (hex.shore.length > 0) {
        ctx.strokeStyle = colours.water;
        ctx.lineCap = 'round';
        ctx.lineWidth = VELLUM.shore.width * w;
        ctx.setLineDash(VELLUM.shore.dash.map((n) => n * w));
        for (const direction of hex.shore) {
          const [from, to] = sideOf(hex.at, direction, 0.05);
          line(on(from), on(to));
        }
      }
    });
  }

  const marks: Box[] = [];

  // A sign for each terrain.
  for (const hex of hexes) {
    const { x, y } = centre(hex.at);
    const [left, up, right, down] = SIGN_REACH[hex.terrain];
    const middle = y + w * SIGN_DROP;
    marks.push([x - left * scale, middle - up * scale, x + right * scale, middle + down * scale]);
    sign(TERRAIN_SIGN[hex.terrain], { x, y: middle }, scale, (path) => {
      ctx.globalAlpha = hex.faint ? 0.4 : 0.85;
      ctx.strokeStyle = hex.terrain === 'water' ? colours.water : colours.ink;
      ctx.lineWidth = 1.4;
      ctx.stroke(path);
    });
  }

  // The night, under every name and mark.
  if (scene.night > 0)
    own(() => {
      ctx.globalAlpha = VELLUM.night * scene.night;
      ctx.fillStyle = colours.night;
      ctx.fillRect(...sheet);
    });
  own(() => {
    ctx.strokeStyle = colours.edge;
    ctx.lineWidth = 1;
    ctx.strokeRect(...sheet);
  });

  if (w >= NUMBER_MIN_WIDTH)
    own(() => {
      const px = Math.max(9, w * 0.1);
      ctx.font = `${px}px ${colours.numeric}`;
      const half = ctx.measureText('0000').width / 2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = scene.night > 0.5 ? colours.paperRaised : colours.inkSubtle;
      for (const at of all) {
        const { x, y } = centre(at);
        ctx.globalAlpha = known.has(at) ? 0.9 : 0.55;
        ctx.fillText(at, x, y - w * 0.31);
        marks.push([x - half, y - w * 0.31 - px * 0.75, x + half, y - w * 0.31]);
      }
    });

  const labels: HexLabel[] = [];
  const rank = (at: string, usual: number) => (at === scene.at ? 0 : usual);

  // The hexes that a march can lead to, and the chosen one.
  const from = scene.movesFrom;
  for (const move of scene.moves) {
    if (!move.open || move.to == null) continue;
    const chosen = move.direction === scene.chosen;
    outline(corners(move.to, 4));
    own(() => {
      if (chosen) {
        ctx.globalAlpha = 0.16;
        ctx.fillStyle = colours.chosen;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = colours.target;
      ctx.lineWidth = chosen ? 3 : 1.5;
      ctx.setLineDash(chosen ? [] : [5, 4]);
      ctx.stroke();
    });
  }

  // The arrow from the marker toward the chosen side.
  if (scene.chosen !== null && scene.moves.some((move) => move.open && move.direction === scene.chosen)) {
    const tail = on(towardSide(from, scene.chosen, 0.42));
    const head = on(towardSide(from, scene.chosen, 0.78));
    const turn = Math.atan2(head.y - tail.y, head.x - tail.x);
    own(() => {
      ctx.strokeStyle = colours.target;
      ctx.fillStyle = colours.target;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      line(tail, head);
      ctx.translate(head.x, head.y);
      ctx.rotate(turn);
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-3, -7);
      ctx.lineTo(-3, 7);
      ctx.closePath();
      ctx.fill();
    });
    // The boxes of its head and its shaft, so that a name can come close beside it.
    const headAt = (dx: number, dy: number) => ({
      x: head.x + dx * Math.cos(turn) - dy * Math.sin(turn),
      y: head.y + dx * Math.sin(turn) + dy * Math.cos(turn),
    });
    marks.push(boxAround([headAt(8, 0), headAt(-3, -7), headAt(-3, 7)]), boxAround([tail, head]));
  }

  for (const hex of hexes) {
    if (hex.town_name) {
      const { x, y } = centre(hex.at);
      sign(TOWN_MARK, { x, y }, scale, (path) => {
        const [left, up, right, down] = TOWN_REACH;
        ctx.fillStyle = colours.paper;
        ctx.fillRect(-left, -up, left + right, up + down);
        if (hex.faint) ctx.globalAlpha = 0.55;
        ctx.fillStyle = colours.ink;
        ctx.fill(path);
      });
      const [left, up, right, down] = TOWN_REACH;
      marks.push([x - left * scale, y - up * scale, x + right * scale, y + down * scale]);
      labels.push({ at: hex.at, text: hex.town_name, rank: rank(hex.at, 1), faint: hex.faint });
    }
    if (hex.name) labels.push({ at: hex.at, text: hex.name, rank: rank(hex.at, 3), faint: hex.faint });
  }

  // Two entrances on one hex stand side by side.
  const sitesAt = new Map<string, number>();
  for (const site of chart.sites) {
    if (!onScreen.has(site.at)) continue;
    const { x, y } = centre(site.at);
    const nth = sitesAt.get(site.at) ?? 0;
    sitesAt.set(site.at, nth + 1);
    const size = Math.max(0.7, scale);
    const place = { x: x + w * 0.23 - nth * 19 * size, y: y - w * 0.17 };
    sign(ARCH, place, size, (path) => {
      const door = pathOf(ARCH_DOOR);
      if (site.hollow) {
        ctx.fillStyle = colours.paper;
        ctx.strokeStyle = colours.rubric;
        ctx.lineWidth = 2;
        ctx.fill(path);
        ctx.stroke(path);
        return;
      }
      ctx.fillStyle = colours.rubric;
      ctx.strokeStyle = colours.paper;
      ctx.lineWidth = 1.5;
      ctx.stroke(path);
      ctx.fill(path);
      ctx.fillStyle = colours.paper;
      if (door !== null) ctx.fill(door);
    });
    marks.push([place.x - 9 * size, place.y - 10 * size, place.x + 9 * size, place.y + 9 * size]);
    labels.push({
      at: site.at,
      text: site.name,
      rank: rank(site.at, 2),
      rubric: true,
      faint: site.hollow,
    });
  }

  for (const at of chart.piles) {
    if (!onScreen.has(at)) continue;
    const { x, y } = centre(at);
    const size = Math.max(0.8, scale);
    const place = { x: x - w * 0.17, y: y + w * 0.13 };
    sign(PILE_MARK, place, size, (path) => {
      ctx.fillStyle = colours.ink;
      ctx.strokeStyle = colours.paper;
      ctx.lineWidth = 2;
      ctx.stroke(path);
      ctx.fill(path);
    });
    marks.push([place.x - 10 * size, place.y - 5 * size, place.x + 10 * size, place.y + 5 * size]);
  }

  // A keycap sits in its hex's upper corner on the side away from the party, clear of the names at the foot of the
  // hexes between. An entrance has the upper right corner, so its hex keeps the left.
  if (scene.keycaps)
    for (const move of scene.moves) {
      if (!move.open || move.to == null) continue;
      const east = move.direction.endsWith('east') && !sitesAt.has(move.to);
      const { x, y } = centre(move.to);
      const place = { x: x + w * (east ? 0.22 : -0.22), y: y - w * 0.2 };
      own(() => {
        ctx.fillStyle = colours.paperRaised;
        ctx.strokeStyle = colours.inkMuted;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(place.x - 8, place.y - 8, 16, 16, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = colours.ink;
        ctx.font = `12px ${colours.numeric}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(DIRECTION_KEYS[move.direction], place.x, place.y + 4);
      });
      marks.push([place.x - 9, place.y - 9, place.x + 9, place.y + 9]);
    }

  const brush: HexBrush = { ctx, hexWidth: w, colours, centre, corners };
  for (const layer of scene.layers) {
    own(() => {
      const boxes = layer.draw?.(brush);
      if (boxes !== undefined) marks.push(...boxes);
    });
    for (const label of layer.labels ?? []) labels.push(label);
  }

  // The party's marker, whose place on the way to its hex doesn't move the names.
  const radius = markerRadius(w);
  const reach = scene.crossedPercent > 0 ? radius + 7.5 : radius + 2.5;
  const markerBox = ({ x, y }: Point): Box => [x - reach - 4, y - reach - 4, x + reach + 4, y + reach + 4];
  marks.push(markerBox(centre(scene.at)));

  const font = (label: HexLabel, px: number) => `600 ${px}px ${label.tag ? colours.ui : colours.display}`;
  // On its way the marker passes over names, and each is left out for as long as it does.
  const passing = markerBox(on(scene.marker));
  const placed = placeLabels({
    labels,
    marks,
    centre,
    hexWidth: w,
    marker: (at) => (at === scene.at ? reach : undefined),
    measure: (label, px) => {
      ctx.font = font(label, px);
      return ctx.measureText(label.text).width;
    },
  }).filter(({ box }) => !overlap(box, passing));
  // The cursor's ring goes under the names, which can be as wide as the hex.
  if (scene.cursor !== null) {
    const cursor = scene.cursor;
    own(() => {
      ctx.lineJoin = 'round';
      outline(corners(cursor, 1));
      ctx.strokeStyle = colours.focusEdge;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = colours.focus;
      ctx.lineWidth = 3;
      ctx.stroke();
    });
  }
  own(() => {
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = colours.paper;
    for (const { label, x, y, align, px } of placed) {
      ctx.font = font(label, px);
      ctx.textAlign = align;
      ctx.globalAlpha = label.faint ? 0.6 : 1;
      ctx.strokeText(label.text, x, y);
      ctx.fillStyle = label.rubric || label.tag ? colours.rubric : colours.ink;
      ctx.fillText(label.text, x, y);
    }
  });

  drawMarker(ctx, on(scene.marker), radius, scene.crossedPercent, colours);

  return placed;
}

/** The radius of the party's disc. */
export function markerRadius(hexWidth: number): number {
  return Math.max(8, hexWidth * 0.1);
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  { x, y }: Point,
  radius: number,
  crossedPercent: number,
  colours: ChartColours,
): void {
  const disc = (r: number, colour: string) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = colour;
    ctx.fill();
  };
  ctx.save();
  if (crossedPercent > 0) {
    // The arc runs clockwise from the top, and closes at 100. Paper under it keeps it clear of what it crosses.
    const ring = radius + 6;
    const start = -Math.PI / 2;
    ctx.lineCap = 'round';
    for (const [colour, width] of [
      [colours.paper, 5.5],
      [colours.rubric, 3],
    ] as const) {
      ctx.beginPath();
      ctx.arc(x, y, ring, start, start + (Math.min(100, crossedPercent) / 100) * 2 * Math.PI);
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }
  disc(radius + 2.5, colours.paper);
  disc(radius, colours.rubric);
  disc(radius * 0.36, colours.paper);
  ctx.restore();
}
