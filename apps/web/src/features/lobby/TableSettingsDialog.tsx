import {
  SETTINGS_FILE_MAX_BYTES,
  readSettingsFile,
  settingsFileOf,
  type SettingsFileEntry,
  type SettingsPatch,
} from '@bxvtt/shared/protocol';
import { useId, useRef, useState, type ChangeEvent } from 'react';
import {
  getApi,
  useApiAction,
  useIsReferee,
  useTableDefaults,
  useTableDetail,
  useTableStoreApi,
  useTableUi,
  type SettingsTab,
} from '@/app';
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  FullMessage,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/ui';
import { downloadJson } from '@/features/referee';
import {
  GAME_WORDS,
  TABLE_WORDS,
  entriesMessage,
  gameDefaultFile,
  gameRulesFile,
  gameRulesPatch,
  isDefaultSettings,
  settingsFileName,
} from './settingsFile';
import { useStartingRulesets } from './startingRulesets';
import { TableSettingsSummary } from './TableSettingsSummary';
import { RunningTableForm, TableNameForm } from './TableSettingsForm';
import { CreatingCharactersForm, RulesOfPlayForm } from './TableRulesForm';
import styles from './lobby.module.css';

/** Whether the signed-in user's default equals the table's settings, once the default loads. */
export function useIsTableDefault(): boolean {
  const table = useTableDetail();
  const { defaults } = useTableDefaults();
  return table !== null && isDefaultSettings(defaults, table.settings);
}

/** A file that can't be loaded, for the banner. */
interface LoadProblem {
  fileName: string;
  body: string;
}

/** A file that can be loaded, waiting for the referee to confirm. */
interface PendingLoad {
  fileName: string;
  patch: SettingsPatch;
  unknown: SettingsFileEntry[];
  invalid: SettingsFileEntry[];
}

const NEWER = 'It was saved by a newer version of bxvtt. Ask the server host to update bxvtt.';

/**
 * The referee's file and default controls, for the dialog's footer: saving the settings to a file, loading a file,
 * and saving the settings as the referee's default for tables they create later.
 */
