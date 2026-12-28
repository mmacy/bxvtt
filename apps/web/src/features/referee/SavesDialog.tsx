import { LIMITS, type SaveEntry } from '@bxvtt/shared/protocol';
import { formatClockReading, joinList } from '@bxvtt/shared/text';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  displayStringProblem,
  getApi,
  useAlone,
  useApiAction,
  useFeed,
  useForgetWithGame,
  useGame,
  useIsReferee,
  useMembers,
  useNoReferee,
  useTableId,
  useTableSettings,
  useTableUi,
  useTableUser,
  type ProblemMessage,
} from '@/app';
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DropdownMenu,
  EmptyState,
  Field,
  FullMessage,
  Icon,
  IconButton,
  ModeBadge,
  Skeleton,
  TextInput,
  type GameMode,
  type MenuEntry,
} from '@/ui';
import { useCampaign } from '@/features/campaign/useCampaign';
import { NewGame, saveGroups } from '@/features/saves/visitSaves';
import { restoreCause, saveTitle, useRestore, whenText } from '@/features/saves';
import styles from './SavesDialog.module.css';

export interface SavesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const MODES: readonly GameMode[] = [
  'town',
  'exploring',
  'encounter',
  'battle',
  'tactical',
  'game_over',
  'victory',
  'traveling',
  'returning',
  'left',
];

function asMode(mode: string): GameMode | null {
  return (MODES as readonly string[]).includes(mode) ? (mode as GameMode) : null;
}

/** How many saves there are, and how many are autosaves: `5 saves (2 autosaves)`. */
export function saveCountText(total: number, autosaves: number): string {
  if (autosaves === total) return total === 1 ? '1 autosave' : `${total} autosaves`;
  const all = total === 1 ? '1 save' : `${total} saves`;
  if (autosaves === 0) return all;
  return `${all} (${autosaves === 1 ? '1 autosave' : `${autosaves} autosaves`})`;
}

