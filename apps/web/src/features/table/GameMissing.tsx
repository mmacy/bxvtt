import type { TableDetail } from '@bxvtt/shared/protocol';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  getApi,
  SiteInfo,
  useApiAction,
  useGiveOrder,
  useIdentity,
  useIsReferee,
  useTableUi,
  useTableStore,
  useTableStoreApi,
} from '@/app';
import { Button, ConfirmDialog, EmptyState, PageLayout, Spinner, toast, Wordmark } from '@/ui';
import { ProfileMenu, RulesReference } from '@/features/home';
import { leaveKind, useTableExitFor } from '@/features/lobby/TableExit';
import { UndoVisit } from '@/features/campaign/UndoVisit';
import { SavesDialog } from '@/features/referee/SavesDialog';
import { RETURN_TO_LOBBY_CONFIRM } from './returnToLobby';
import styles from './table.module.css';

/** Why the server refuses to end a game that isn't the table's any more: another one runs, or none. */
const MOVED_ON: readonly string[] = ['revision_conflict', 'no_game'];

/** How often the screen asks whether the table has another game, in milliseconds. */
const CHECK_MS = 5000;

/** The frame of the page for a game that can't be loaded, which has the header of the pages around the game. */
export function CantLoadPage({ children }: { children: ReactNode }) {
  return (
    <PageLayout
      width="narrow"
      brand={
        <RouterLink to="/" aria-label="bxvtt home" className={styles.brand}>
          <Wordmark size="sm" />
        </RouterLink>
      }
      nav={
        <RouterLink to="/" className={styles.navLink}>
          Home
        </RouterLink>
      }
      headerActions={
        <>
          <RulesReference />
          <ProfileMenu />
        </>
      }
      footer={<SiteInfo />}
    >
      {children}
    </PageLayout>
  );
}

/**
 * The screen for a table with a referee whose game the game service no longer has (`game_missing`). The connection has stopped,
 * so the screen reads the table over HTTP and offers the member's way out. A referee can return the table to its
 * lobby, which ends the missing game and keeps the saves, and delete the table from the lobby's menu. A player can
 * leave. Everyone can try once more.
 *
 * The screen is about the game that failed. Someone can restore a save or end the game while it shows, and with no
 * connection nothing tells the page. So the screen asks for the table every few seconds. When the table says that its game
 * isn't missing, the screen closes its questions and connects again.
 *
 * @param props.tableId - The table.
 */
