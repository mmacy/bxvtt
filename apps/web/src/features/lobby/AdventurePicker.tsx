import type {
  AdventureListing,
  CampaignState,
  AdventureProblem,
  AdventureValidation,
  RefereeTextCounts,
  RolledDungeon,
} from '@bxvtt/shared/protocol';
import { LIMITS } from '@bxvtt/shared/protocol';
import { refereeTextLine } from '@bxvtt/shared/text';
import { Suspense, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { describeProblem, getApi, useAdventureBook, useApiAction } from '@/app';
import { useHostKey } from '@/features/adventures/useHostKey';
import { ADVENTURE_MODULE_ICON, LobbyAdventureBook, listingHasBook } from '@/features/referee/book';
import {
  Accordion,
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  FullMessage,
  IconButton,
  Literal,
  Skeleton,
  cx,
} from '@/ui';
import { historyBadge, Publish } from './CampaignLobby';
import { mapReasons } from '@/features/campaign/choices';
import { partyRecommendation } from './partyLine';
import { RefusedAdventure } from './RefusedAdventure';
import { RollDungeonDialog, StockingDialog } from './RollDungeon';
import styles from './lobby.module.css';
import uploadStyles from './UploadBanner.module.css';

const SOURCE_LABEL: Record<AdventureListing['source'], string> = {
  builtin: 'Built-in',
  sample: 'Sample',
  uploaded: 'Uploaded',
  rolled: 'Random',
};

/** The fields of a checked file that the game ignores, as bxapi lists them. */
interface UnknownFields {
  locations: string[];
  /** How many there are, which can be more than bxapi lists. */
  count: number;
}

type UploadState =
  | { kind: 'idle' }
  | { kind: 'checking'; fileName: string }
  | {
      kind: 'invalid';
      /** The file's name, or nothing when the message is about the file without naming it. */
      fileName?: string | undefined;
      title: string;
      detail?: string | undefined;
      engineDetail?: string | undefined;
      unknown?: UnknownFields | undefined;
    }
  | {
      /** A file that the game service refused, with its problems when it listed them. */
      kind: 'refused';
      fileName: string;
      engineDetail: string;
      problems: AdventureProblem[];
      problemsMore: number;
      unknown?: UnknownFields | undefined;
    }
  | {
      /** A file made for a newer version of the game service than the server runs. */
      kind: 'newer';
      fileName: string;
      engineDetail: string;
    }
  | {
      kind: 'valid';
      fileName: string;
      document: { kind: string } & Record<string, unknown>;
      info: Extract<AdventureValidation, { valid: true }>['adventure'];
      refereeText?: RefereeTextCounts | undefined;
      unknown?: UnknownFields | undefined;
    };

/** The unknown fields of a verdict, or nothing when it has none. */
function unknownFieldsOf(verdict: AdventureValidation): UnknownFields | undefined {
  const count = verdict.unknown_field_count ?? 0;
  if (count <= 0) return undefined;
  return { count, locations: (verdict.unknown_fields ?? []).map((field) => field.location) };
}

/** The count badge and the list of a checked file's unknown fields, inside the upload banner. */
function UnknownFieldsBlock({ unknown }: { unknown: UnknownFields }) {
  const more = unknown.count - unknown.locations.length;
  return (
    <Accordion
      size="compact"
      className={styles.unknownFields}
      items={[
        {
          value: 'unknown',
          title: 'Unknown fields',
          content: (
            <div className={styles.unknownBody}>
              <p className={styles.bannerLine}>The game ignores these fields.</p>
              <ul className={styles.unknownList}>
                {unknown.locations.map((location, index) => (
                  <li key={`${index}:${location}`}>
                    <Literal>{location}</Literal>
                  </li>
                ))}
                {more > 0 && <li>and {more} more</li>}
              </ul>
            </div>
          ),
        },
      ]}
    />
  );
}

/** The badge that counts a checked file's unknown fields. */
function unknownBadge(unknown: UnknownFields | undefined) {
  if (unknown === undefined) return null;
  return (
    <Badge tone="warning">
      {unknown.count === 1 ? '1 unknown field' : `${unknown.count} unknown fields`}
    </Badge>
  );
}

export interface AdventurePickerProps {
  tableId: string;
  adventures: AdventureListing[] | null;
  error: string | null;
  selectedId: string | null;
  campaign?: CampaignState;
  onSelect: (id: string) => void;
  /** Reloads the list, after an upload or a delete. */
  onChanged: () => Promise<void>;
}

/**
 * The referee's adventure picker: the adventures that come with bxapi, the samples, and the table's uploads,
 * each with its description, hooks, and party recommendation, and an upload that checks a document first.
 */
export function AdventurePicker({
  tableId,
  adventures,
  error,
  selectedId,
  campaign,
  onSelect,
  onChanged,
}: AdventurePickerProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const rollEntry = useRef<HTMLButtonElement>(null);
  const cardIds = useId();
  const [upload, setUpload] = useState<UploadState>({ kind: 'idle' });
  const [toDelete, setToDelete] = useState<AdventureListing | null>(null);
  const openBook = useAdventureBook((s) => s.openInLobby);
  const closeBook = useAdventureBook((s) => s.close);
  const bookOpen = useAdventureBook((s) => s.open && s.screen === 'lobby');
  const bookAdventure = useAdventureBook((s) => s.adventureId);
  const adventureNames = useMemo(
    () => new Map((adventures ?? []).map((adventure) => [adventure.id, adventure.info.name])),
    [adventures],
  );
  const [rollOpen, setRollOpen] = useState(false);
  const [toRead, setToRead] = useState<AdventureListing | null>(null);
  const [reading, setReading] = useState<RolledDungeon | null>(null);
  const { run, pending } = useApiAction();
  const { withHostKey, hostKeyDialog } = useHostKey();

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    const fileName = file.name;
    if (file.size > LIMITS.adventureBodyBytes) {
      setUpload({
        kind: 'invalid',
        fileName,
        title: 'This file is larger than 8 MB',
      });
      return;
    }
    setUpload({ kind: 'checking', fileName });
    let document: unknown;
    try {
      document = JSON.parse(await file.text());
    } catch {
      setUpload({
        kind: 'invalid',
        title: 'This file is damaged',
      });
      return;
    }
    if (
      typeof document !== 'object' ||
      document === null ||
      typeof (document as { kind?: unknown }).kind !== 'string'
    ) {
      setUpload({
        kind: 'invalid',
        fileName,
        title: "This file isn't an adventure",
      });
      return;
    }
    const adventure = document as { kind: string } & Record<string, unknown>;
    try {
      const verdict = await withHostKey('add_adventure', (key) =>
        getApi().validateAdventure(tableId, adventure, key),
      );
      if (verdict === null) setUpload({ kind: 'idle' });
      else if (verdict.valid)
        setUpload({
          kind: 'valid',
          fileName,
          document: adventure,
          info: verdict.adventure,
          refereeText: verdict.referee_text,
          unknown: unknownFieldsOf(verdict),
        });
      else if (verdict.code === 'version_unsupported' && verdict.engine_detail !== undefined)
        setUpload({ kind: 'newer', fileName, engineDetail: verdict.engine_detail });
      else if (verdict.code === 'content_invalid' && verdict.engine_detail !== undefined)
        setUpload({
          kind: 'refused',
          fileName,
          engineDetail: verdict.engine_detail,
          problems: verdict.problems ?? [],
          problemsMore: verdict.problems_more ?? 0,
          unknown: unknownFieldsOf(verdict),
        });
      else
        setUpload({
          kind: 'invalid',
          fileName,
          title: "The game service can't load this file",
          detail: verdict.detail,
          engineDetail: verdict.engine_detail,
          unknown: unknownFieldsOf(verdict),
        });
    } catch (problem) {
      const message = describeProblem(problem);
      setUpload({
        kind: 'invalid',
        fileName,
        title: message.title,
        detail: message.detail,
        engineDetail: message.engineDetail,
      });
    }
  };

  const confirmUpload = async () => {
    if (upload.kind !== 'valid') return;
    const result = await run(
      () => withHostKey('add_adventure', (key) => getApi().uploadAdventure(tableId, upload.document, key)),
      { errorTitle: "Couldn't add the adventure" },
    );
    if (result.ok && result.value !== null) {
      setUpload({ kind: 'idle' });
      await onChanged();
      onSelect(result.value.id);
    }
  };

  // The card's Unread badge says whether it was added unread.
  const added = async (listing: AdventureListing) => {
    // Focus goes back to the entry as the dialog closes, not after its closing animation and the list's refresh.
    requestAnimationFrame(() => rollEntry.current?.focus());
    await onChanged();
    onSelect(listing.id);
  };

  /** Opens a read dungeon's stocking, or asks first for an unread one. */
  const openStocking = async (adventure: AdventureListing) => {
    if (adventure.unread === true) {
      setToRead(adventure);
      return;
    }
    const result = await run(() => getApi().getStocking(tableId, adventure.id), {
      errorTitle: "Couldn't open the stocking",
    });
    if (result.ok) setReading(result.value);
  };

  const confirmRead = async () => {
    if (toRead === null) return;
    const result = await run(() => getApi().readStocking(tableId, toRead.id), {
      errorTitle: "Couldn't open the stocking",
    });
    if (!result.ok) return;
    setReading(result.value);
    await onChanged();
  };

  const remove = async () => {
    if (toDelete === null) return;
    const result = await run(() => getApi().deleteAdventure(tableId, toDelete.id), {
      errorTitle: "Couldn't delete the adventure",
    });
    if (result.ok) await onChanged();
  };

  // The valid banner's party line, and its count of the referee text, which reads nothing when there's none.
  const validParty = upload.kind === 'valid' ? partyRecommendation(upload.info) : null;
  const validCounts =
    upload.kind === 'valid' && upload.refereeText !== undefined ? refereeTextLine(upload.refereeText) : null;

  return (
    <div className={styles.adventures}>
      {error !== null && (
        <Banner tone="warning" title="Couldn't load the adventures">
          {error}
          {campaign && <Button onClick={() => void onChanged()}>Try again</Button>}
        </Banner>
      )}
      {adventures === null && error === null && (
        <div className={styles.adventureList}>
          <Skeleton shape="block" height={96} />
          <Skeleton shape="block" height={96} />
        </div>
      )}
      {adventures !== null && adventures.length === 0 && (
        <EmptyState icon="map" size="compact" title="No adventures" />
      )}
      {adventures !== null && adventures.length > 0 && (
        <div className={styles.adventureList} role="radiogroup" aria-label="Adventure">
          {adventures.map((adventure, index) => {
            const choice = campaign?.adventures.find((a) => a.listing.id === adventure.id);
            const history = choice && historyBadge(choice);
            const reason = choice?.cause ? mapReasons[choice.cause] : null;
            const selected = adventure.id === selectedId && !reason;
            const recommendation = partyRecommendation(adventure.info);
            // The radio is named by the adventure's name and its badges, and described by the rest of the card.
            const cardId = `${cardIds}-${index}`;
            const mapped = adventure.map_name !== null;
            const showMapBadge = Boolean(adventure.map_name?.trim());
            const { town, dungeons } = adventure.info;
            const townShown = mapped && town.name.trim() !== '';
            const dungeonsShown = mapped && dungeons.length > 0;
            const hooksShown = selected && adventure.info.hooks.length > 0;
            const describedBy = campaign
              ? reason
                ? [`${cardId}-reason`]
                : []
              : [
                  recommendation ? `${cardId}-party` : null,
                  adventure.info.description ? `${cardId}-description` : null,
                  townShown ? `${cardId}-town` : null,
                  dungeonsShown ? `${cardId}-dungeons` : null,
                  hooksShown ? `${cardId}-hooks` : null,
                ].filter((id) => id !== null);
            const hasBook = listingHasBook(adventure);
            const actions =
              (hasBook ? 1 : 0) +
              (adventure.source === 'rolled' ? 1 : 0) +
              (adventure.source === 'uploaded' || adventure.source === 'rolled' ? 1 : 0);
            return (
              <div
                key={adventure.id}
                className={cx(
                  styles.adventure,
                  selected && styles.adventureSelected,
                  actions > 1 && styles.adventureTwoActions,
                )}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-disabled={!!reason || undefined}
                  aria-labelledby={[
                    `${cardId}-name`,
                    ...(history ? [`${cardId}-history`] : []),
                    ...(campaign ? [] : [`${cardId}-source`]),
                    ...(!campaign && showMapBadge ? [`${cardId}-map`] : []),
                    ...(adventure.unread === true ? [`${cardId}-unread`] : []),
                  ].join(' ')}
                  aria-describedby={describedBy.length > 0 ? describedBy.join(' ') : undefined}
                  className={styles.adventureButton}
                  onClick={() => {
                    if (!reason) onSelect(adventure.id);
                  }}
                >
                  <span className={styles.radioDot} aria-hidden="true" />
                  <span className={styles.adventureBody}>
                    <span className={styles.adventureHead}>
                      <span id={`${cardId}-name`} className={styles.adventureName}>
                        {adventure.info.name}
                      </span>
                      {history && (
                        <Badge id={`${cardId}-history`} tone={history === 'Won' ? 'success' : 'warning'}>
                          {history}
                        </Badge>
                      )}
                      {!campaign && (
                        <Badge
                          id={`${cardId}-source`}
                          tone={
                            adventure.source === 'uploaded' || adventure.source === 'rolled'
                              ? 'info'
                              : 'neutral'
                          }
                        >
                          {SOURCE_LABEL[adventure.source]}
                        </Badge>
                      )}
                      {!campaign && showMapBadge && <Badge id={`${cardId}-map`}>Map</Badge>}
                      {adventure.unread === true && (
                        <Badge id={`${cardId}-unread`} tone="referee">
                          Unread
                        </Badge>
                      )}
                    </span>
                    {reason && (
                      <span id={`${cardId}-reason`} className={styles.adventureMeta}>
                        {reason}
                      </span>
                    )}
                    {!campaign && (
                      <>
                        {recommendation && (
                          <span id={`${cardId}-party`} className={styles.adventureMeta}>
                            {recommendation}
                          </span>
                        )}
                        {adventure.source === 'rolled' &&
                          adventure.setting_name !== null &&
                          adventure.setting_name !== undefined &&
                          adventure.setting_name !== adventure.info.name && (
                            <span className={styles.adventureDescription}>{adventure.setting_name}</span>
                          )}
                        {adventure.info.description && (
                          <span
                            id={`${cardId}-description`}
                            className={cx(styles.adventureDescription, !selected && styles.clamp)}
                          >
                            {adventure.info.description}
                          </span>
                        )}
                        {townShown && (
                          <span id={`${cardId}-town`} className={styles.hooks}>
                            <span className={styles.hooksTitle}>{town.name}</span>
                            {town.description.trim() && (
                              <span className={cx(styles.adventureDescription, !selected && styles.clamp)}>
                                {town.description}
                              </span>
                            )}
                          </span>
                        )}
                        {dungeonsShown && (
                          <span id={`${cardId}-dungeons`} className={styles.adventureMeta}>
                            {dungeons.map(({ name }) => name).join(' · ')}
                          </span>
                        )}
                        {hooksShown && (
                          <span id={`${cardId}-hooks`} className={styles.hooks}>
                            <span className={styles.hooksTitle}>Hooks</span>
                            <span className={styles.hookList}>
                              {adventure.info.hooks.map((hook) => (
                                <span key={hook} className={styles.hook}>
                                  {hook}
                                </span>
                              ))}
                            </span>
                          </span>
                        )}
                      </>
                    )}
                  </span>
                </button>
                {campaign && selected && choice && !choice.opened && (
                  <Publish state={campaign} choice={choice} />
                )}
                {actions > 0 && (
                  <span className={styles.adventureDelete}>
                    {hasBook && (
                      <IconButton
                        icon={ADVENTURE_MODULE_ICON}
                        label={`Read ${adventure.info.name}`}
                        tooltip="Adventure module"
                        variant="ghost"
                        size="sm"
                        pressed={bookOpen && bookAdventure === adventure.id}
                        onClick={() =>
                          bookOpen && bookAdventure === adventure.id ? closeBook() : openBook(adventure.id)
                        }
                      />
                    )}
                    {adventure.source === 'rolled' && (
                      <IconButton
                        icon="book"
                        label={`Read the stocking of ${adventure.info.name}`}
                        variant="ghost"
                        size="sm"
                        onClick={() => void openStocking(adventure)}
                      />
                    )}
                    {(adventure.source === 'uploaded' || adventure.source === 'rolled') && (
                      <IconButton
                        icon="trash"
                        label={`Delete ${adventure.info.name}`}
                        variant="ghost"
                        size="sm"
                        onClick={() => setToDelete(adventure)}
                      />
                    )}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void onFile(event)}
      />
      {upload.kind === 'invalid' && (
        <Banner tone="warning" title={upload.title} onDismiss={() => setUpload({ kind: 'idle' })}>
          {unknownBadge(upload.unknown)}
          {upload.detail !== undefined && (
            <p className={styles.bannerLine}>
              {upload.fileName === undefined ? upload.detail : `${upload.fileName}: ${upload.detail}`}
            </p>
          )}
          {upload.engineDetail !== undefined && <FullMessage message={upload.engineDetail} />}
          {upload.unknown !== undefined && <UnknownFieldsBlock unknown={upload.unknown} />}
        </Banner>
      )}
      {upload.kind === 'refused' && (
        <Banner
          tone="warning"
          title="Couldn't add the adventure"
          onDismiss={() => setUpload({ kind: 'idle' })}
        >
          {unknownBadge(upload.unknown)}
          <RefusedAdventure
            fileName={upload.fileName}
            problems={upload.problems}
            problemsMore={upload.problemsMore}
            engineDetail={upload.engineDetail}
          />
          {upload.unknown !== undefined && <UnknownFieldsBlock unknown={upload.unknown} />}
        </Banner>
      )}
      {upload.kind === 'newer' && (
        <Banner
          tone="warning"
          title="This file needs a newer game service"
          onDismiss={() => setUpload({ kind: 'idle' })}
        >
          <p className={uploadStyles.sentence}>Ask the server host to update it.</p>
          <FullMessage message={upload.engineDetail} />
        </Banner>
      )}
      {upload.kind === 'valid' && (
        <Banner
          tone="success"
          title={`${upload.info.name} is a valid adventure`}
          actions={
            <>
              <Button size="sm" variant="ghost" onClick={() => setUpload({ kind: 'idle' })}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="plus"
                loading={pending}
                onClick={() => void confirmUpload()}
              >
                Add adventure
              </Button>
            </>
          }
        >
          {unknownBadge(upload.unknown)}
          {validParty !== null && <p className={styles.bannerLine}>{validParty}</p>}
          {validCounts !== null && <p className={uploadStyles.countLine}>{validCounts}</p>}
          {upload.unknown !== undefined && <UnknownFieldsBlock unknown={upload.unknown} />}
        </Banner>
      )}
      <div className={styles.uploadRow}>
        <Button
          variant="ghost"
          icon="upload"
          loading={upload.kind === 'checking'}
          onClick={() => fileInput.current?.click()}
        >
          Upload an adventure
        </Button>
        <Button ref={rollEntry} variant="ghost" icon="dice" onClick={() => setRollOpen(true)}>
          Roll a dungeon
        </Button>
        <span className={styles.note}>A JSON file from osr-editor or osr-forge, up to 8 MB.</span>
      </div>

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
        title={`Delete ${toDelete?.info.name ?? 'this adventure'}?`}
        description="Saves made from it stay."
        confirmLabel="Delete adventure"
        tone="danger"
        onConfirm={remove}
      />
      <ConfirmDialog
        open={toRead !== null}
        onOpenChange={(open) => {
          if (!open) setToRead(null);
        }}
        title="Read the stocking?"
        description={`This marks ${toRead?.info.name ?? 'this dungeon'} as read for every referee at this table. You can't undo it.`}
        confirmLabel="Read the stocking"
        onConfirm={confirmRead}
      />
      {bookOpen && (
        <Suspense fallback={null}>
          <LobbyAdventureBook tableId={tableId} names={adventureNames} />
        </Suspense>
      )}
      <RollDungeonDialog
        tableId={tableId}
        open={rollOpen}
        onOpenChange={setRollOpen}
        onAdded={(listing) => void added(listing)}
      />
      <StockingDialog rolled={reading} onClose={() => setReading(null)} />
      {hostKeyDialog}
    </div>
  );
}