function SettingsFileControls({ onProblem }: { onProblem: (problem: LoadProblem | null) => void }) {
  const table = useTableDetail();
  const store = useTableStoreApi();
  const { defaults, loaded, receive } = useTableDefaults();
  const { run, pending } = useApiAction();
  const fileInput = useRef<HTMLInputElement>(null);
  // Focus goes to Load from file once the settings become the default, because the button that did it goes.
  const loadButton = useRef<HTMLButtonElement>(null);
  const [pendingLoad, setPendingLoad] = useState<PendingLoad | null>(null);
  const [replaceDefault, setReplaceDefault] = useState(false);
  const [clearDefault, setClearDefault] = useState(false);
  const starting = useStartingRulesets();
  const hintId = useId();
  if (table === null) return null;
  const inGame = table.kind === 'no_referee';
  const words = inGame ? GAME_WORDS : TABLE_WORDS;
  const isDefault = isDefaultSettings(defaults, table.settings, inGame);
  const standard = starting.items?.find((item) => item.id === 'standard');
  // A game's rules join what the person's default says of tables, or what a new table has, which these rulesets state.
  const ready = !inGame || standard !== undefined;

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    const fileName = file.name;
    let text: string | null = null;
    if (file.size <= SETTINGS_FILE_MAX_BYTES) {
      // A file the browser can't read, such as one removed after it was chosen, counts as no settings file.
      text = await file.text().catch(() => null);
    }
    const read = text === null ? ({ kind: 'not_settings' } as const) : readSettingsFile(text);
    if (read.kind !== 'ok') {
      onProblem({ fileName, body: read.kind === 'newer' ? NEWER : words.notSettings });
      return;
    }
    onProblem(null);
    setPendingLoad({
      fileName,
      patch: inGame ? gameRulesPatch(read.patch) : read.patch,
      unknown: read.unknown,
      invalid: read.invalid,
    });
  };

  const load = async (chosen: PendingLoad) => {
    const result = await run(() => getApi().updateTable(table.id, { settings: chosen.patch }), {
      success: `Loaded ${chosen.fileName}`,
      errorTitle: words.changeFailed,
    });
    if (result.ok) store.getState().receiveTable(result.value);
  };

  const storeDefault = async () => {
    if (inGame && standard === undefined) return false;
    const file =
      inGame && standard !== undefined
        ? gameDefaultFile(table.settings, defaults, standard)
        : settingsFileOf(table.settings);
    const result = await run(() => getApi().setTableDefaults(file), {
      errorTitle: "Couldn't save your default settings",
    });
    if (result.ok) receive(result.value.defaults);
    return result.ok;
  };

  const skipped = pendingLoad === null ? [] : [...pendingLoad.unknown, ...pendingLoad.invalid];

  return (
    <div className={styles.settingsFooter}>
      <Button
        variant="secondary"
        icon="download"
        onClick={() =>
          downloadJson(
            settingsFileName(table.name, inGame),
            inGame ? gameRulesFile(table.settings) : settingsFileOf(table.settings),
          )
        }
      >
        Save to file
      </Button>
      <Button ref={loadButton} variant="secondary" icon="upload" onClick={() => fileInput.current?.click()}>
        Load from file
      </Button>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void onFile(event)}
      />
      {/* The default loads once. Until then the slot stays empty, so a click never replaces a default unasked. */}
      {loaded && ready && (
        <span className={styles.settingsDefault}>
          {/* A status region, so a screen reader hears the badge when the settings become the default. The hint
              stays outside it, so the status reads only the badge. */}
          <span role="status">
            {isDefault && (
              <span aria-describedby={hintId}>
                <Badge tone="neutral">Your default</Badge>
              </span>
            )}
          </span>
          {!isDefault && (
            <Button
              variant="secondary"
              aria-describedby={hintId}
              loading={pending && pendingLoad === null}
              onClick={() => {
                if (defaults !== null) setReplaceDefault(true);
                else
                  void storeDefault().then((stored) => {
                    if (stored) loadButton.current?.focus();
                  });
              }}
            >
              Save as my default
            </Button>
          )}
          <span id={hintId} className={styles.settingsDefaultHint}>
            {isDefault ? words.isDefaultHint : words.defaultHint}
          </span>
          {/* A person at a table clears their default on the home page. */}
          {inGame && defaults !== null && (
            <Button size="sm" variant="ghost" onClick={() => setClearDefault(true)}>
              Clear my default
            </Button>
          )}
        </span>
      )}

      {pendingLoad !== null && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setPendingLoad(null);
          }}
          title={words.loadTitle}
          description={words.loadBody(pendingLoad.fileName)}
          confirmLabel="Load settings"
          tone="danger"
          onConfirm={async () => {
            await load(pendingLoad);
            setPendingLoad(null);
          }}
        >
          {table.phase === 'playing' || skipped.length > 0 ? (
            <div className={styles.loadNotes}>
              {table.phase === 'playing' && (
                <p className={styles.bannerLine}>This game keeps its rules of play.</p>
              )}
              {pendingLoad.unknown.length > 0 && (
                <>
                  <p className={styles.bannerLine}>{words.unknownKeys(pendingLoad.unknown.length)}</p>
                  <FullMessage title={words.unusedKeys} message={entriesMessage(pendingLoad.unknown)} />
                </>
              )}
              {pendingLoad.invalid.length > 0 && (
                <>
                  <p className={styles.bannerLine}>{words.invalidValues(pendingLoad.invalid.length)}</p>
                  <FullMessage title={words.unusedValues} message={entriesMessage(pendingLoad.invalid)} />
                </>
              )}
            </div>
          ) : undefined}
        </ConfirmDialog>
      )}

      {replaceDefault && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setReplaceDefault(false);
          }}
          title="Replace your default settings?"
          description={words.replaceDefault}
          confirmLabel="Replace default"
          returnFocus={loadButton}
          onConfirm={async () => {
            await storeDefault();
            setReplaceDefault(false);
          }}
        />
      )}

      <ConfirmDialog
        open={clearDefault}
        onOpenChange={setClearDefault}
        returnFocus={loadButton}
        title="Clear your default rules?"
        description="Games you start later use the standard rules. Games you already started keep theirs."
        confirmLabel="Clear my default"
        tone="danger"
        onConfirm={async () => {
          // strings-ui.md has no title for a default that doesn't clear, so this is the home page's.
          const result = await run(() => getApi().clearTableDefaults(), {
            errorTitle: "Couldn't clear your default settings",
          });
          if (result.ok) receive(null);
        }}
      />
    </div>
  );
}

