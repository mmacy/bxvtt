/**
 * The map's canvas: its camera, its gestures, and its drawing. {@link HexMap} puts it in the page, and everything that
 * needs words or controls is there.
 */
import type { HexDirection } from '@bxvtt/shared/bxapi';
import {
  easeInOutCubic,
  lerpCamera,
  panBy,
  screenToWorld,
  stepInertia,
  worldToScreen,
  zoomAt,
  zoomTo,
  type Camera,
  type Velocity,
  type Viewport,
} from '@/map/camera';
import { nextNightFade, nightFadeValue, type NightFade } from '@/map/daylight';
import { GestureRecognizer, wheelZoomFactor, type Gesture, type PointerSample } from '@/map/input';
import { centreOf, hexAt, type Point } from './geometry';
import type { PlacedLabel } from './labels';
import { chartCorrected } from './marker';
import { paintChart, type HexScene } from './paint';
import { chartColours, type ChartColours } from './theme';
import type { HexChart, HexLayer, HexMove } from './types';
import {
  around,
  bringIn,
  clearOf,
  centredOn,
  fitSheet,
  keepOnSheet,
  NOTHING_COVERED,
  openingView,
  zoomLimits,
  type MapCover,
  type MapInset,
} from './view';

/** How long the marker takes from one hex to the next, and the view to follow it: the kit's `--duration-slower`. */
export const GLIDE_MS = 420;
/** How long a button's zoom takes. */
const ZOOM_MS = 160;
/** The zoom of one press of a button. */
const ZOOM_STEP = 1.35;

/** What the canvas draws. {@link HexMap} passes it on each render. */
export interface HexCanvasProps {
  chart: HexChart;
  at: string;
  crossedPercent: number;
  moves: readonly HexMove[];
  movesFrom: string;
  chosen: HexDirection | null;
  keycaps: boolean;
  /** `false` lays the night on the sheet. */
  daytime: boolean;
  /** The hex with the keyboard's cursor, or `null` for none. */
  cursor: string | null;
  layers: readonly HexLayer[];
  /** Whether a drag's pointer is the pan tool's, which reads and chooses nothing. */
  panning: boolean;
  /** Whether a move of the party since the last render was a march, which the marker crosses from hex to hex. */
  glides: boolean;
  reducedMotion: boolean;
  inset: MapInset;
  /** A card over the top right corner, or `null`. */
  cover: MapCover | null;
  /** The margin around the whole sheet, in CSS pixels. */
  margin: number;
}

export interface HexCanvasHandlers {
  /** A click or a tap on a hex. */
  onTap?: (at: string) => void;
  /** A right-click or a long press on a hex. */
  onMenu?: (at: string) => void;
  /** A press anywhere on the canvas. */
  onPress?: () => void;
  /** The view moved, so anything placed over a hex moves with it. */
  onView?: () => void;
  /** Whether a click on a hex does something, for the pointer's shape. */
  answers?: (at: string) => boolean;
}

interface Tween<T> {
  from: T;
  to: T;
  start: number;
  duration: number;
}

const now = () => performance.now();
const progress = (tween: Tween<unknown>, time: number) =>
  Math.min(1, Math.max(0, (time - tween.start) / tween.duration));

