import type { Ruleset, TableSettings } from '@bxvtt/shared/protocol';
import { Fragment, type ReactNode } from 'react';
import { useCaller, useGame, useTableDetail } from '@/app';
import { LinkButton, Popover, SectionLabel } from '@/ui';
import {
  GAME_PLAY_FIELDS,
  GRID_RULE_KEYS,
  RULES_FOR_PLAY,
  autoResolveHint,
  playRuleDescription,
  playRuleHint,
  type PlayRule,
  type PlayRuleGroup,
  type SelectPlayRule,
} from './rules';
import { useStartingRulesets } from './startingRulesets';
import styles from './lobby.module.css';

/** How many rerolls a character gets, as the summary says it. */
function rerollsText(rerolls: TableSettings['ability_score_rerolls']): string {
  if (rerolls === null) return 'Unlimited';
  if (rerolls === 0) return 'None';
  return `${rerolls} per character`;
}

/** How a first-level character gets hit points, as the summary says it. */
function hitPointsText(ruleset: Ruleset): string {
  if (ruleset.max_hp_at_first_level) return 'Maximum';
  return ruleset.hp_reroll_at_first_level ? 'Roll, and reroll a 1 or 2' : 'Roll the hit die';
}

/** A row of the summary: the label and its value. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.summaryRow}>
      <dt className={styles.summaryLabel}>{label}</dt>
      <dd className={styles.summaryValue}>{children}</dd>
    </div>
  );
}

/** Why a rule doesn't apply, under its value, or nothing when it applies. */
function RuleHint({ hint }: { hint: string | null }) {
  return hint === null ? null : <span className={styles.summaryHint}>{hint}</span>;
}

/** A rule's name in a list of the rules that are on, with the value of a rule that isn't a switch. */
function ruleInSummary(rule: PlayRule, ruleset: Ruleset): string {
  if (rule.kind === 'boolean') return rule.label;
  if (rule.kind === 'number') return `${rule.label}: ${ruleset[rule.key]}%`;
  return `${rule.label}: ${chosenOption(rule, ruleset)?.label ?? ''}`;
}

function chosenOption(rule: SelectPlayRule, ruleset: Ruleset) {
  return rule.options.find((option) => option.value === ruleset[rule.key]);
}

/**
 * The rules of play in one group that are on, each name opening its description, or "None". The rules for the grid
 * have their own rows, so the house rules leave them out. The rules for retainers and companions have no row of their
 * own, so their group lists the ones with a value too.
 */
function RulesOn({ ruleset, group, inGame }: { ruleset: Ruleset; group: PlayRuleGroup; inGame: boolean }) {
  const between = useTableDetail()?.phase === 'between';
  const on = RULES_FOR_PLAY.filter(
    (rule) =>
      rule.group === group &&
      !(between && rule.key === 'deprivation_penalties') &&
      (rule.kind === 'boolean' ? ruleset[rule.key] : group === 'retainers') &&
      !GRID_RULE_KEYS.includes(rule.key) &&
      (!inGame || GAME_PLAY_FIELDS.includes(rule.key)),
  );
  const starting = useStartingRulesets();
  const standard = starting.items?.find((item) => item.id === 'standard');
  if (on.length === 0) return <>None</>;
  return (
    <>
      {on.map((rule, index) => (
        <Fragment key={rule.key}>
          {/* The comma stays with the name before it when the list wraps. */}
          <span className={styles.summaryRule}>
            <Popover
              title={rule.label}
              trigger={<LinkButton tone="inline">{ruleInSummary(rule, ruleset)}</LinkButton>}
              align="start"
            >
              <p className={styles.summaryRuleText}>
                {(rule.kind === 'select' ? chosenOption(rule, ruleset)?.description : undefined) ??
                  playRuleDescription(rule, standard)}
              </p>
            </Popover>
            {index < on.length - 1 && ','}
          </span>
          {index < on.length - 1 && ' '}
        </Fragment>
      ))}
    </>
  );
}

