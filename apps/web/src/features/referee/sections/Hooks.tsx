/**
 * The adventure's hooks on Now in town. They stay with the referee, who gives one to the players by adding it to the
 * party's journal, in the referee's own words if they like and with a speaker if the hook has one. The entry's
 * command carries the hook's {@link hookSource}, and the server lists the hooks whose entries bxapi accepted in the
 * referee state's `hooks_in_journal`.
 */
import { hookSource } from '@bxvtt/shared/protocol';
import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { GameCommand } from '@/app';
import { Badge, Button, Dialog, Field, Prose, SectionLabel, Textarea, TextInput } from '@/ui';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import { useCommandReason } from '../useCommandReason';
import styles from './sections.module.css';

/**
 * The hooks, each with "Add to journal", or "In journal" once the hook is there. A list with no text shows nothing.
 *
 * @param hooks - The adventure's hooks.
 * @param inJournal - The positions in `hooks` of the hooks in the journal, from the referee state.
 */
export function Hooks({ hooks, inJournal }: { hooks: readonly string[]; inJournal: readonly number[] }) {
  const shown = hooks.flatMap((text, index) => (text.trim() === '' ? [] : [{ text, index }]));
  if (shown.length === 0) return null;
  return (
    <section aria-label="Hooks" className={styles.hooks}>
      <SectionLabel level={3}>Hooks</SectionLabel>
      <ul className={styles.hookList}>
        {shown.map(({ text, index }) => (
          <HookItem key={index} text={text} index={index} inJournal={inJournal.includes(index)} />
        ))}
      </ul>
    </section>
  );
}

function HookItem({ text, index, inJournal }: { text: string; index: number; inJournal: boolean }) {
  const textId = useId();
  const item = useRef<HTMLLIElement>(null);
  return (
    // Focus lands on the item when the hook's button leaves for the badge, so the item takes focus from script only.
    <li ref={item} tabIndex={-1} className={styles.hook}>
      <div id={textId}>
        <Prose text={text} variant="dock" voice="notes" />
      </div>
      <HookActions text={text} index={index} inJournal={inJournal} textId={textId} returnFocus={item} />
    </li>
  );
}

/**
 * One hook's "Add to journal" button, or its "In journal" badge once the hook is there, with the dialog that the
 * button opens. The adventure module's overview uses it too, beside the hook's text.
 *
 * @param text - The hook as the adventure writes it, which fills the entry.
 * @param index - The hook's position in the adventure's `hooks`, including hooks with no text, which names the hook
 * in the journal command's source.
 * @param inJournal - Whether the hook is in the journal, from the referee state.
 * @param textId - The id of the element that holds the hook's text, which describes the button.
 * @param returnFocus - The element that takes focus when the dialog closes and when the button leaves for the badge.
 */
export function HookActions({
  text,
  index,
  inJournal,
  textId,
  returnFocus,
}: {
  text: string;
  index: number;
  inJournal: boolean;
  textId: string;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const [open, setOpen] = useState(false);
  // Each opening starts a fresh form, filled with the hook as the adventure writes it.
  const [opening, setOpening] = useState(0);
  return (
    <>
      <div className={styles.hookActions}>
        {inJournal ? (
          <Badge tone="success">In journal</Badge>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            icon="journal"
            aria-describedby={textId}
            onClick={() => {
              setOpening((count) => count + 1);
              setOpen(true);
            }}
          >
            Add to journal
          </Button>
        )}
      </div>
      <JournalDialog
        key={opening}
        open={open}
        onOpenChange={setOpen}
        hook={text}
        index={index}
        returnFocus={returnFocus}
      />
    </>
  );
}

/**
 * "Add a journal entry", filled with the hook. The referee can reword the entry and name who speaks it, and the
 * entry goes to the journal only when the referee confirms it. It sends `add_journal_entry` through the same command
 * hook as the Act tab's journal form, and shows a refusal the same way.
 */
function JournalDialog({
  open,
  onOpenChange,
  hook,
  index,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hook: string;
  index: number;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const formId = useId();
  const [text, setText] = useState(hook.trim());
  const [speaker, setSpeaker] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const { run, busy, outcome, clear } = useRefereeCommand();
  const { available, reason } = useCommandReason('add_journal_entry');
  const entry = text.trim();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (entry === '') {
      setShowErrors(true);
      return;
    }
    const command: GameCommand = {
      command_type: 'add_journal_entry',
      text: entry,
      source: hookSource(index),
    };
    // bxapi refuses an empty speaker, and an empty field means the entry has none.
    if (speaker.trim() !== '') command.speaker = speaker.trim();
    // The command's response carries the referee state with this hook in `hooks_in_journal`, so the badge shows
    // as the dialog closes.
    if (await run(command)) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add a journal entry"
      size="md"
      initialFocus={{ selector: 'textarea' }}
      returnFocus={returnFocus}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={busy}
            disabled={!available}
            disabledReason={reason}
          >
            Add to journal
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.journalForm} onSubmit={submit} noValidate>
        <Field label="Entry" error={showErrors && entry === '' ? 'Enter a value.' : undefined}>
          <Textarea
            value={text}
            autoGrow
            onChange={(event) => {
              setText(event.target.value);
              if (outcome) clear();
            }}
          />
        </Field>
        <Field label="From" hint="Name the speaker or source to show above the entry, or leave this blank.">
          <TextInput
            value={speaker}
            onChange={(event) => {
              setSpeaker(event.target.value);
              if (outcome) clear();
            }}
          />
        </Field>
        <CommandOutcome outcome={outcome} onDismiss={clear} />
      </form>
    </Dialog>
  );
}
