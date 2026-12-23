/**
 * The parts of a character sheet that every sheet shares: the party member's sheet at the table and a stored
 * character's sheet in the lobby. Each part draws bxapi's numbers and computes nothing.
 */
import {
  abilityLabel,
  alignmentLabel,
  conditionDescription,
  conditionLabel,
  formatFeet,
  languageLabel,
  saveLabel,
} from '@bxvtt/shared/text';
import type { ReactNode } from 'react';
import { tokenClass, useClassCatalog } from '@/app';
import {
  AcShield,
  Badge,
  ConditionChip,
  HpBar,
  ProgressBar,
  StatBox,
  Tooltip,
  TokenPortrait,
  formatModifier,
  type ConditionTone,
} from '@/ui';
import { isOverloaded } from '../town/overload';
import type { SheetModel } from './model';
import { RuleLink } from './RuleLink';
import styles from './sheet.module.css';

const ABILITY_ORDER = ['str', 'int', 'wis', 'dex', 'con', 'cha'] as const;

/** The prime requisites the class catalog lists for a class. */
export function usePrimeRequisites(classId: string): readonly string[] {
  const classes = useClassCatalog();
  return classes.data?.find((entry) => entry.id === classId)?.prime_requisites ?? [];
}

/** The `StatBox` modifier for each ability, from the modifiers bxapi reports. */
function headline(model: SheetModel, ability: string): number | undefined {
  switch (ability) {
    case 'str':
      return model.modifiers?.melee;
    case 'wis':
      return model.modifiers?.magicSave;
    case 'dex':
      return model.modifiers?.missile;
    case 'con':
      return model.modifiers?.hitPoints;
    case 'cha':
      return model.modifiers?.reactions;
    default:
      return undefined;
  }
}

export interface SheetHeaderProps {
  model: SheetModel;
  /** The ring color of the character's token. */
  color?: string;
  /** The token to draw in place of a stored character's, such as a party member's `PersonToken` at 64 px. */
  token?: ReactNode;
  /** Who gives the character's orders, shown under the class line. */
  controller?: ReactNode;
  /** Controls at the trailing edge. */
  actions?: ReactNode;
  /** Whether to show the "New level" badge after the class line. */
  newLevel?: boolean;
}

/** The name at the top of a sheet. It takes focus when a control on the sheet goes with what it did. */
export function SheetName({ name }: { name: string }) {
  return (
    <p className={styles.name} data-sheet-name="" tabIndex={-1}>
      {name}
    </p>
  );
}

/** The sheet's heading: token, name, class and level, alignment, and who plays the character. */
export function SheetHeader({
  model,
  color,
  token,
  controller,
  actions,
  newLevel = false,
}: SheetHeaderProps) {
  const down = model.currentHp <= 0;
  const dead = model.conditions.includes('dead');
  return (
    <header className={styles.header}>
      {token ?? (
        <TokenPortrait
          name={model.name}
          characterClass={tokenClass(model.classId)}
          color={color}
          size={64}
          state={dead ? 'dead' : down ? 'unconscious' : 'normal'}
          decorative
        />
      )}
      <div className={styles.headerText}>
        <SheetName name={model.name} />
        <p className={styles.classLine}>
          {model.level > 0 && `Level ${model.level} `}
          <RuleLink entry={{ kind: 'classes', id: model.classId }}>{model.className}</RuleLink>
          {[model.title, alignmentLabel(model.alignment)]
            .filter((part): part is string => Boolean(part))
            .map((part) => `, ${part}`)
            .join('')}
          {newLevel && (
            <>
              {' '}
              <Badge tone="gold">New level</Badge>
            </>
          )}
        </p>
        {controller && <div className={styles.controller}>{controller}</div>}
      </div>
      {actions && <div className={styles.headerActions}>{actions}</div>}
    </header>
  );
}

