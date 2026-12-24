import type { Language, SpellSummary } from '@bxvtt/shared/bxapi';
import {
  alignmentDescription,
  alignmentLabel,
  capitalizeFirst,
  classInSentence,
  classLabel,
  joinList,
  languageLabel,
  withArticle,
} from '@bxvtt/shared/text';
import { useState } from 'react';
import type { ClassDetail } from '@/app';
import { Badge, Checkbox, IconButton, Popover, RadioGroup, Skeleton, cx } from '@/ui';
import { CatalogProse } from '../compendium/Parts';
import { spellDuration, spellRange } from '../sheet/spellText';
import { spellLines, spellTexts } from '../sheet/SpellProse';
import { ALIGNMENTS, type Alignment } from './draft';
import type { ClassMagic } from '@bxvtt/shared/creation';
import { RuleLink } from '../sheet/RuleLink';
import styles from './wizard.module.css';
import { useSpellDetail } from '../sheet/catalogs';

export interface IdentityStepProps {
  alignment: Alignment | null;
  onAlignment: (alignment: Alignment) => void;
  detail: ClassDetail | null;
  /** How many extra languages the intelligence table lists for the character's INT. */
  extraLanguages: number;
  languages: string[];
  onLanguages: (ids: string[]) => void;
  languageCatalog: Language[] | null;
  magic: ClassMagic | null;
  /** How many first-level spells the book starts with, from the class's progression table. */
  bookSize: number;
  spells: string[];
  onSpells: (ids: string[]) => void;
  spellCatalog: SpellSummary[] | null;
  /** Shows what is missing after the player tried to continue. */
  showErrors: boolean;
}

const ALIGNMENT_NOTES: Record<Alignment, string> = {
  lawful: 'Keeps their word and puts the group first.',
  neutral: 'Sides with neither law nor chaos.',
  chaotic: 'Acts on whim and puts themselves first.',
};

/** A spell to choose from. The rules catalog doesn't have the range and the duration of a spell that an adventure adds. */
export type FirstSpell = Pick<SpellSummary, 'id' | 'name'> &
  Partial<Pick<SpellSummary, 'range' | 'duration'>>;

function SpellCard({
  spell,
  selected,
  disabled,
  onToggle,
}: {
  spell: FirstSpell;
  selected: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const detail = useSpellDetail(open ? spell.id : null);
  return (
    <div className={cx(styles.spellChoice, selected && styles.spellChoiceSelected)}>
      <button
        type="button"
        className={styles.spellPick}
        aria-pressed={selected}
        disabled={disabled && !selected}
        onClick={onToggle}
      >
        <span className={styles.spellName}>{spell.name}</span>
        {spell.range !== undefined && spell.duration !== undefined && (
          <span className={styles.spellMeta}>
            {spellRange(spell.range)} · {spellDuration(spell.duration)}
          </span>
        )}
      </button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        title={spell.name}
        width="320px"
        trigger={<IconButton icon="info" label={`About ${spell.name}`} variant="ghost" size="sm" />}
      >
        {detail.loading || !detail.data ? (
          <Skeleton lines={4} />
        ) : (
          <div className={styles.spellProse}>
            <CatalogProse compact lines={spellLines(spellTexts(detail.data))} />
            <p>
              <RuleLink entry={{ kind: 'spells', id: spell.id }}>{spell.name}</RuleLink>
            </p>
          </div>
        )}
      </Popover>
    </div>
  );
}

/** The choice of an alignment, under its heading. */
export function AlignmentChoice({
  alignment,
  onAlignment,
  showErrors,
}: Pick<IdentityStepProps, 'alignment' | 'onAlignment' | 'showErrors'>) {
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.subTitle}>Alignment</legend>
      <RadioGroup
        aria-label="Alignment"
        value={alignment ?? ''}
        onValueChange={(value) => {
          const next = ALIGNMENTS.find((a) => a === value);
          if (next) onAlignment(next);
        }}
        options={ALIGNMENTS.map((a) => ({
          value: a,
          label: alignmentLabel(a),
          description: ALIGNMENT_NOTES[a] ?? alignmentDescription(a),
        }))}
      />
      {showErrors && alignment === null && <p className={styles.fieldError}>Choose an alignment.</p>}
    </fieldset>
  );
}

export interface LanguageChoiceProps {
  /** The class, whose entry has the languages that every member of it speaks. */
  detail: ClassDetail | null;
  /** How many extra languages the character can have. */
  extraLanguages: number;
  /** The languages to choose from. */
  choosable: readonly Pick<Language, 'id' | 'name'>[];
  languages: readonly string[];
  onLanguages: (ids: string[]) => void;
}