export class HexCanvas {
  handlers: HexCanvasHandlers = {};
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly gestures = new GestureRecognizer();
  private readonly cleanup: (() => void)[] = [];
  private props: HexCanvasProps | null = null;
  private colours: ChartColours | null = null;
  private viewport: Viewport = { width: 0, height: 0 };
  private camera: Camera = { x: 0, y: 0, zoom: 1 };
  /** Whether the person moved the view, which then stays theirs when the window changes. */
  private moved = false;
  private cameraTween: Tween<Camera> | null = null;
  private markerTween: Tween<Point> | null = null;
  private inertia: { velocity: Velocity; at: number } | null = null;
  private night: NightFade | null = null;
  private frame: number | null = null;
  private longPress: ReturnType<typeof setTimeout> | null = null;
  private suppressTap = false;
  private stopRatio: (() => void) | null = null;
  private destroyed = false;
  /** The names that the last frame drew. */
  names: readonly PlacedLabel[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.listen();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => this.resize());
      observer.observe(canvas);
      this.cleanup.push(() => observer.disconnect());
    }
    this.watchRatio();
    this.cleanup.push(() => this.stopRatio?.());
    // A name measured before its font loads would keep the wrong room.
    void document.fonts?.ready.then(() => this.request());
  }

  destroy(): void {
    this.destroyed = true;
    for (const undo of this.cleanup) undo();
    this.cleanup.length = 0;
    this.clearLongPress();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  /** Takes a new state of the map. Everything in it draws in one frame. */
  update(props: HexCanvasProps): void {
    const before = this.props;
    this.props = props;
    this.colours = null;
    if (this.viewport.width === 0) this.resize();
    if (before === null) {
      this.open();
      return;
    }
    const { chart, at } = props;
    const other =
      before.chart.setting_id !== chart.setting_id ||
      before.chart.width !== chart.width ||
      before.chart.height !== chart.height;
    if (other) {
      this.markerTween = null;
      this.open();
      return;
    }
    const corrected = chartCorrected(before.chart, chart);
    if (before.at !== at || corrected) this.partyMoved(before.at, corrected);
    if (
      before.inset.top !== props.inset.top ||
      before.inset.right !== props.inset.right ||
      before.inset.bottom !== props.inset.bottom ||
      before.inset.left !== props.inset.left ||
      before.margin !== props.margin
    )
      this.refit();
    const { cover } = props;
    if (before.cover?.width !== cover?.width || before.cover?.height !== cover?.height) {
      // The view goes back to the whole sheet with the card, unless the person moved it.
      if (cover === null && !this.moved) this.refit();
      this.clearParty();
    }
    this.request();
  }

  private partyMoved(from: string, corrected: boolean): void {
    const props = this.props;
    if (props === null) return;
    const still = corrected || !props.glides || props.reducedMotion;
    if (still) this.markerTween = null;
    else if (from !== props.at)
      this.markerTween = {
        from: this.markerAt(now()) ?? centreOf(from),
        to: centreOf(props.at),
        start: now(),
        duration: GLIDE_MS,
      };
    const view = bringIn(around(props.at, props.moves.length > 0), this.camera, this.viewport, props.inset);
    if (view !== null) this.look(view, still ? 0 : GLIDE_MS);
    this.clearParty();
  }

  /** Moves the view when a card lies over the party. */
  private clearParty(): void {
    const props = this.props;
    if (props === null || props.cover === null || this.viewport.width === 0) return;
    const from = this.cameraTween?.to ?? this.camera;
    const view = clearOf(around(props.at, false), from, this.viewport, props.cover);
    if (view !== null) this.look(view, ZOOM_MS);
  }

  /** Where the marker is on its way, or `null` when it stands. */
  private markerAt(time: number): Point | null {
    const tween = this.markerTween;
    if (tween === null) return null;
    const t = easeInOutCubic(progress(tween, time));
    return {
      x: tween.from.x + (tween.to.x - tween.from.x) * t,
      y: tween.from.y + (tween.to.y - tween.from.y) * t,
    };
  }

  // The view.

  private open(): void {
    this.moved = false;
    this.refit();
    this.request();
  }

  /** Lays the view out for the canvas's size, unless the person moved it. */
  private refit(): void {
    const props = this.props;
    if (props === null || this.viewport.width === 0) return;
    if (this.moved) {
      this.look(keepOnSheet(this.camera, props.chart, this.viewport), 0);
      return;
    }
    this.look(openingView(props.chart, props.at, this.viewport, props.margin, props.inset), 0);
    this.clearParty();
  }

  /** Moves the view, over a time or at once. */
  private look(camera: Camera, duration: number): void {
    this.inertia = null;
    if (duration === 0 || this.props?.reducedMotion) {
      this.cameraTween = null;
      this.camera = camera;
      this.handlers.onView?.();
    } else {
      this.cameraTween = { from: this.camera, to: camera, start: now(), duration };
    }
    this.request();
  }

  private limits() {
    const props = this.props;
    if (props === null) return { min: 1, max: 1 };
    return zoomLimits(props.chart, this.viewport, props.margin, props.inset);
  }

  /** The middle of the part of the canvas that nothing covers. */
  private middle(): Point {
    const inset = this.props?.inset ?? NOTHING_COVERED;
    return {
      x: (inset.left + this.viewport.width - inset.right) / 2,
      y: (inset.top + this.viewport.height - inset.bottom) / 2,
    };
  }

  zoomIn(): void {
    this.zoomStep(ZOOM_STEP);
  }

  zoomOut(): void {
    this.zoomStep(1 / ZOOM_STEP);
  }

  private zoomStep(factor: number): void {
    if (this.props === null) return;
    this.moved = true;
    const from = this.cameraTween?.to ?? this.camera;
    const to = zoomAt(from, this.viewport, this.middle(), factor, this.limits());
    this.look(keepOnSheet(to, this.props.chart, this.viewport), ZOOM_MS);
  }

  /** Shows the whole sheet. */
  fit(): void {
    const props = this.props;
    if (props === null) return;
    const whole = fitSheet(props.chart, this.viewport, props.margin, props.inset);
    const opening = openingView(props.chart, props.at, this.viewport, props.margin, props.inset);
    // The whole sheet is how a small map opens, so a small map goes back to following the window's size.
    this.moved = Math.abs(whole.zoom - opening.zoom) > 0.01;
    this.look(whole, GLIDE_MS);
  }

  centreOnParty(): void {
    const props = this.props;
    if (props === null) return;
    this.moved = true;
    this.look(centredOn(props.at, this.camera, this.viewport, props.inset), GLIDE_MS);
  }

  /** Brings a hex onto the screen, for the keyboard's cursor. */
  show(at: string): void {
    const props = this.props;
    if (props === null || this.viewport.width === 0) return;
    const from = this.cameraTween?.to ?? this.camera;
    const view = bringIn(around(at, false), from, this.viewport, props.inset);
    if (view === null) return;
    this.moved = true;
    this.look(view, ZOOM_MS);
  }

  /** Moves the view by a number of screen pixels. */
  pan(dx: number, dy: number): void {
    const props = this.props;
    if (props === null) return;
    this.moved = true;
    const from = this.cameraTween?.to ?? this.camera;
    this.look(keepOnSheet(panBy(from, dx, dy), props.chart, this.viewport), ZOOM_MS);
  }

  /** The rectangle of a hex on the canvas, in CSS pixels. */
  boxOf(at: string): { x: number; y: number; width: number; height: number } {
    const { minX, minY, maxX, maxY } = around(at, false);
    const { x, y } = worldToScreen(this.camera, this.viewport, { x: minX, y: minY });
    return { x, y, width: (maxX - minX) * this.camera.zoom, height: (maxY - minY) * this.camera.zoom };
  }

  /** The width of a hex on screen, in CSS pixels. */
  get hexWidth(): number {
    return this.camera.zoom;
  }

  private hexUnder(point: Point): string | null {
    if (this.props === null) return null;
    return hexAt(screenToWorld(this.camera, this.viewport, point), this.props.chart);
  }

  // The canvas's size.

  private resize(): void {
    if (this.destroyed) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    if (width !== this.viewport.width || height !== this.viewport.height) {
      this.viewport = { width, height };
      this.refit();
    }
    // Setting a canvas's size clears it, so it draws before the browser shows it.
    this.draw(now());
  }

  /** Draws at the new density when the page is zoomed or goes to another screen. */
  private watchRatio(): void {
    this.stopRatio?.();
    this.stopRatio = null;
    if (this.destroyed || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    const changed = () => {
      this.resize();
      this.watchRatio();
    };
    query.addEventListener('change', changed);
    this.stopRatio = () => query.removeEventListener('change', changed);
  }

  // Drawing.

  private request(): void {
    if (this.frame !== null || this.destroyed || this.ctx === null) return;
    this.frame = requestAnimationFrame((time) => {
      this.frame = null;
      this.step(time);
      if (this.draw(time)) this.request();
    });
  }

  private step(time: number): void {
    const tween = this.cameraTween;
    if (tween !== null) {
      const t = progress(tween, time);
      this.camera = t >= 1 ? tween.to : lerpCamera(tween.from, tween.to, easeInOutCubic(t));
      if (t >= 1) this.cameraTween = null;
      this.handlers.onView?.();
    }
    const props = this.props;
    if (this.inertia !== null && props !== null) {
      const { dx, dy, velocity } = stepInertia(this.inertia.velocity, Math.max(0, time - this.inertia.at));
      this.camera = keepOnSheet(panBy(this.camera, dx, dy), props.chart, this.viewport);
      this.inertia = Math.hypot(velocity.x, velocity.y) < 0.02 ? null : { velocity, at: time };
      this.handlers.onView?.();
    }
    if (this.markerTween !== null && progress(this.markerTween, time) >= 1) this.markerTween = null;
  }

  /** Draws a frame, and says whether something still moves. */
  private draw(time: number): boolean {
    const props = this.props;
    if (this.ctx === null || props === null || this.viewport.width === 0) return false;
    this.night = nextNightFade(this.night, {
      key: props.chart.setting_id,
      daylit: props.daytime,
      reducedMotion: props.reducedMotion,
      now: time,
    });
    const night = nightFadeValue(this.night, time);
    this.colours ??= chartColours(this.canvas);
    const scene: HexScene = { ...props, night, marker: this.markerAt(time) ?? centreOf(props.at) };
    const ratio = window.devicePixelRatio || 1;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.names = paintChart(this.ctx, scene, this.camera, this.viewport, this.colours);
    return (
      this.cameraTween !== null ||
      this.markerTween !== null ||
      this.inertia !== null ||
      night !== this.night.to
    );
  }

  // Pointers.

  private listen(): void {
    const canvas = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => {
      canvas.addEventListener(type, handler, options);
      this.cleanup.push(() => canvas.removeEventListener(type, handler, options));
    };
    canvas.style.touchAction = 'none';
    on('pointerdown', (event) => this.pointerDown(event));
    on('pointermove', (event) => {
      const sample = this.sample(event);
      if (this.gestures.active) this.handle(this.gestures.move(sample));
      else if (sample.pointerType !== 'touch') this.shapePointer(sample);
    });
    on('pointerup', (event) => {
      this.handle(this.gestures.up(this.sample(event)));
      this.clearLongPress();
      this.shapePointer(this.sample(event));
    });
    on('pointercancel', (event) => {
      this.handle(this.gestures.cancel(event.pointerId));
      this.clearLongPress();
    });
    on(
      'wheel',
      (event) => {
        event.preventDefault();
        const props = this.props;
        if (props === null) return;
        this.moved = true;
        const factor = wheelZoomFactor(event.deltaY, event.deltaMode, event.ctrlKey);
        const camera = zoomAt(this.camera, this.viewport, this.local(event), factor, this.limits());
        this.look(keepOnSheet(camera, props.chart, this.viewport), 0);
      },
      { passive: false },
    );
    on('contextmenu', (event) => {
      event.preventDefault();
      // A touch screen sends this for a long press too, and the timer's own press is then over.
      this.clearLongPress();
      this.suppressTap = true;
      const at = this.hexUnder(this.local(event));
      if (at !== null) this.handlers.onMenu?.(at);
    });
  }

  private local(event: { clientX: number; clientY: number }): Point {
    const box = this.canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private sample(event: PointerEvent): PointerSample {
    return {
      id: event.pointerId,
      ...this.local(event),
      t: event.timeStamp || now(),
      button: event.button,
      pointerType: event.pointerType || 'mouse',
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
    };
  }

  private pointerDown(event: PointerEvent): void {
    // The right button, and Control with a click on a Mac, open the menu.
    if (event.button === 2 || (event.button === 0 && event.ctrlKey)) return;
    this.canvas.focus({ preventScroll: true });
    this.handlers.onPress?.();
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that has gone can't be captured, and the gesture works without it.
    }
    this.inertia = null;
    this.suppressTap = false;
    const sample = this.sample(event);
    this.handle(this.gestures.down(sample, sample.pointerType !== 'mouse'));
    this.clearLongPress();
    const due = this.gestures.longPressDue;
    if (due !== null)
      this.longPress = setTimeout(() => this.handle(this.gestures.tick(due)), Math.max(0, due - sample.t));
  }

  private clearLongPress(): void {
    if (this.longPress !== null) clearTimeout(this.longPress);
    this.longPress = null;
  }

  private handle(gestures: readonly Gesture[]): void {
    const props = this.props;
    if (props === null) return;
    for (const gesture of gestures) {
      switch (gesture.type) {
        case 'tap': {
          const at = this.hexUnder(gesture);
          const main = gesture.pointer.button === 0;
          if (main && at !== null && !this.suppressTap && !props.panning) this.handlers.onTap?.(at);
          break;
        }
        case 'long-press': {
          this.suppressTap = true;
          const at = this.hexUnder(gesture);
          if (at !== null) this.handlers.onMenu?.(at);
          break;
        }
        case 'drag-start':
        case 'pinch-start':
          this.clearLongPress();
          this.moved = true;
          this.cameraTween = null;
          break;
        case 'drag':
          this.look(keepOnSheet(panBy(this.camera, gesture.dx, gesture.dy), props.chart, this.viewport), 0);
          break;
        case 'drag-end':
          if (!props.reducedMotion && Math.hypot(gesture.velocity.x, gesture.velocity.y) > 0.15) {
            this.inertia = { velocity: gesture.velocity, at: now() };
            this.request();
          }
          break;
        case 'pinch': {
          const zoomed = zoomTo(
            this.camera,
            this.viewport,
            gesture,
            this.camera.zoom * gesture.scale,
            this.limits(),
          );
          this.look(keepOnSheet(panBy(zoomed, gesture.dx, gesture.dy), props.chart, this.viewport), 0);
          break;
        }
        case 'pinch-end':
        case 'cancel':
          break;
      }
    }
  }

  private shapePointer(at: Point): void {
    const hex = this.hexUnder(at);
    const shape = this.props?.panning
      ? 'grab'
      : hex !== null && this.handlers.answers?.(hex)
        ? 'pointer'
        : 'default';
    if (this.canvas.style.cursor !== shape) this.canvas.style.cursor = shape;
  }
}