const TABS: readonly SettingsTab[] = ['table', 'characters', 'play'];

function isSettingsTab(value: string): value is SettingsTab {
  return TABS.some((tab) => tab === value);
}

/**
 * The table settings dialog, which the lobby and the play screen both render and `useTableUi().setSettingsOpen`
 * opens. A referee changes the table name and the settings on three tabs, saves and loads them as a file, and
 * saves them as the default for tables they create later. A player reads the summary. In a game with no referee it is
 * **Game rules**: anyone changes the rules until the game begins, and reads them after.
 */
export function TableSettingsDialog() {
  const open = useTableUi((s) => s.settingsOpen);
  const setOpen = useTableUi((s) => s.setSettingsOpen);
  const tab = useTableUi((s) => s.settingsTab);
  const setTab = useTableUi((s) => s.setSettingsTab);
  const referee = useIsReferee();
  const inGame = useTableDetail()?.kind === 'no_referee';
  const begun = useTableDetail()?.phase !== 'lobby';
  const words = inGame ? GAME_WORDS : TABLE_WORDS;
  const [problem, setProblem] = useState<LoadProblem | null>(null);
  // Anyone in a game with no referee changes its rules until it begins, and nobody changes them after.
  if (inGame ? begun : !referee) {
    return (
      <Dialog
        open={open}
        onOpenChange={(next) => setOpen(next)}
        title={words.title}
        description={words.readOnly}
        size="md"
      >
        {open && <TableSettingsSummary />}
      </Dialog>
    );
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setProblem(null);
      }}
      title={words.title}
      description={words.note}
      size="lg"
      className={styles.settingsDialog}
      footer={open ? <SettingsFileControls onProblem={setProblem} /> : undefined}
    >
      {open && (
        <div className={styles.settingsBody}>
          {problem !== null && (
            <Banner
              tone="warning"
              title={`Couldn't load ${problem.fileName}`}
              onDismiss={() => setProblem(null)}
            >
              <p className={styles.bannerLine}>{problem.body}</p>
            </Banner>
          )}
          {!inGame && <TableNameForm />}
          <Tabs
            value={inGame && tab === 'table' ? 'characters' : tab}
            onValueChange={(value) => {
              if (isSettingsTab(value)) setTab(value);
            }}
          >
            <TabsList aria-label={words.title} className={styles.settingsTabs}>
              {!inGame && <TabsTrigger value="table">Running the table</TabsTrigger>}
              <TabsTrigger value="characters">Creating characters</TabsTrigger>
              <TabsTrigger value="play">Rules of play</TabsTrigger>
            </TabsList>
            {!inGame && (
              <TabsContent value="table" className={styles.settingsTab}>
                <p className={styles.note}>Changes apply at once.</p>
                <RunningTableForm />
              </TabsContent>
            )}
            <TabsContent value="characters" className={styles.settingsTab}>
              <p className={styles.note}>Changes apply to characters rolled after the change.</p>
              <CreatingCharactersForm />
            </TabsContent>
            <TabsContent value="play" className={styles.settingsTab}>
              {!inGame && (
                <p className={styles.note}>
                  Changes apply to the next new game. A game in progress and a restored save keep the rules
                  they started with.
                </p>
              )}
              <RulesOfPlayForm />
            </TabsContent>
          </Tabs>
        </div>
      )}
    </Dialog>
  );
}
