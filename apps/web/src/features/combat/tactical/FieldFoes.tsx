import type { EncounterGroupView } from '@bxvtt/shared/bxapi';
import { describeEvents, formatFeet } from '@bxvtt/shared/text';
import { useEffect, useState } from 'react';
import { moveToGrid, useTableStoreApi, useTextContext } from '@/app';
import { Badge, Button, StageLiveRegion } from '@/ui';
import { countedGroup, groupHeading, viewLabels } from '../names';
import type { Board, Square } from './board';
import type { Scene } from './usePlayback';
import styles from './tactical.module.css';

function groupText(group: EncounterGroupView, distance: boolean) {
  const label = viewLabels(group);
  const feet = distance && group.distance_feet != null ? formatFeet(group.distance_feet) : null;
  const title = `${groupHeading(label)} ×${group.count}`;
  return { title: feet ? `${title} · ${feet}` : title, counted: countedGroup(label), feet };
}

/** A group without a public figure can already be on the field. Only an approach states where it is. */
function otherFoes(visible: ReadonlySet<string | null | undefined>, groups: readonly EncounterGroupView[]) {
  return groups
    .filter((group) => group.count > 0 && !group.fled && !visible.has(group.id))
    .map((group) => {
      const { title, counted, feet } = groupText(group, group.approaching);
      const name = group.approaching
        ? `${counted}, approaching${feet ? ', ' + feet + ' from where the party formed up' : ''}`
        : counted;
      return { id: group.id, title, name, approaching: group.approaching };
    });
}

type Side = 'west' | 'east' | 'north' | 'south';
const arrows = { east: 'arrow-right', north: 'arrow-up', south: 'arrow-down' } as const;

/** Use screen coordinates only to find the nearest figure outside the view. The group gives its distance in feet. */
export function beyondView(board: Board, squares: readonly Square[]) {
  const { width, height } = board.clearSize;
  let nearest: { side: Side; square: Square; gap: number } | null = null;
  if (width <= 0 || height <= 0) return null;
  for (const square of squares) {
    const point = board.pointOf(square);
    if (!point) continue;
    const [x, y] = point;
    const dx = Math.max(0, -x, x - width);
    const dy = Math.max(0, -y, y - height);
    if (dx === 0 && dy === 0) return null;
    const gap = Math.hypot(dx, dy);
    const side = dx > dy ? (x < 0 ? 'west' : 'east') : y < 0 ? 'north' : 'south';
    if (!nearest || gap < nearest.gap) nearest = { side, square, gap };
  }
  return nearest;
}

export function FieldFoes({
  board,
  scene,
  approaches,
  settled,
  covered,
  coveredBottom,
}: {
  board: Board | null;
  scene: Scene;
  approaches: ReadonlyMap<string, number>;
  settled: boolean;
  covered: number;
  coveredBottom: number;
}) {
  const store = useTableStoreApi();
  const ctx = useTextContext();
  const { view, groups = [] } = scene;
  const placed = view.combatants.filter((c) => c.side === 'monsters');
  const foes = board && !settled ? board.foesInPlay : placed;
  // A figure that falls or leaves during the turn doesn't turn back into a chip.
  const visible = new Set([...placed, ...foes].map((c) => c.group_id));
  const chips = otherFoes(
    visible,
    groups.map((g) => {
      const distance = approaches.get(g.id);
      return distance === undefined ? g : { ...g, distance_feet: distance };
    }),
  );
  const [opening] = useState(() => {
    const { modeLeft, game, feed } = store.getState();
    if (
      !game ||
      modeLeft?.mode !== 'battle' ||
      modeLeft.session_id !== game.session_id ||
      modeLeft.revision >= game.revision
    )
      return '';
    const entry = feed.findLast(
      (e) =>
        e.kind === 'game' &&
        e.session_id === game.session_id &&
        e.revision > modeLeft.revision &&
        e.revision <= game.revision &&
        moveToGrid(e) !== null,
    );
    const joins =
      entry?.kind === 'game'
        ? entry.events.filter((e) => e.event_type === 'encounter_group_joined' && e.visibility !== 'referee')
        : [];
    const count = foes.length === 1 ? '1 foe' : `${foes.length || 'No'} foes`;
    return [
      ...describeEvents(joins, ctx).map((line) => line.text),
      `Battlefield. ${count} in sight.`,
      ...chips.map((chip) => chip.name),
    ].join(' ');
  });
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!board) return;
    if (opening && document.activeElement === document.body) board.canvas.focus({ preventScroll: true });
    return board.watchView(() => redraw((n) => n + 1));
  }, [board, opening]);
  const edges = board
    ? groups.flatMap((group) => {
        const off = beyondView(
          board,
          foes.filter((c) => c.group_id === group.id).map((c) => c.square),
        );
        if (!off || group.count === 0) return [];
        // bxapi gives a distance for the settled positions only.
        const { title, counted, feet } = groupText(group, settled);
        const name = `Show ${counted}, ${off.side} of the view${feet ? ', ' + feet + ' from the nearest party member' : ''}`;
        return [{ ...off, title, name, id: group.id }];
      })
    : [];
  const room = board?.roomBySelection;
  const sideRoom =
    room && room.above > room.below * 1.5
      ? { top: 0, bottom: 'auto', maxHeight: room.above }
      : room
        ? { bottom: 0, maxHeight: room.below }
        : undefined;
  return (
    <>
      <StageLiveRegion className={styles.hidden}>{board ? opening : ''}</StageLiveRegion>
      <div className={styles.foes} style={{ right: covered, bottom: coveredBottom }}>
        {chips.length > 0 && (
          <ul role="list" className={styles.chips} aria-label={foes.length ? 'Other foes' : 'Foes'}>
            {chips.map((chip) => (
              <li key={chip.id} aria-label={chip.name}>
                <span aria-hidden="true">{chip.title}</span>
                {chip.approaching && <Badge tone="warning">Approaching</Badge>}
              </li>
            ))}
          </ul>
        )}
        {(['west', 'east', 'north', 'south'] as const).map((side) => (
          <div
            key={side}
            className={styles.edge}
            data-side={side}
            style={side === 'east' || side === 'west' ? sideRoom : undefined}
          >
            {edges
              .filter((e) => e.side === side)
              .map((edge) => (
                <Button
                  key={edge.id}
                  variant="secondary"
                  size="md"
                  icon={side === 'west' ? 'arrow-left' : undefined}
                  iconEnd={side === 'west' ? undefined : arrows[side]}
                  aria-label={edge.name}
                  onClick={() => {
                    board?.canvas.focus({ preventScroll: true });
                    const square: Square = [Math.round(edge.square[0]), Math.round(edge.square[1])];
                    board?.setCursor(square);
                    board?.centreOn(square);
                  }}
                >
                  {edge.title}
                </Button>
              ))}
          </div>
        ))}
      </div>
    </>
  );
}
