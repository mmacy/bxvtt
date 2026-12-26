/**
 * Gathers what the pointer tip says about the place under the pointer: the figure there, the party member's sheet,
 * a body, the board's own word for the terrain, and every choice a click could take.
 */
import type { TacticalTurnPreview } from '@bxvtt/shared/bxapi';
import { entityName, memberName } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import { kindPhrase, useCompany, useTextContext } from '@/app';
import type { BoardToken } from './board';
import { bodiesAt } from './choices';
import { useTacticalUi } from './state';
import type { TipInput } from './tip';
import type { BoardInput } from './useBoardInput';
import { actingSheet, type Scene } from './usePlayback';

/** The tip's input for the pointer's place, or `null` while the pointer is on nothing. */
export function useTipInput({
  scene,
  turn,
  selected,
  tokens,
  input,
}: {
  scene: Scene;
  turn: TacticalTurnPreview | undefined;
  selected: string | null;
  tokens: readonly BoardToken[];
  input: BoardInput;
}): Omit<TipInput, 'place' | 'touch' | 'keyboard' | 'ctx'> | null {
  const ctx = useTextContext();
  const board = useTacticalUi((s) => s.board);
  const company = useCompany();
  const { pointer, choices, aiming, target, reach, picking } = input;
  return useMemo(() => {
    if (!pointer) return null;
    const { place } = pointer;
    const bodies = scene.view.bodies.map((body) => ({ id: body.id, square: body.square }));
    const there = picking ? [] : choices(place);
    const strike = there.find((choice) => choice.kind === 'body');
    const fallen = bodiesAt(place, bodies);
    // Of several bodies on a square, the tip names the one that a click strikes or that a pick takes.
    const struck = target ?? strike?.option.target_id;
    const taken = fallen.find((entry) => entry.id === struck);
    const body = taken ?? fallen[0];
    // A pick that takes the body under a figure isn't about the figure.
    const about = target !== null && taken !== undefined ? null : place.tokenId;
    const found = tokens.find((token) => token.id === about);
    const sheet = found
      ? (actingSheet(scene, found.id) ?? scene.companions?.find((companion) => companion.id === found.id))
      : undefined;
    const person = company.find((entry) => entry.id === found?.id);
    return {
      selectedName: selected === null || turn === undefined ? null : memberName(selected, ctx),
      preview: picking ? undefined : turn,
      choices: there,
      token: found
        ? {
            name: found.name ?? entityName(found.id, ctx),
            side: found.side,
            hp: found.hp ?? null,
            unseen: found.unseen ?? false,
            able: found.able ?? true,
            played: found.played ?? false,
            invisible:
              scene.referee?.monsters
                .find((monster) => monster.id === found.id)
                ?.conditions.some((entry) => entry.condition === 'invisible') ?? false,
          }
        : undefined,
      member: sheet && { ...sheet, kind: person === undefined ? null : kindPhrase(person) },
      body: body ? { ...body, name: entityName(body.id, ctx) } : undefined,
      terrain: place.cell && board ? board.terrainOf(place.cell) : [],
      aiming,
      reach,
    };
  }, [pointer, tokens, scene, selected, turn, choices, aiming, target, reach, picking, ctx, board, company]);
}
