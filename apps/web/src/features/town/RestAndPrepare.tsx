/** Rest, spell preparation through the character sheet, and a generic form for any other town command. */
import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import {
  clockStartHour,
  describeEvents,
  formatElapsed,
  formatGameClock,
  restKindDescription,
  restKindLabel,
} from '@bxvtt/shared/text';
import { useCallback, useMemo } from 'react';
import {
  PersonToken,
  levelClassLine,
  useCommandSchema,
  useLegalCommands,
  useParty,
  usePlayerView,
  useSendCommand,
  useTableUi,
  useTextContext,
} from '@/app';
import { Accordion, Banner, Button, Icon, Panel, type IconName } from '@/ui';
import { commandInfo, count } from '@bxvtt/shared/text';
import { CommandForm } from './CommandForm';
import { usePartyAccess, usePlaceTitle } from './hooks';
import { PlaceHeader } from './parts';
import { readFields } from './schemaForm';
import { useTownUi } from './townUi';
import styles from './RestAndPrepare.module.css';

const REST_ICONS: Record<string, IconName> = { turn: 'hourglass', night: 'moon', day: 'sun' };
/**
 * What each rest is for, in town. No bxapi field states a rest's length, so the panel doesn't either, and the
 * report after a rest shows the game time that passed.
 */
const REST_PURPOSE: Record<string, string> = {
  turn: 'A short break.',
  night: 'Sleep, so casters can prepare spells.',
  day: 'Sleep, so casters can prepare spells, and recover hit points.',
};

/** The game time that passed and the hit points each member recovered, from the views before and after. */
export function describeChanges(before: PlayerView | null, after: PlayerView): string[] {
  const changes: string[] = [];
  if (before !== null && after.clock_rounds > before.clock_rounds) {
    const startHour = clockStartHour(after.hour, after.clock_rounds);
    // With no start hour, a reading is the time since the start, such as `8 hours in`, or `the start` (162).
    const at = (rounds: number) => {
      if (startHour !== null) return formatGameClock(rounds, { startHour });
      const elapsed = formatElapsed(rounds);
      return elapsed === null ? 'the start' : `${elapsed} in`;
    };
    changes.push(`Game time moved from ${at(before.clock_rounds)} to ${at(after.clock_rounds)}.`);
  }
  for (const member of after.party) {
    const was = before?.party.find((candidate) => candidate.id === member.id);
    if (was !== undefined && member.current_hp > was.current_hp) {
      changes.push(
        `${member.name} recovered ${count(member.current_hp - was.current_hp, 'hit point')} and has ${member.current_hp} of ${member.max_hp}.`,
      );
    }
  }
  return changes;
}

/**
 * Sends `rest` and records what happened for the rest page.
 *
 * @returns `rest(kind)`, and whether a command is in flight.
 */
export function useRest(): { rest: (kind: string) => Promise<void>; pending: boolean } {
  const { send, pending } = useSendCommand();
  const ctx = useTextContext();
  const before = usePlayerView();
  const setReport = useTownUi((s) => s.setRestReport);
  const rest = useCallback(
    async (kind: string) => {
      const result = await send({ command_type: 'rest', kind }, { display: 'inline' });
      if (result.status === 'accepted') {
        const lines = describeEvents(result.result.events, ctx, {
          messages: result.result.messages,
          only: 'player',
        }).map((line) => line.text);
        setReport({ kind, changes: describeChanges(before, result.result.game.view), lines, error: null });
      } else if (result.status === 'refused' || result.status === 'error' || result.status === 'skipped') {
        setReport({ kind, changes: [], lines: [], error: result.message });
      }
    },
    [send, ctx, setReport, before],
  );
  return { rest, pending };
}

/**
 * Whether a member has spells to prepare: a spell slot, a spell book, or a memorized spell. A 1st-level cleric has
 * spell levels with no slots yet, so their sheet has a Spells tab, but this page offers them no spells.
 */
function isCaster(member: MemberView): boolean {
  return (
    member.spell_slots.some((slots) => slots > 0) ||
    member.spell_book.length > 0 ||
    member.memorized_spells.length > 0
  );
}

/** ", 1 in spell book, none memorized" for a caster, and nothing for anyone else. */
function spellLine(member: MemberView): string {
  if (!isCaster(member)) return '';
  const book = member.spell_book.length > 0 ? `, ${member.spell_book.length} in spell book` : '';
  const memorized = member.memorized_spells.length;
  return `${book}, ${memorized === 0 ? 'none' : memorized} memorized`;
}