export function GameMissing({ tableId }: { tableId: string }) {
  const userId = useIdentity((s) => s.user?.id ?? null);
  const store = useTableStoreApi();
  const status = useTableStore((s) => s.status);
  const [table, setTable] = useState<TableDetail | null>(null);
  const [retrying, setRetrying] = useState(false);
  const wasRetrying = useRef(false);
  // The table as it was when the referee pressed Return to lobby, whose number names the missing game.
  const [ending, setEnding] = useState<TableDetail | null>(null);
  const { run } = useApiAction();
  const order = useGiveOrder();

  useEffect(() => {
    if (status !== 'closed') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const detail = await getApi()
        .getTable(tableId)
        .catch(() => null);
      if (cancelled) return;
      if (detail !== null && detail.game?.missing !== true) {
        setTable(null);
        store.getState().reconnect();
        return;
      }
      if (detail !== null) setTable(detail);
      timer = setTimeout(() => void check(), CHECK_MS);
    };
    void check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tableId, status, store]);

  // A retry that ends with the connection closed again found the game still missing. A snapshot takes the
  // table page off this screen instead.
  useEffect(() => {
    if (!wasRetrying.current || status !== 'closed') return;
    wasRetrying.current = false;
    setRetrying(false);
    toast.info("The game still can't be loaded.");
  }, [status]);

  const referee = table?.members.some((m) => m.user_id === userId && m.role === 'referee') ?? false;
  const exit = useTableExitFor(table === null ? null : { table, members: table.members, referee });

  const tryAgain = () => {
    wasRetrying.current = true;
    setRetrying(true);
    store.getState().reconnect();
  };

  // A player who is the last member still sees Leave table, whose dialog says that leaving deletes the table.
  const canLeave = table !== null && !referee && leaveKind(table.members, referee) !== 'only_referee';

  // The lobby's snapshot needs no game, so the connection opens once the game has ended.
  const returnToLobby = async () => {
    // The page never had the game, so the table says which one it is.
    const end = () => order((api) => api.orderIn(ending?.game_number, () => api.endGame(tableId)));
    const result = await run(end, {
      errorTitle: "Couldn't end the game",
    });
    // The table has moved on from the missing game too when the server refuses to end it for that.
    if (result.ok || MOVED_ON.includes(result.problem.code)) store.getState().reconnect();
  };

  return (
    <CantLoadPage>
      <div className={styles.centered}>
        {table === null ? (
          <Spinner size={32} label="Loading" />
        ) : (
          <EmptyState
            icon="warning"
            titleAs="h1"
            className={styles.missingState}
            title={`The game at ${table.name} can't be loaded`}
            description="The game service no longer has this game. Ask the server host to check the game service."
            action={
              <div className={styles.missingActions}>
                {referee && (
                  <Button variant="primary" icon="undo" onClick={() => setEnding(table)}>
                    Return to lobby
                  </Button>
                )}
                <Button variant="secondary" icon="refresh" loading={retrying} onClick={tryAgain}>
                  Try again
                </Button>
                {canLeave && (
                  <Button variant="ghost" icon="log-out" onClick={() => exit.open('leave')}>
                    Leave table
                  </Button>
                )}
              </div>
            }
          />
        )}
        {exit.dialogs}
        <ConfirmDialog
          open={ending !== null && ending.game_number === table?.game_number}
          onOpenChange={(open) => {
            if (!open) setEnding(null);
          }}
          {...RETURN_TO_LOBBY_CONFIRM}
          tone="danger"
          onConfirm={returnToLobby}
        />
      </div>
    </CantLoadPage>
  );
}

/** During a visit the table stays connected, so a restore or undo takes everyone along. */
export function MissingVisit({ table }: { table: TableDetail }) {
  const referee = useIsReferee();
  const store = useTableStoreApi();
  const [undo, setUndo] = useState(false);
  const [hasSave, setHasSave] = useState(false);
  const open = useTableUi((s) => s.savesOpen);
  const setOpen = useTableUi((s) => s.setSavesOpen);
  const state = table.campaign;
  useEffect(() => {
    if (!referee || open) return;
    let active = true;
    void getApi()
      .listSaves(table.id)
      .then(
        (list) => {
          if (active) setHasSave(list.items.some((save) => save.current));
        },
        () => {},
      );
    return () => {
      active = false;
    };
  }, [table.id, open, referee]);
  return (
    <CantLoadPage>
      <div className={styles.centered}>
        <EmptyState
          icon="warning"
          titleAs="h1"
          className={styles.missingState}
          title={`The game at ${table.name} can't be loaded`}
          description={
            table.game?.unreadable
              ? "The game service can't read this game. Ask the server host to recover it."
              : 'The game service no longer has this game. Ask the server host to check the game service.'
          }
          action={
            <div className={styles.missingActions}>
              {referee && hasSave && (
                <Button variant="primary" onClick={() => setOpen(true)}>
                  Restore a save
                </Button>
              )}
              {referee && state?.visit?.may_undo && <Button onClick={() => setUndo(true)}>Undo visit</Button>}
              <Button icon="refresh" onClick={() => store.getState().reconnect()}>
                Try again
              </Button>
            </div>
          }
        />
      </div>
      {undo && state && <UndoVisit state={state} close={() => setUndo(false)} />}
      {referee && <SavesDialog open={open} onOpenChange={setOpen} />}
    </CantLoadPage>
  );
}