/** Hit points, armour class, THAC0, attack bonus, and movement, in one row. */
export function VitalsRow({ model, hideHp = false }: { model: SheetModel; hideHp?: boolean }) {
  // A living member whose rate is 0 carries too much to move, which the engine's `exploration_rate` documents.
  const overloaded =
    model.movementFeet !== null &&
    isOverloaded({ movement_rate_feet: model.movementFeet, conditions: model.conditions });
  return (
    <div className={styles.vitals}>
      {!hideHp && (
        <div className={styles.hpBlock}>
          <span className={styles.vitalLabel}>Hit points</span>
          <HpBar current={model.currentHp} max={model.maxHp} />
        </div>
      )}
      {model.armourClass !== null && (
        <div className={styles.vital}>
          <AcShield value={model.armourClass} size="lg" />
          <span className={styles.vitalNote}>
            Ascending <span className={styles.num}>{model.armourClassAscending}</span>
          </span>
        </div>
      )}
      {model.thac0 !== null && (
        <Vital
          label="THAC0"
          value={String(model.thac0)}
          hint="Roll this number or higher on a d20 to hit armour class 0"
        />
      )}
      {model.attackBonus !== null && (
        <Vital
          label="Attack bonus"
          value={formatModifier(model.attackBonus)}
          hint="Add this bonus to an attack roll against ascending armour class"
        />
      )}
      {model.movementFeet !== null && (
        <Vital
          label="Movement"
          value={`${model.movementFeet}′`}
          hint={
            overloaded
              ? 'Carries too much to move.'
              : `Move ${formatFeet(model.movementFeet)} a turn while exploring${
                  model.encounterFeet !== null
                    ? `, and ${formatFeet(model.encounterFeet)} a round in an encounter`
                    : ''
                }`
          }
          note={
            overloaded
              ? 'Overloaded'
              : model.encounterFeet !== null
                ? `${model.encounterFeet}′ a round`
                : undefined
          }
        />
      )}
    </div>
  );
}

function Vital({ label, value, hint, note }: { label: string; value: string; hint: string; note?: string }) {
  return (
    <Tooltip content={hint} describe={false}>
      <div
        className={styles.vital}
        tabIndex={0}
        role="group"
        aria-label={`${label} ${value}. ${hint.replace(/\.$/, '')}.`}
      >
        <span className={styles.vitalValue} aria-hidden="true">
          {value}
        </span>
        <span className={styles.vitalLabel} aria-hidden="true">
          {label}
        </span>
        {note && (
          <span className={styles.vitalNote} aria-hidden="true">
            {note}
          </span>
        )}
      </div>
    </Tooltip>
  );
}

/** How much of each award a character earns, or `null` for all of it. */
function awardText(sharePct: number): string | null {
  if (sharePct >= 100) return null;
  if (sharePct === 0) return 'Earns none';
  return sharePct === 50 ? 'Earns half' : `Earns ${sharePct}%`;
}

/**
 * Experience points with progress to the next level.
 *
 * @param model - The sheet.
 * @param sharePct - How much of each award the character earns, as a percentage. A retainer earns less than all of it.
 */
export function XpProgress({ model, sharePct = 100 }: { model: SheetModel; sharePct?: number }) {
  const award = awardText(sharePct);
  const next = model.xpNextLevel;
  return (
    <div className={styles.xp}>
      <div className={styles.xpText}>
        <span className={styles.vitalLabel}>Experience</span>
        <span className={styles.num}>
          {model.xp.toLocaleString('en-US')}
          {typeof next === 'number' && (
            <span className={styles.muted}>
              {' '}
              of {next.toLocaleString('en-US')} for level {model.level + 1}
            </span>
          )}
          {next === null && model.level > 0 && <span className={styles.muted}> (highest level)</span>}
        </span>
        {model.xpModifierPct !== null && model.xpModifierPct !== 0 && (
          <span className={styles.muted}>{formatModifier(model.xpModifierPct)}% to experience earned</span>
        )}
        {award !== null && <span className={styles.muted}>{award}</span>}
      </div>
      {typeof next === 'number' && next > 0 && (
        <ProgressBar
          value={Math.min(model.xp, next)}
          max={next}
          label="Progress to the next level"
          tone="gold"
          size="sm"
        />
      )}
    </div>
  );
}

/** The six ability scores, each with the modifier bxapi reports for it. */
export function AbilityScores({ model }: { model: SheetModel }) {
  const primes = usePrimeRequisites(model.classId);
  return (
    <section className={styles.section} aria-labelledby="sheet-abilities">
      <h3 id="sheet-abilities" className={styles.sectionTitle}>
        Ability scores
      </h3>
      <div className={styles.abilities}>
        {ABILITY_ORDER.map((ability) => (
          <StatBox
            key={ability}
            abbreviation={abilityLabel(ability, 'short')}
            name={abilityLabel(ability)}
            score={model.scores[ability] ?? 0}
            modifier={headline(model, ability)}
            prime={primes.includes(ability)}
          />
        ))}
      </div>
      {model.effectiveStrength !== null && (
        <p className={styles.note}>
          Equipped gear sets this character&apos;s Strength to {model.effectiveStrength} for melee attacks and
          forcing doors.
        </p>
      )}
    </section>
  );
}