/** The languages that a character speaks, and the choice of the extra ones. */
export function LanguageChoice({
  detail,
  extraLanguages,
  choosable,
  languages,
  onLanguages,
}: LanguageChoiceProps) {
  const native = detail?.languages ?? [];
  const className = detail ? classInSentence(classLabel(detail.id)) : 'character';
  return (
    <section className={styles.fieldset} aria-labelledby="wizard-languages">
      <div className={styles.rowBetween}>
        <h3 id="wizard-languages" className={styles.subTitle}>
          Languages
        </h3>
        {extraLanguages > 0 && (
          <Badge
            id="wizard-languages-count"
            tone={languages.length === extraLanguages ? 'success' : 'neutral'}
          >
            {languages.length} of {extraLanguages} chosen
          </Badge>
        )}
      </div>
      <p className={styles.prose}>
        {capitalizeFirst(withArticle(className))} speaks{' '}
        {joinList([
          ...(native.length > 0 ? native.map((id) => languageLabel(id)) : ['Common']),
          'the alignment tongue',
        ])}
        .
      </p>
      {extraLanguages > 0 && (
        <>
          <p id="wizard-extra-languages" className={styles.muted}>
            Extra languages
          </p>
          <div
            className={styles.languageGrid}
            role="group"
            aria-labelledby="wizard-extra-languages"
            aria-describedby="wizard-languages-count"
          >
            {choosable.map((language) => {
              const checked = languages.includes(language.id);
              return (
                <Checkbox
                  key={language.id}
                  label={language.name}
                  checked={checked}
                  disabled={!checked && languages.length >= extraLanguages}
                  onCheckedChange={(next) =>
                    onLanguages(
                      next ? [...languages, language.id] : languages.filter((id) => id !== language.id),
                    )
                  }
                />
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

export interface FirstSpellsProps {
  /** How many spells the book starts with. */
  bookSize: number;
  /** The spells to choose from, or `null` while they load. */
  offered: readonly FirstSpell[] | null;
  spells: readonly string[];
  onSpells: (ids: string[]) => void;
  /** Shows what is missing after the player tried to continue. */
  showErrors: boolean;
}

/** The choice of the first spells in a new caster's spell book. */
export function FirstSpells({ bookSize, offered, spells, onSpells, showErrors }: FirstSpellsProps) {
  return (
    <section className={styles.fieldset} aria-labelledby="wizard-spells">
      <div className={styles.rowBetween}>
        <h3 id="wizard-spells" className={styles.subTitle}>
          First {bookSize === 1 ? 'spell' : 'spells'}
        </h3>
        <Badge id="wizard-spells-count" tone={spells.length === bookSize ? 'success' : 'neutral'}>
          {spells.length} of {bookSize} chosen
        </Badge>
      </div>
      {showErrors && spells.length !== bookSize && (
        <p className={styles.fieldError}>Choose {bookSize === 1 ? 'a spell' : `${bookSize} spells`}.</p>
      )}
      {offered === null ? (
        <Skeleton lines={4} />
      ) : (
        <div
          className={styles.spellChoices}
          role="group"
          aria-labelledby="wizard-spells"
          aria-describedby="wizard-spells-count"
        >
          {offered.map((spell) => {
            const selected = spells.includes(spell.id);
            return (
              <SpellCard
                key={spell.id}
                spell={spell}
                selected={selected}
                disabled={bookSize > 1 && spells.length >= bookSize}
                onToggle={() =>
                  onSpells(
                    selected
                      ? spells.filter((id) => id !== spell.id)
                      : bookSize === 1
                        ? [spell.id]
                        : [...spells, spell.id],
                  )
                }
              />
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Step 4: the alignment, extra languages, and an arcane caster's first spell. */
export function IdentityStep({
  alignment,
  onAlignment,
  detail,
  extraLanguages,
  languages,
  onLanguages,
  languageCatalog,
  magic,
  bookSize,
  spells,
  onSpells,
  spellCatalog,
  showErrors,
}: IdentityStepProps) {
  const native = detail?.languages ?? [];
  return (
    <div className={styles.identityGrid}>
      <div className={styles.identityColumn}>
        <AlignmentChoice alignment={alignment} onAlignment={onAlignment} showErrors={showErrors} />
      </div>
      <div className={styles.identityColumn}>
        <LanguageChoice
          detail={detail}
          extraLanguages={extraLanguages}
          choosable={(languageCatalog ?? []).filter((l) => l.choosable && !native.includes(l.id))}
          languages={languages}
          onLanguages={onLanguages}
        />
        {magic?.kind === 'arcane' && (
          <FirstSpells
            bookSize={bookSize}
            offered={spellCatalog?.filter((s) => s.spell_list === magic.spellList && s.level === 1) ?? null}
            spells={spells}
            onSpells={onSpells}
            showErrors={showErrors}
          />
        )}
      </div>
    </div>
  );
}
