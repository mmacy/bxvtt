/**
 * The usages of the spells that only a companion whom the referee controls has. The player view states the usages of
 * each spell it names, and it names nothing of what such a companion knows, so a referee who declares for the
 * companion reads the rest from the rules catalog.
 */
import type { PlayerView, SpellModeView } from '@bxvtt/shared/bxapi';
import type { SpellTemplate } from '@bxvtt/shared/protocol';
import type { TextContext } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import { useFullSpellCatalog, usePlayerView } from '@/app';

/**
 * A mode of a spell from the rules catalog, as the player view states a usage. The catalog doesn't say whether an area
 * is for allies only or how many missiles a caster shoots, so the usage leaves both open, and bxapi's preview refuses
 * the targets that don't fit.
 */
function usageFrom(mode: SpellTemplate['modes'][number]): SpellModeView {
  const targeting = mode.targeting?.mode ?? null;
  const missiles = mode.effect?.params?.['missiles_base'] !== undefined;
  return {
    key: mode.key,
    display_name: mode.display_name,
    manual: mode.manual,
    manual_target: mode.manual_target ?? null,
    targeting,
    min_targets: targeting === 'single' || targeting === 'up_to_n' || targeting === 'hd_budget' ? 1 : 0,
    max_targets: targeting === 'self' ? 0 : targeting === 'single' ? 1 : null,
    one_target_per_missile: missiles,
    scroll_missile_count: null,
    accepts_cells: false,
    accepts_doors: mode.effect?.kind === 'door',
    target_group: targeting === 'area' || targeting === 'hd_budget' ? 'optional' : 'none',
  };
}

/** The player view and the text context, with the spells of the rules catalog that the view doesn't name. */
export interface SpellScene {
  view: PlayerView | null;
  ctx: TextContext;
}

/**
 * Adds the rules catalog's spells to what the view and the context say. An entry of the view always wins.
 *
 * @param scene - The player view and the text context.
 * @param catalog - The spells of the rules catalog.
 */
export function withCatalogSpells(scene: SpellScene, catalog: readonly SpellTemplate[]): SpellScene {
  const { view, ctx } = scene;
  if (view === null) return scene;
  const names: Record<string, string> = {};
  const modes: Record<string, SpellModeView[]> = {};
  const reversedNames: Record<string, string> = {};
  const reversedModes: Record<string, SpellModeView[]> = {};
  for (const spell of catalog) {
    names[spell.id] = spell.name;
    modes[spell.id] = spell.modes.map(usageFrom);
    if (!spell.reversed_form) continue;
    reversedNames[spell.id] = spell.reversed_form.name;
    reversedModes[spell.id] = spell.reversed_form.modes.map(usageFrom);
  }
  return {
    view: {
      ...view,
      spell_names: { ...names, ...view.spell_names },
      spell_modes: { ...modes, ...view.spell_modes },
      reversed_spell_names: { ...reversedNames, ...view.reversed_spell_names },
      reversed_spell_modes: { ...reversedModes, ...view.reversed_spell_modes },
    },
    ctx: { ...ctx, reversedSpells: { ...reversedNames, ...ctx.reversedSpells } },
  };
}

/**
 * What to read a member's spells from: the player view, and for a companion whom the referee controls, the rules
 * catalog too.
 *
 * @param memberId - The member.
 * @param ctx - The text context.
 */
export function useSpellScene(memberId: string, ctx: TextContext): SpellScene {
  const view = usePlayerView();
  const companion = view?.companions?.some((entry) => entry.id === memberId) ?? false;
  const catalog = useFullSpellCatalog(companion).data;
  return useMemo(
    () => (catalog === null ? { view, ctx } : withCatalogSpells({ view, ctx }, catalog.items)),
    [view, ctx, catalog],
  );
}
