import { useEffect, useImperativeHandle, useMemo, useRef, type CSSProperties, type Ref } from 'react';
import type { Camera, Viewport } from './camera';
import { describeTarget } from './describe';
import { DungeonMap, type DungeonMapHandle } from './DungeonMap';
import type { MapTarget } from './hit';
import type { LevelMap } from './model';
import { fitLevel, heightForZoom, zoomForNames, type MeasureName } from './names';
import { outlinePath } from './outline';
import { Scene } from './scene';
import { labelFont, resolveTheme, type MapTheme, type ThemeName } from './themes';
import styles from './LevelView.module.css';

export interface LevelViewProps {
  /**
   * The level, from `fromLevelSpec`. Memoize it: each new object is a new level to the view, which fits it to the
   * frame afresh, even when it has the same key as the last one (two rolled dungeons share their ids).
   */
  map: LevelMap;
  /**
   * The smallest size, in CSS pixels, at which an area's name is drawn. A name shows wherever it fits whole inside
   * its area at this size or larger, at any zoom, and doesn't show where it doesn't fit.
   */
  nameMinPx: number;
  /** The map's accessible name, such as "Map of level 1". */
  ariaLabel: string;
  /** A theme name or a theme object. Defaults to `'blueprint'`. */
  theme?: ThemeName | MapTheme;
  /** The area to outline, by id, or `null` for none. */
  outlinedAreaId: string | null;
  /**
   * The area to centre the map on. The map centres when the id or the count changes, so raise the count to centre
   * on the same area again. Pass `null` to leave the camera alone.
   */
  centre?: { areaId: string; count: number } | null;
  /** The area under the pointer changed: its id, or `null` when the pointer leaves every area. */
  onAreaHover?: (areaId: string | null) => void;
  /** Turns off the easing of a pan. Defaults to the user's `prefers-reduced-motion` setting. */
  reducedMotion?: boolean;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<LevelViewHandle>;
}

export interface LevelViewHandle {
  zoomIn(): void;
  zoomOut(): void;
  /** Centres the map on an area, at the point where its label stands. Does nothing for an unknown id. */
  centreOn(areaId: string): void;
  /** Focuses the map so it takes keyboard input. */
  focus(): void;
}

/** A number for each level object, so that a new object remounts the map and fits it afresh. */
const generations = new WeakMap<LevelMap, number>();
let lastGeneration = 0;
function generationOf(map: LevelMap): number {
  let generation = generations.get(map);
  if (generation === undefined) {
    lastGeneration += 1;
    generation = lastGeneration;
    generations.set(map, generation);
  }
  return generation;
}

/** The area a target belongs to, if any. */
function areaOfTarget(target: MapTarget | null): string | null {
  if (target?.kind === 'cell') return target.areaId;
  if (target?.kind === 'feature') return target.feature.areaId;
  return null;
}

/**
 * A static map of one level: the referee's drawing of it (walls, doors, secret doors, stairs, and each area's name)
 * with no party, no fog, and no light. It fits the level to its frame whenever it receives a new level object. Wheel, pinch, and drag
 * move it, the arrow keys pan it, and plus and minus zoom it, as on the play map. It can outline one area in the
 * focus color and centre on an area, and it reports the area under the pointer.
 */
