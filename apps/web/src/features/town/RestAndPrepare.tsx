/** Rest, and spell preparation through the character sheet. */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { restKindLabel } from '@bxvtt/shared/text';
import { useCallback, useMemo } from 'react';
import {
  PersonToken,
  levelClassLine,
  useCommandSchema,
  useParty,
  useSendCommand,
  useTableUi,
  useTextContext,
} from '@/app';
import { outcomeText } from '@/features/explore';
import { Banner, Button, Icon, Panel, type IconName } from '@/ui';
import { usePartyAccess, usePlaceTitle, useTellOutcome } from './hooks';
import { PlaceHeader } from './parts';
import { readFields } from './schemaForm';
import { useTownUi } from './townUi';
import styles from './RestAndPrepare.module.css';

export const REST_ICONS: Record<string, IconName> = { turn: 'hourglass', night: 'moon', day: 'sun' };
/** What each rest is for, in town. No bxapi field states a rest's length, so the panel doesn't either. */
const REST_PURPOSE: Record<string, string> = {
  night: 'Spell casters can prepare spells.',
  day: 'Spell casters can prepare spells. The party recovers hit points.',
};

/** What came of a rest or a preparation. `message` is the reason it failed, or `null` when a notice already says it. */
export type StepResult = { ok: true } | { ok: false; message: string | null };

/** What came of a rest. `outcome` is what the rest did, for a screen that doesn't show the story. */
type RestResult = { ok: true; outcome: string | null } | { ok: false; message: string | null };

/**
 * Sends `rest` and records why it was refused for the rest page.
 *
 * @returns `rest(kind)`, which says what came of it, and whether a command is in flight.
 */
export function useRest(): { rest: (kind: string) => Promise<RestResult>; pending: boolean } {
  const { send, pending } = useSendCommand();
  const ctx = useTextContext();
  const setError = useTownUi((s) => s.setRestError);
  const rest = useCallback(
    async (kind: string): Promise<RestResult> => {
      const result = await send({ command_type: 'rest', kind }, { display: 'inline' });
      if (result.status === 'accepted') {
        setError(null);
        const { events, messages, game } = result.result;
        // The clock after the rest, so the text says when it ended, as the story does.
        const after = { ...ctx, entryRounds: game.view.clock_rounds };
        return { ok: true, outcome: outcomeText(events, messages, after, false) };
      }
      if (result.status === 'conflict') return { ok: false, message: null };
      setError(result.message);
      return { ok: false, message: result.message };
    },
    [send, ctx, setError],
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

/** The kinds of rest that the game offers. */
export function useRestKinds(): readonly string[] {
  const schema = useCommandSchema('rest');
  return useMemo(() => {
    const options = schema.data
      ? readFields(schema.data.json_schema).find((f) => f.name === 'kind')?.options
      : null;
    return options && options.length > 0 ? options : ['turn', 'night', 'day'];
  }, [schema.data]);
}

/** What the button of a kind of rest says, such as "Rest for a night". */
export function restActionLabel(kind: string): string {
  return `Rest for ${restKindLabel(kind).toLowerCase()}`;
}

function RestPanel() {
  const access = usePartyAccess('rest');
  const kinds = useRestKinds();
  const { rest, pending } = useRest();
  const error = useTownUi((s) => s.restError);
  const tell = useTellOutcome();
  const run = async (kind: string) => {
    const result = await rest(kind);
    if (result.ok) tell(result.outcome);
  };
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
              {REST_PURPOSE[kind] !== undefined && <p className={styles.restDetail}>{REST_PURPOSE[kind]}</p>}
            </div>
            <Button
              variant="secondary"
              loading={pending}
              disabled={!access.allowed}
              disabledReason={access.explanation}
              aria-label={restActionLabel(kind)}
              onClick={() => void run(kind)}
            >
              Rest
            </Button>
          </div>
        ))}
      </div>
      {error !== null && <Banner tone="warning">{error}</Banner>}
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

/** Rest, and the way to each member's sheet. */
export function RestAndPrepare() {
  const title = usePlaceTitle('rest');
  return (
    <div className={styles.wrap}>
      <PlaceHeader icon="rest" title={title} />
      <div className={styles.page}>
        <RestPanel />
        <SheetPanel />
      </div>
    </div>
  );
}