/** Commands this page has a control for elsewhere in town. */
const HANDLED = new Set([
  'rest',
  'enter_dungeon',
  'purchase_equipment',
  'sell_treasure',
  'purchase_healing',
  // The outfitter's cart and the character sheet's Inventory tab have the exchange.
  'exchange_coins',
  // Preparing, learning, and casting spells have proper controls on the character sheet.
  'prepare_spells',
  'learn_spell',
  'cast_spell',
  // The Retainers page looks for people, makes offers, pays, and dismisses.
  'seek_retainers',
  'offer_retainer',
  'settle_retainers',
  'dismiss_retainer',
  // The character sheet promotes a retainer, chooses a class, and hands a companion over.
  'promote_retainer',
  'choose_class',
  'take_control',
]);

function RestPanel() {
  const access = usePartyAccess('rest');
  const schema = useCommandSchema('rest');
  const { rest, pending } = useRest();
  const report = useTownUi((s) => s.restReport);
  const kinds = useMemo(() => {
    const options = schema.data
      ? readFields(schema.data.json_schema).find((f) => f.name === 'kind')?.options
      : null;
    return options && options.length > 0 ? options : ['turn', 'night', 'day'];
  }, [schema.data]);
  return (
    <Panel title="Rest">
      <div className={styles.restOptions}>
        {kinds.map((kind) => (
          <div key={kind} className={styles.restOption}>
            <span className={styles.restIcon}>
              <Icon name={REST_ICONS[kind] ?? 'rest'} size={20} />
            </span>
            <div className={styles.restText}>
              <h3 className={styles.restName}>{restKindLabel(kind)}</h3>
              <p className={styles.restDetail}>{REST_PURPOSE[kind] ?? restKindDescription(kind)}</p>
            </div>
            <Button
              variant="secondary"
              loading={pending}
              disabled={!access.allowed}
              disabledReason={access.explanation}
              onClick={() => void rest(kind)}
            >
              {`Rest for ${restKindLabel(kind).toLowerCase()}`}
            </Button>
          </div>
        ))}
      </div>
      {report !== null && report.error !== null && <Banner tone="warning">{report.error}</Banner>}
      {report !== null && report.error === null && (
        <div className={styles.report} role="status" aria-label="Rest summary">
          <h3 className={styles.reportTitle}>{`${restKindLabel(report.kind)} passed`}</h3>
          {report.changes.length + report.lines.length === 0 ? (
            <p className={styles.reportLine}>Nothing else changed.</p>
          ) : (
            <ul className={styles.reportLines}>
              {[...report.changes, ...report.lines].map((line, index) => (
                <li key={`${index}-${line}`} className={styles.reportLine}>
                  {line}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}

function SheetPanel() {
  const party = useParty();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  return (
    <Panel title="Spells and gear">
      <ul className={styles.members}>
        {party.map((member) => {
          const caster = isCaster(member);
          return (
            <li key={member.id} className={styles.member}>
              <PersonToken id={member.id} size={32} />
              <div className={styles.memberText}>
                <span className={styles.memberName}>{member.name}</span>
                <span className={styles.memberMeta}>
                  {levelClassLine(member)}
                  {spellLine(member)}
                </span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon="book"
                aria-label={`${caster ? 'Open spells' : 'Open sheet'} for ${member.name}`}
                onClick={() => (caster ? openSheet(member.id, 'spells') : openSheet(member.id))}
              >
                {caster ? 'Open spells' : 'Open sheet'}
              </Button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function OtherPanel() {
  const commands = useLegalCommands();
  // Referee commands live in the Referee tab, so the panel lists play commands only.
  const others = commands.filter((command) => !HANDLED.has(command.command_type) && command.kind === 'play');
  if (others.length === 0) return null;
  return (
    <Panel title="Other town actions" meta={count(others.length, 'action')}>
      <Accordion
        type="single"
        items={others.map((command) => ({
          value: command.command_type,
          title: commandInfo(command.command_type).label,
          content: <CommandForm commandType={command.command_type} />,
        }))}
      />
    </Panel>
  );
}

/** Rest, the character sheet links, and the commands that have no custom control. */
export function RestAndPrepare() {
  const title = usePlaceTitle('rest');
  return (
    <div className={styles.wrap}>
      <PlaceHeader icon="rest" title={title} lead="Rest, then prepare spells from each caster's sheet." />
      <div className={styles.page}>
        <div className={styles.column}>
          <RestPanel />
          <SheetPanel />
        </div>
        <div className={styles.column}>
          <OtherPanel />
        </div>
      </div>
    </div>
  );
}