export function LevelView({
  map,
  ariaLabel,
  nameMinPx,
  theme,
  outlinedAreaId,
  centre = null,
  onAreaHover,
  reducedMotion,
  className,
  style,
  ref,
}: LevelViewProps) {
  const mapRef = useRef<DungeonMapHandle>(null);
  const groupRef = useRef<SVGGElement>(null);
  const hovered = useRef<string | null>(null);
  const onAreaHoverRef = useRef(onAreaHover);
  useEffect(() => {
    onAreaHoverRef.current = onAreaHover;
  });

  const generation = generationOf(map);
  // The tooltip leaves out an area's monsters: the row of the table it marks already states them.
  const tooltipMap = useMemo(
    () => ({ ...map, areas: map.areas.map((area) => ({ ...area, encounter: null })) }),
    [map],
  );
  const outlined = outlinedAreaId === null ? undefined : map.areas.find((area) => area.id === outlinedAreaId);
  const path = useMemo(() => (outlined ? outlinePath(outlined.cells) : ''), [outlined]);

  // The map fits the level to its frame once it knows the frame's size, and the outline follows the camera: one
  // transform from world units to the container's pixels.
  useEffect(() => {
    let fitted = false;
    const place = (camera: Camera, viewport: Viewport) => {
      if (!fitted && viewport.width >= 2 && viewport.height >= 2) {
        fitted = true;
        mapRef.current?.setCamera(fitLevel(map.bounds, viewport));
        return;
      }
      const x = viewport.width / 2 - camera.x * camera.zoom;
      const y = viewport.height / 2 - camera.y * camera.zoom;
      groupRef.current?.setAttribute('transform', `translate(${x} ${y}) scale(${camera.zoom})`);
    };
    return mapRef.current?.onCamera(place);
    // Each new level object has its own generation, and so its own map to fit.
  }, [map]);

  // A new level forgets the area under the pointer.
  useEffect(() => {
    hovered.current = null;
  }, [generation]);

  const centreOn = (areaId: string) => {
    const area = map.areas.find((candidate) => candidate.id === areaId);
    // The label's spot is a point inside the area, which its bounds' centre isn't for an L-shaped room.
    if (area) mapRef.current?.panTo(area.anchor);
  };
  const centreOnRef = useRef(centreOn);
  useEffect(() => {
    centreOnRef.current = centreOn;
  });

  const centreArea = centre?.areaId;
  const centreCount = centre?.count;
  useEffect(() => {
    if (centreArea !== undefined) centreOnRef.current(centreArea);
  }, [centreArea, centreCount, generation]);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => mapRef.current?.zoomIn(),
      zoomOut: () => mapRef.current?.zoomOut(),
      centreOn: (areaId) => centreOnRef.current(areaId),
      focus: () => mapRef.current?.focus(),
    }),
    [],
  );

  const resolved = resolveTheme(theme);
  return (
    <div className={[styles.root, className].filter(Boolean).join(' ')} style={style}>
      <DungeonMap
        key={generation}
        ref={mapRef}
        map={map}
        theme={theme}
        ariaLabel={ariaLabel}
        reducedMotion={reducedMotion}
        showWandering={false}
        partyStatus={false}
        areaNamesInside={nameMinPx}
        explored={false}
        // The linked row marks the room under the pointer, so a cell marker would read as a second selection.
        hoverMarker={false}
        beforePlay
        describe={(target) => describeTarget(target, tooltipMap, { beforePlay: true })}
        className={styles.map}
        onHover={(target) => {
          const areaId = areaOfTarget(target);
          if (areaId === hovered.current) return;
          hovered.current = areaId;
          onAreaHoverRef.current?.(areaId);
        }}
      />
      <svg
        className={styles.outline}
        aria-hidden="true"
        data-outlined-area={outlined?.id}
        style={{ '--level-view-outline': resolved.hover.stroke } as CSSProperties}
      >
        <g ref={groupRef}>{path !== '' && <path d={path} vectorEffect="non-scaling-stroke" />}</g>
      </svg>
    </div>
  );
}

/** Measures text in CSS pixels with the theme's label font, or estimates it where there is no canvas. */
function nameMeasure(theme: MapTheme): MeasureName {
  const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  return (text, px) => {
    if (!ctx) return text.length * px * 0.6;
    ctx.font = labelFont(theme, px, 650);
    return ctx.measureText(text).width;
  };
}

/**
 * The frame height, in CSS pixels, at which a frame of `width` CSS pixels fits the level close enough for every area's
 * name to show inside its area at `nameMinPx`. A caller that may grow the frame uses it as the height to grow to,
 * within its own limits. When the frame's width limits the fit first, it is the height past which growing can't help.
 *
 * @param map - The level, from `fromLevelSpec`.
 * @param width - The frame's inner width in CSS pixels.
 * @param nameMinPx - The smallest name size in CSS pixels, as passed to `LevelView`.
 * @param theme - The map's theme, whose label font measures the names.
 */
export function levelHeightForNames(
  map: LevelMap,
  width: number,
  nameMinPx: number,
  theme?: ThemeName | MapTheme,
): number {
  const zoom = zoomForNames(new Scene(map), nameMeasure(resolveTheme(theme)), nameMinPx);
  return heightForZoom(map, width, zoom);
}