/** What the ability scores do, as bxapi reports each modifier. */
export function ScoreModifiers({ model }: { model: SheetModel }) {
  const m = model.modifiers;
  if (m === null) return null;
  const lines: Array<[string, string]> = [
    ['Melee attacks and damage', formatModifier(m.melee)],
    ['Open stuck doors', `${m.openDoors} in 6`],
    ['Missile attacks', formatModifier(m.missile)],
    ['Initiative', formatModifier(m.initiative)],
    ['Hit points per hit die', formatModifier(m.hitPoints)],
    ['Saving throws against magic', formatModifier(m.magicSave)],
    ['Reactions', formatModifier(m.reactions)],
  ];
  return (
    <section className={styles.section} aria-labelledby="sheet-modifiers">
      <h3 id="sheet-modifiers" className={styles.sectionTitle}>
        Modifiers
      </h3>
      <dl className={styles.modifierList}>
        {lines.map(([label, value]) => (
          <div key={label} className={styles.modifierRow}>
            <dt>{label}</dt>
            <dd className={styles.num}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The five saving throws. */
export function SavingThrows({ model }: { model: SheetModel }) {
  if (Object.keys(model.saves).length === 0) return null;
  const order = ['death', 'wands', 'paralysis', 'breath', 'spells'];
  const keys = [
    ...order.filter((k) => k in model.saves),
    ...Object.keys(model.saves).filter((k) => !order.includes(k)),
  ];
  return (
    <section className={styles.section} aria-labelledby="sheet-saves">
      <h3 id="sheet-saves" className={styles.sectionTitle}>
        Saving throws
      </h3>
      <dl className={styles.saves}>
        {keys.map((key) => (
          <div key={key} className={styles.saveRow}>
            <dt>{saveLabel(key)}</dt>
            <dd className={styles.saveValue}>{model.saves[key]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const THIEF_SKILLS: Record<string, { label: string; inSix?: boolean }> = {
  climb_sheer_surfaces: { label: 'Climb sheer surfaces' },
  find_remove_treasure_traps: { label: 'Find or remove treasure traps' },
  hear_noise: { label: 'Hear noise', inSix: true },
  hide_in_shadows: { label: 'Hide in shadows' },
  move_silently: { label: 'Move silently' },
  open_locks: { label: 'Open locks' },
  pick_pockets: { label: 'Pick pockets' },
};

/** A thief's skills, when the character has any. */
export function ThiefSkills({ skills }: { skills: Record<string, number> }) {
  const entries = Object.entries(skills);
  if (entries.length === 0) return null;
  return (
    <section className={styles.section} aria-labelledby="sheet-thief">
      <h3 id="sheet-thief" className={styles.sectionTitle}>
        Thief skills
      </h3>
      <dl className={styles.modifierList}>
        {entries.map(([key, value]) => {
          const info = THIEF_SKILLS[key];
          const label = info?.label ?? key.replaceAll('_', ' ');
          return (
            <div key={key} className={styles.modifierRow}>
              <dt>{label.charAt(0).toUpperCase() + label.slice(1)}</dt>
              <dd className={styles.num}>{info?.inSix ? `${value} in 6` : `${value}%`}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

const HARMFUL = new Set([
  'dead',
  'unconscious',
  'paralysed',
  'paralyzed',
  'petrified',
  'poisoned',
  'diseased',
  'blind',
  'held',
  'afraid',
  'feebleminded',
  'confused',
  'weakened',
  'asleep',
  'charmed',
  'cursed',
  'fatigued',
  'exhausted',
]);

/** The tone a condition chip takes. */
export function conditionTone(condition: string): ConditionTone {
  if (HARMFUL.has(condition)) return 'harm';
  if (condition === 'invisible' || condition === 'turned') return 'magic';
  return 'neutral';
}

/** The temple's service that ends a condition, by the condition. */
const CURES: Readonly<Record<string, string>> = { diseased: 'cure_disease' };

/** The conditions on the character, or a calm line when there are none. */
export function Conditions({
  conditions,
  compact = false,
  temple,
}: {
  conditions: readonly string[];
  compact?: boolean;
  /** The services the town's temple sells, by ID, for a character in a game with no referee. */
  temple?: Readonly<Record<string, unknown>>;
}) {
  if (conditions.length === 0) {
    return compact ? null : <p className={styles.muted}>No conditions.</p>;
  }
  return (
    <ul className={styles.chips} aria-label="Conditions">
      {conditions.map((condition) => (
        <li
          key={condition}
          title={
            temple !== undefined && (CURES[condition] ?? '') in temple
              ? 'The temple can cure this.'
              : conditionDescription(condition)
          }
        >
          <ConditionChip label={conditionLabel(condition)} tone={conditionTone(condition)} />
        </li>
      ))}
    </ul>
  );
}

/** The languages the character speaks. */
export function Languages({ languages }: { languages: readonly string[] }) {
  return (
    <section className={styles.section} aria-labelledby="sheet-languages">
      <h3 id="sheet-languages" className={styles.sectionTitle}>
        Languages
      </h3>
      <p className={styles.prose}>
        {languages.length === 0 ? 'None' : languages.map((id) => languageLabel(id)).join(', ')}
      </p>
    </section>
  );
}
