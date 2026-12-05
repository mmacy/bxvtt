import { useEffect, useImperativeHandle, useMemo, useRef, type CSSProperties, type Ref } from 'react';
import type { Camera, Viewport } from './camera';
import { DungeonMap, type DungeonMapHandle } from './DungeonMap';
import type { MapTarget } from './hit';
import type { LevelMap } from './model';
import { outlinePath } from './outline';
import { resolveTheme, type MapTheme, type ThemeName } from './themes';
import styles from './LevelView.module.css';

export interface LevelViewProps {
  /** The level, from `fromLevelSpec`. Memoize it: a new object redraws the map, and a new level refits it. */
  map: LevelMap;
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

/** The area a target belongs to, if any. */
function areaOfTarget(target: MapTarget | null): string | null {
  if (target?.kind === 'cell') return target.areaId;
  if (target?.kind === 'feature') return target.feature.areaId;
  return null;
}

/**
 * A static map of one level: the referee's drawing of it (walls, doors, secret doors, stairs, and each area's name)
 * with no party, no fog, and no light. It fits the level to its frame when the level changes. Wheel, pinch, and drag
 * move it, the arrow keys pan it, and plus and minus zoom it, as on the play map. It can outline one area in the
 * focus color and centre on an area, and it reports the area under the pointer.
 */
export function LevelView({
  map,
  ariaLabel,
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

  const outlined = outlinedAreaId === null ? undefined : map.areas.find((area) => area.id === outlinedAreaId);
  const path = useMemo(() => (outlined ? outlinePath(outlined.cells) : ''), [outlined]);

  // The outline follows the camera: one transform from world units to the container's pixels.
  useEffect(() => {
    const place = (camera: Camera, viewport: Viewport) => {
      const x = viewport.width / 2 - camera.x * camera.zoom;
      const y = viewport.height / 2 - camera.y * camera.zoom;
      groupRef.current?.setAttribute('transform', `translate(${x} ${y}) scale(${camera.zoom})`);
    };
    return mapRef.current?.onCamera(place);
  }, []);

  // A new level forgets the area under the pointer.
  useEffect(() => {
    hovered.current = null;
  }, [map.key]);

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
  }, [centreArea, centreCount]);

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
        ref={mapRef}
        map={map}
        theme={theme}
        ariaLabel={ariaLabel}
        reducedMotion={reducedMotion}
        showWandering={false}
        partyStatus={false}
        // Every area here is named and none is numbered, so the names show whenever labels fit.
        areaNameZoom={0}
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