/**
 * A read-only summary of the table's settings in the game's terms, in the three groups of the settings dialog.
 * Every member can read it, and it has no control that changes a setting. During play, the rules of play are the
 * ones the game started with, from the game state, and the other two groups are the table's settings now. In a game with
 * no referee, nothing about running the table can differ, so the summary leaves that group out.
 */
export function TableSettingsSummary() {
  const table = useTableDetail();
  const game = useGame();
  const caller = useCaller();
  if (table === null) return null;
  const { settings } = table;
  const inGame = table.kind === 'no_referee';
  // A game keeps the rules it started with, which can differ from the table's rules for the next game.
  const gameRuleset = table.phase !== 'lobby' ? (game?.ruleset ?? null) : null;
  const play = gameRuleset ?? settings.ruleset;
  const option = (key: 'encumbrance' | 'xp_award_timing' | 'combat_mode' | 'tactical_side_turns') => {
    const rule = RULES_FOR_PLAY.find((candidate) => candidate.kind === 'select' && candidate.key === key);
    return rule?.kind === 'select'
      ? (rule.options.find((candidate) => candidate.value === play[key])?.label ?? null)
      : null;
  };

  return (
    <div className={styles.summary}>
      {!inGame && (
        <section className={styles.summaryGroup} aria-label="Running the table">
          <SectionLabel>Running the table</SectionLabel>
          <dl className={styles.summaryList}>
            <Row label="Who moves the party">
              {settings.party_control === 'caller' ? 'The caller' : 'Anyone with a character'}
            </Row>
            <Row label="Caller">{caller.isMe ? 'You' : (caller.member?.name ?? 'No caller')}</Row>
            <Row label="Resolve rounds automatically">
              {settings.auto_resolve ? 'On' : 'Off'}
              <RuleHint hint={autoResolveHint(play)} />
            </Row>
            <Row label="Save automatically">{settings.autosave ? 'On' : 'Off'}</Row>
          </dl>
        </section>
      )}
      <section className={styles.summaryGroup} aria-label="Creating characters">
        <SectionLabel>Creating characters</SectionLabel>
        <dl className={styles.summaryList}>
          <Row label="Ability scores">
            {settings.ruleset.ability_score_method === '4d6_drop_lowest'
              ? 'Roll 4d6, drop the lowest'
              : 'Roll 3d6'}
          </Row>
          <Row label="Ability score rerolls">{rerollsText(settings.ability_score_rerolls)}</Row>
          <Row label="First-level hit points">{hitPointsText(settings.ruleset)}</Row>
          <Row label="Sub-par characters">
            {settings.sub_par_restart ? 'Can start over' : 'Keep the character'}
          </Row>
        </dl>
      </section>
      <section className={styles.summaryGroup} aria-label="Rules of play">
        <div className={styles.summaryHead}>
          <SectionLabel>Rules of play</SectionLabel>
          {gameRuleset !== null && !inGame && (
            <p className={styles.note}>The rules this game started with.</p>
          )}
        </div>
        <dl className={styles.summaryList}>
          {table.phase === 'between' && table.campaign?.map && (
            <Row label="Map">{table.campaign.map.chart.name}</Row>
          )}
          <Row label="Encumbrance">{option('encumbrance')}</Row>
          <Row label="Experience awards">{option('xp_award_timing')}</Row>
          {table.phase === 'between' && (
            <Row label="Hunger and thirst">{play.deprivation_penalties ? 'On' : 'Off'}</Row>
          )}
          <Row label="Battles">{option('combat_mode')}</Row>
          <Row label="Turns on the grid">
            {option('tactical_side_turns')}
            <RuleHint hint={playRuleHint('tactical_side_turns', play)} />
          </Row>
          <Row label="Back-stab in melee">{play.back_stab_engaged_foe ? 'On' : 'Off'}</Row>
          <Row label="Optional rules">
            <RulesOn ruleset={play} group="optional" inGame={inGame} />
          </Row>
          <Row label="Retainers and companions">
            <RulesOn ruleset={play} group="retainers" inGame={inGame} />
          </Row>
          <Row label="House rules">
            <RulesOn ruleset={play} group="house" inGame={inGame} />
          </Row>
        </dl>
      </section>
    </div>
  );
}
