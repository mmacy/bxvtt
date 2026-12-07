import { useContext } from 'react';
import { CatalogProse } from '../compendium/Parts';
import { linesBeforeTable, proseLines } from '../compendium/typeset';
import { RuleLink, RuleLinksContext } from './RuleLink';
import { withoutPointers } from './spellText';

/** The lines of spell texts, without their pointers to the rulebook, in order. */
export function spellLines(texts: readonly string[]): string[] {
  return texts.flatMap((text) => proseLines(withoutPointers(text)));
}

/**
 * Whether a spell's details show its summary: it has one, and no mode's text starts with the same words, as a
 * spell with one usage, or an adventure's own spell, often does.
 */
function showIntro(spell: { intro: string; modes: ReadonlyArray<{ prose: string }> }): boolean {
  const summary = withoutPointers(spell.intro)
    .replace(/[.!?]+$/, '')
    .trim();
  if (summary === '') return false;
  return !spell.modes.some((mode) => withoutPointers(mode.prose).startsWith(summary));
}

/** A spell's whole text: its summary, when no usage repeats it, and the prose of each usage. */
export function spellTexts(spell: { intro: string; modes: ReadonlyArray<{ prose: string }> }): string[] {
  return [...(showIntro(spell) ? [spell.intro] : []), ...spell.modes.map((mode) => mode.prose)];
}

/**
 * A spell's text in a popover or a dialog: the lines before its first table. A table belongs in the rules
 * reference, so when the text has one, a "Full text" link to the spell's entry follows the last line. Where the
 * sheet opens no rules reference, or the rules catalog doesn't have the spell, the link is left out.
 */
export function SpellProse({
  spellId,
  name,
  texts,
  inCatalog,
}: {
  spellId: string;
  /** The spell's name, for the link's accessible name. */
  name: string;
  /** The texts to show, such as the introduction and each usage's prose. */
  texts: readonly string[];
  /** Whether the rules catalog has the spell, so its entry can open. */
  inCatalog: boolean;
}) {
  const links = useContext(RuleLinksContext);
  const { lines, cut } = linesBeforeTable(spellLines(texts));
  return (
    <>
      {lines.length > 0 && <CatalogProse lines={lines} compact />}
      {cut && links && inCatalog && (
        <p>
          <RuleLink entry={{ kind: 'spells', id: spellId }} tone="inline">
            Full text <span className="visually-hidden-inline">of {name}</span>
          </RuleLink>
        </p>
      )}
    </>
  );
}