/** A file name for an exported save document. */
export function exportFileName(save: SaveEntry): string {
  const base = saveTitle(save)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base || 'save'}.bxsave.json`;
}

/**
 * Saves data as a JSON file in the browser's downloads.
 *
 * @param name - The file name.
 * @param data - The data, which the file holds as indented JSON.
 */
export function downloadJson(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Loads the table's saves and reloads them when the feed reports a save or a restore. */
function useSaves(open: boolean) {
  const tableId = useTableId();
  const feed = useFeed();
  const [saves, setSaves] = useState<SaveEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const deleting = saves?.some((save) => save.restore === 'busy');
  useEffect(() => {
    if (!open || !deleting) return;
    const timer = setInterval(() => setNonce((n) => n + 1), 3000);
    return () => clearInterval(timer);
  }, [open, deleting]);
  const lastSaveNotice = useMemo(() => {
    for (let i = feed.length - 1; i >= 0; i -= 1) {
      const entry = feed[i];
      if (entry?.kind === 'system') return entry.seq;
    }
    return 0;
  }, [feed]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getApi()
      .listSaves(tableId)
      .then((list) => {
        if (cancelled) return;
        setSaves(list.items);
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't load saves");
      });
    return () => {
      cancelled = true;
    };
  }, [open, tableId, lastSaveNotice, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { saves, error, reload, setSaves };
}

function savedParty(save: SaveEntry, grouped = false) {
  return [grouped ? '' : save.adventure_name, joinList(save.party ?? [])].filter(Boolean).join(' · ');
}

function SaveRow({
  save,
  current,
  canManage,
  referee,
  restorable,
  blocked,
  restoring,
  author,
  onRestore,
  onDelete,
  onChanged,
}: {
  save: SaveEntry;
  current: boolean;
  canManage: boolean;
  referee: boolean;
  /** Whether this person may restore the save. */
  restorable: boolean;
  /** Why nobody can restore a save now, or `null`. */
  blocked: string | null;
  restoring: boolean;
  author: string | null;
  onRestore: (save: SaveEntry) => void;
  onDelete: (save: SaveEntry) => void;
  onChanged: (save: SaveEntry) => void;
}) {
  const tableId = useTableId();
  const { run, pending } = useApiAction();
  const [renaming, setRenaming] = useState(false);
  const [label, setLabel] = useState(save.label ?? '');
  const [labelError, setLabelError] = useState<string | null>(null);
  const campaign = useCampaign();
  const noReferee = useNoReferee();
  const mode = asMode(save.mode);

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    const text = label.trim();
    const problem = text === '' ? null : displayStringProblem(text, LIMITS.saveLabel);
    if (problem) return setLabelError(problem);
    const result = await run(() => getApi().renameSave(tableId, save.id, text === '' ? null : text), {
      errorTitle: "Couldn't rename the save",
    });
    if (result.ok) {
      onChanged(result.value);
      setRenaming(false);
      setLabelError(null);
    }
  };

  const exportSave = async () => {
    const result = await run(() => getApi().exportSave(tableId, save.id), {
      errorTitle: "Couldn't export the save",
    });
    if (result.ok) {
      downloadJson(exportFileName(save), result.value);
    }
  };

  const menu: MenuEntry[] = [];
  if (canManage) menu.push({ label: 'Rename', icon: 'edit', onSelect: () => setRenaming(true) });
  if (referee) menu.push({ label: 'Export save', icon: 'download', onSelect: () => void exportSave() });
  if (canManage) {
    menu.push(
      { type: 'separator' },
      { label: 'Delete', icon: 'trash', danger: true, onSelect: () => onDelete(save) },
    );
  }

  return (
    <li className={styles.entry} data-autosave={save.autosave || undefined}>
      <span className={styles.marker} aria-hidden="true">
        <Icon name={save.autosave ? 'clock' : 'save'} size={14} />
      </span>
      <div className={styles.body}>
        {renaming ? (
          <form className={styles.renameForm} onSubmit={rename}>
            <Field label="Save name" hideLabel error={labelError ?? undefined}>
              <TextInput
                size="sm"
                value={label}
                autoFocus
                maxLength={LIMITS.saveLabel}
                onChange={(e) => setLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setRenaming(false);
                  }
                }}
              />
            </Field>
            <Button type="submit" size="sm" variant="secondary" loading={pending}>
              Rename
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <div className={styles.titleRow}>
            <span className={styles.title}>{saveTitle(save)}</span>
            {save.autosave && <Badge tone="neutral">Autosave</Badge>}
            {save.restore === 'visit' && !campaign?.lasting && <Badge>Current visit</Badge>}
            {!current && (
              <Badge tone="neutral" appearance="outline">
                Earlier game
              </Badge>
            )}
          </div>
        )}
        {save.party && <span>{savedParty(save, campaign?.lasting)}</span>}
        {save.restore === 'apart' && <p>You can't go on from this save while the original party exists.</p>}
        <div className={styles.meta}>
          {mode && <ModeBadge mode={mode} />}
          <span className={styles.clock}>
            {formatClockReading(save.clock.rounds, { startHour: save.start_hour })}
          </span>
          <span className={styles.sep} aria-hidden="true">
            ·
          </span>
          <time dateTime={save.created_at}>{whenText(save.created_at)}</time>
          {author && <span>by {author}</span>}
        </div>
      </div>
      <div className={styles.actions}>
        {noReferee && campaign?.lasting && save.restore === 'new_game' ? (
          <NewGame save={save} number={campaign.game_number} />
        ) : (
          restorable && (
            <Button
              size="sm"
              variant="secondary"
              icon="undo"
              loading={restoring}
              disabled={blocked !== null}
              disabledReason={blocked ?? undefined}
              aria-label={`Restore ${saveTitle(save)}`}
              onClick={() => onRestore(save)}
            >
              Restore
            </Button>
          )
        )}
        {menu.length > 0 && (
          <DropdownMenu
            align="end"
            items={menu}
            trigger={
              <IconButton
                icon="more"
                label={`More actions for ${saveTitle(save)}`}
                size="sm"
                variant="ghost"
              />
            }
          />
        )}
      </div>
    </li>
  );
}

/**
 * The table's saves, newest first, as a timeline. Any member can make a named save, and rename or delete the
 * saves they made. A referee can restore, export, rename, and delete any save. In a game with no referee, any member can
 * restore a save. The shell opens it from the table menu.
 */
export function SavesDialog({ open, onOpenChange }: SavesDialogProps) {
  const tableId = useTableId();
  const game = useGame();
  const campaign = useCampaign();
  const lasting = campaign?.lasting === true;
  const referee = useIsReferee();
  const noReferee = useNoReferee();
  const alone = useAlone();
  const me = useTableUser();
  const members = useMembers();
  const settings = useTableSettings();
  const setSettingsOpen = useTableUi((s) => s.setSettingsOpen);
  const { saves, error, reload, setSaves } = useSaves(open);
  const { run, pending } = useApiAction();
  const [label, setLabel] = useState('');
  const [labelError, setLabelError] = useState<string | null>(null);
  // The name is for this game's moment, so it goes when a restored save takes the game's place.
  useForgetWithGame(() => {
    setLabel('');
    setLabelError(null);
  });
  const [deleting, setDeleting] = useState<SaveEntry | null>(null);
  const [filter, setFilter] = useState<'all' | 'named'>('all');
  // Why the last restore failed, shown above the list until the next attempt or until the dialog closes.
  const [restoreProblem, setRestoreProblem] = useState<ProblemMessage | null>(null);
  const { restore, blocked, sending, dialog } = useRestore({
    onDone: () => onOpenChange(false),
    onProblem: setRestoreProblem,
  });

  const names = useMemo(() => new Map(members.map((m) => [m.user_id, m.name])), [members]);
  // The server checks this again. In a game with no referee, nobody made an autosave, so anyone may change it, and the same
  // holds for the save of a person who left.
  const mayChange = ({ created_by: maker }: SaveEntry) =>
    referee || maker === me?.id || (noReferee && (maker === null || !names.has(maker)));
  const shown = (saves ?? []).filter((s) => filter === 'all' || !s.autosave);
  const autosaveCount = (saves ?? []).filter((s) => s.autosave).length;

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const text = label.trim();
    const problem = text === '' ? null : displayStringProblem(text, LIMITS.saveLabel);
    if (problem) return setLabelError(problem);
    setLabelError(null);
    const result = await run(() => getApi().createSave(tableId, text === '' ? undefined : text), {
      success: 'Game saved',
      errorTitle: "Couldn't save the game",
    });
    if (result.ok) {
      setLabel('');
      if (lasting) {
        reload();
        return;
      }
      setSaves((list) =>
        list ? [result.value, ...list.filter((s) => s.id !== result.value.id)] : [result.value],
      );
    }
  };

  const remove = async () => {
    const save = deleting;
    if (!save) return;
    const result = await run(() => getApi().deleteSave(tableId, save.id), {
      errorTitle: "Couldn't delete the save",
    });
    if (result.ok) {
      setDeleting(null);
      if (save.restore) reload();
      setSaves((list) => list?.filter((s) => s.id !== save.id) ?? list);
    }
  };

  const autosaveOn = settings?.autosave ?? true;

  return (
    <>
      <Dialog
        stays
        open={open}
        onOpenChange={(next) => {
          if (!next) setRestoreProblem(null);
          onOpenChange(next);
        }}
        title={game || lasting || !referee ? 'Saves' : 'Continue from a save'}
        size="lg"
      >
        <div className={styles.dialog}>
          {/* In the lobby no game is running, so there is nothing to save. */}
          {game && (
            <form className={styles.create} onSubmit={create}>
              <Field label="Save label" error={labelError ?? undefined}>
                <TextInput
                  value={label}
                  maxLength={LIMITS.saveLabel}
                  onChange={(e) => setLabel(e.target.value)}
                />
              </Field>
              <Button type="submit" variant="primary" icon="save" loading={pending && deleting === null}>
                Save game
              </Button>
            </form>
          )}

          {(!lasting || game) && (
            <div className={styles.autosave}>
              <Icon name="clock" size={14} className={styles.autosaveIcon} />
              <p className={styles.autosaveText}>
                {autosaveOn
                  ? lasting
                    ? `The game keeps the ${LIMITS.autosaves} newest autosaves of this visit.`
                    : `The game keeps its ${LIMITS.autosaves} newest autosaves.`
                  : 'Autosave is off.'}
              </p>
              {/* Autosave is a setting of "Running the table", where the dialog opens. */}
              {referee && (
                <Button size="sm" variant="ghost" onClick={() => setSettingsOpen(true, 'table')}>
                  Table settings
                </Button>
              )}
            </div>
          )}

          {error && (
            <Banner
              tone="danger"
              actions={
                <Button size="sm" variant="secondary" onClick={reload}>
                  Try again
                </Button>
              }
            >
              {error}
            </Banner>
          )}

          {restoreProblem && (
            <Banner tone="danger" title="Couldn't restore the save">
              <p className={styles.bannerLine}>{restoreCause(restoreProblem)}</p>
              {restoreProblem.engineDetail !== undefined && (
                <FullMessage message={restoreProblem.engineDetail} />
              )}
            </Banner>
          )}

          {saves === null && !error ? (
            <Skeleton lines={5} />
          ) : saves && saves.length === 0 ? (
            <EmptyState icon="save" size="compact" title="No saves" />
          ) : (
            saves && (
              <>
                <div className={styles.listHead}>
                  <span className={styles.count}>{saveCountText(saves.length, autosaveCount)}</span>
                  {autosaveCount > 0 && (
                    <Checkbox
                      label="Only named saves"
                      checked={filter === 'named'}
                      onCheckedChange={(checked) => setFilter(checked ? 'named' : 'all')}
                    />
                  )}
                </div>
                {lasting && !shown.length && <EmptyState icon="save" size="compact" title="No named saves" />}
                {saveGroups(shown, lasting).map(({ title, items }) => (
                  <div key={title}>
                    {title && <h3 className={styles.title}>{title}</h3>}
                    {lasting && referee && items[0]?.restore === 'new_game' && (
                      <p>You can restore these saves from the roster.</p>
                    )}
                    <ol className={styles.timeline} aria-label={title || 'Saved games'}>
                      {items.map((save) => (
                        <SaveRow
                          key={save.id}
                          save={save}
                          // A visit's group already says which saves belong to it.
                          current={
                            noReferee || lasting || game === null || save.session_id === game.session_id
                          }
                          canManage={mayChange(save)}
                          referee={referee}
                          restorable={noReferee || (referee && save.restore !== 'new_game')}
                          blocked={save.restore === 'busy' ? 'The party is still being deleted.' : blocked}
                          restoring={sending === save.id}
                          author={!alone && save.created_by ? (names.get(save.created_by) ?? null) : null}
                          onRestore={restore}
                          onDelete={setDeleting}
                          onChanged={(next) =>
                            setSaves(
                              (list) => list?.map((s) => (s.id === next.id ? { ...s, ...next } : s)) ?? list,
                            )
                          }
                        />
                      ))}
                    </ol>
                  </div>
                ))}
              </>
            )
          )}
        </div>
      </Dialog>

      {dialog}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={deleting ? `Delete “${saveTitle(deleting)}”?` : 'Delete the save?'}
        description={
          deleting?.last_for_visit ? (
            <>
              <strong>{savedParty(deleting)}</strong>
              <br />
              This is the last save that brings the party back. You lose the party and its progress in every
              adventure.
            </>
          ) : undefined
        }
        confirmLabel="Delete"
        tone="danger"
        onConfirm={remove}
      />
    </>
  );
}
