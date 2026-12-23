import type { RosterEntry } from '@bxvtt/shared/protocol';
import { useMemo, useState, type DragEvent, type LiHTMLAttributes, type ReactNode } from 'react';
import { getApi, useApiAction, useTableDetail, useTableStoreApi } from '@/app';
import { IconButton, cx } from '@/ui';
import styles from './lobby.module.css';

/**
 * Moves one item of a list to another index.
 *
 * @param ids - The list.
 * @param from - The index of the item to move.
 * @param to - The index it ends up at.
 * @returns A new list.
 */
export function moveItem<T>(ids: readonly T[], from: number, to: number): T[] {
  const next = [...ids];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/** The party before the game starts, and the controls that change its marching order. */
export interface MarchingOrder {
  /** The party in marching order. While a change is on its way, in the new order. */
  roster: RosterEntry[];
  /** What a character's list item takes, so a person can drag it to another place. */
  dragProps: (id: string, index: number) => LiHTMLAttributes<HTMLLIElement>;
  /** The two buttons that move a character one place, or nothing for someone who may not. */
  moveButtons: (entry: RosterEntry, index: number) => ReactNode;
}

/**
 * The open table's roster, with dragging and the two buttons that set its marching order.
 *
 * @param allowed - Whether the user may change the order.
 */
export function useMarchingOrder(allowed: boolean): MarchingOrder {
  const table = useTableDetail();
  const store = useTableStoreApi();
  const { run } = useApiAction();
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const roster = useMemo(() => {
    const entries = table?.roster ?? [];
    if (pendingOrder === null) return entries;
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    return pendingOrder.flatMap((id) => {
      const entry = byId.get(id);
      return entry === undefined ? [] : [entry];
    });
  }, [table?.roster, pendingOrder]);

  const move = async (from: number, to: number) => {
    if (table === null || to < 0 || to >= roster.length) return;
    const ids = moveItem(
      roster.map((entry) => entry.id),
      from,
      to,
    );
    setPendingOrder(ids);
    const result = await run(() => getApi().reorderRoster(table.id, ids), {
      errorTitle: "Couldn't change the marching order",
    });
    if (result.ok) store.getState().receiveTable(result.value);
    setPendingOrder(null);
  };

  const stopDragging = () => {
    setDragging(null);
    setDropIndex(null);
  };

  return {
    roster,
    dragProps: (id, index) => ({
      className: cx(
        styles.rosterItem,
        dragging === id && styles.dragging,
        dropIndex === index && dragging !== id && styles.dropTarget,
      ),
      draggable: allowed,
      onDragStart: (event: DragEvent) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', id);
        setDragging(id);
      },
      onDragOver: (event: DragEvent) => {
        if (dragging === null) return;
        event.preventDefault();
        setDropIndex(index);
      },
      onDragLeave: () => setDropIndex(null),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        const from = roster.findIndex((entry) => entry.id === dragging);
        stopDragging();
        if (from !== -1 && from !== index) void move(from, index);
      },
      onDragEnd: stopDragging,
    }),
    moveButtons: (entry, index) => {
      if (!allowed) return null;
      const last = index === roster.length - 1;
      return (
        <>
          <IconButton
            icon="arrow-up"
            label={`Move ${entry.name} forward`}
            variant="ghost"
            size="sm"
            disabled={index === 0 || pendingOrder !== null}
            disabledReason={index === 0 ? `${entry.name} already leads the marching order.` : undefined}
            onClick={() => void move(index, index - 1)}
          />
          <IconButton
            icon="arrow-down"
            label={`Move ${entry.name} back`}
            variant="ghost"
            size="sm"
            disabled={last || pendingOrder !== null}
            disabledReason={last ? `${entry.name} is already last in the marching order.` : undefined}
            onClick={() => void move(index, index + 1)}
          />
        </>
      );
    },
  };
}
