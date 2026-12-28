import { Suspense, useEffect, useState, type ReactNode } from 'react';
import type { TableDetail } from '@bxvtt/shared/protocol';
import { Navigate, Link as RouterLink, useMatch, useNavigate, useParams } from 'react-router-dom';
import {
  SIGNED_OUT,
  TableProvider,
  gameCantLoad,
  getApi,
  SiteInfo,
  useCombatStage,
  useIdentity,
  useMapBus,
  useTableSession,
  useTableStore,
  useTableStoreApi,
  useTableUi,
  type RemovedReason,
  type TableData,
} from '@/app';
import { Button, EmptyState, PageLayout, Skeleton, Spinner } from '@/ui';
import { useTownUi } from '@/features/town/townUi';
import { MovedPlaceScreen, NotInGame, ProfileMenu, homeNoticeState, type HomeNotice } from '@/features/home';
import { MissingPage } from '@/features/home/NotFoundPage';
import { CampaignGame, useCampaignMessages } from '@/features/campaign/CampaignGame';
import { ConnectionBanner } from './ConnectionBanner';
import { GameMissing, MissingVisit } from './GameMissing';
import { LoadingScreen } from './LoadingScreen';
import { GameLostPart, LobbyPagePart, PartyPagePart, PlayShellPart, preloadTableScreens } from './parts';
import { RejoinPrompt } from './RejoinPrompt';
import styles from './table.module.css';

// The lobby and the play screen load on demand, so the home page never downloads the map, the compendium, or the
// referee tools, and the lobby never downloads the play screen.
const LobbyPage = LobbyPagePart;
const PlayShell = PlayShellPart;

function Centered({ children }: { children: ReactNode }) {
  return (
    <PageLayout width="narrow" headerActions={<ProfileMenu />} footer={<SiteInfo />}>
      <div className={styles.centered}>{children}</div>
    </PageLayout>
  );
}

function HomeButton() {
  return (
    <Button asChild variant="primary" icon="home">
      <RouterLink to="/">Home</RouterLink>
    </Button>
  );
}

/**
 * What a browser whose sign-in was retired shows: a referee let this user back in from another browser, which now
 * holds the user's token. It offers the ways on, and never makes a second member with the same name by itself.
 */
function RetiredSignIn() {
  return (
    <EmptyState
      icon="log-out"
      title="This browser is signed out"
      titleAs="h1"
      description="A referee let you rejoin from another browser. Keep playing there."
      action={<HomeButton />}
    />
  );
}

const REMOVED_TEXT: Record<
  Extract<RemovedReason, 'left' | 'kicked'>,
  { title: string; description: string }
> = {
  left: {
    title: 'You left this table',
    description: 'To rejoin, ask the referee for the invite link.',
  },
  kicked: {
    title: 'The referee removed you from this table',
    description: 'To rejoin, ask the referee for a new invite link.',
  },
};

/**
 * What a person reads after they left a game with no referee in another tab, or the person who started it removed them.
 *
 * @param reason - Why the server closed the connection.
 * @param table - The game as this browser last had it.
 */
export function goneFromGame(
  reason: 'left' | 'kicked',
  table: Pick<TableDetail, 'members' | 'created_by'>,
): { title: string; description?: string } {
  if (reason === 'left')
    return {
      title: 'You left this game',
      description: 'To come back, ask a friend for the invite link.',
    };
  const starter = table.members.find((member) => member.user_id === table.created_by)?.name;
  // Without a name, the row for a person who isn't in the game says it.
  return { title: starter ? `${starter} removed you from this game` : "You aren't in this game" };
}

/**
 * What the home page tells a member whose table a referee deleted while they had it open. The server doesn't say
 * which referee did it, so the notice names the referee only when there is one other than this user. When this
 * user is the only referee, they deleted it themselves in another tab.
 *
 * @param state - The table's state when the server removed this user.
 */
export function tableDeletedNotice(state: Pick<TableData, 'table' | 'user'>): HomeNotice {
  const name = state.table?.name ?? 'The table';
  if (state.table?.kind === 'no_referee') {
    // Only the person who started the game can delete it.
    const { created_by: starterId, members } = state.table;
    const starter = members.find((member) => member.user_id === starterId)?.name;
    const by =
      starterId === state.user?.id ? `You deleted ${name} in another tab` : `${starter} deleted ${name}`;
    return {
      title: starter ? by : "That's no longer here",
    };
  }
  const referees = (state.table?.members ?? []).filter((m) => m.role === 'referee');
  const others = referees.filter((m) => m.user_id !== state.user?.id);
  if (others.length === 0) return { title: `You deleted ${name} in another tab` };
  const only = others.length === 1 && others.length === referees.length ? others[0] : undefined;
  return {
    title: only ? `${only.name}, the referee, deleted ${name}` : `A referee deleted ${name}`,
  };
}

/**
 * What to show when the server refused the connection. For a sign-in that ended, `TablePage` says why once the server has
 * answered. Otherwise it's a table the user isn't at.
 */
function AuthFailed() {
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const { token, noteSignedOut } = useIdentity.getState();
    getApi()
      .me()
      .catch((error: unknown) => {
        // The page then says why the sign-in ended. Another tab can have forgotten the user meanwhile, without the reason.
        noteSignedOut(error, token);
      })
      .finally(() => !cancelled && setChecked(true));
    return () => {
      cancelled = true;
    };
  }, []);
  if (!checked) return <Spinner size={24} label="Loading" />;
  return <NotInGame />;
}

function TableScreen({ end }: { end: ReturnType<typeof useCampaignMessages> }) {
  const ready = useTableStore((s) => s.ready);
  const status = useTableStore((s) => s.status);
  const closeReason = useTableStore((s) => s.closeReason);
  const removed = useTableStore((s) => s.removed);
  const removedBy = useTableStore((s) => s.removedBy);
  const exitRequested = useTableStore((s) => s.exitRequested);
  const table = useTableStore((s) => s.table);
  const user = useTableStore((s) => s.user);
  const connectionError = useTableStore((s) => s.connectionError);
  const hasGame = useTableStore((s) => s.game !== null);
  // A finished game keeps its last screen.
  const playing = useTableStore((s) => s.table !== null && s.table.phase !== 'lobby');
  const tableId = useTableStore((s) => s.tableId);
  const store = useTableStoreApi();
  const navigate = useNavigate();
  const list = useMatch('/tables/:tableId/adventures');
  const inGame = table?.kind === 'no_referee';

  // The user's own leave or delete navigates home when its request answers. The removal can arrive first.
  if (removed !== null && exitRequested) return <Navigate to="/" replace />;
  if (removed === 'table_deleted') {
    return <Navigate to="/" replace state={homeNoticeState(tableDeletedNotice({ table, user }))} />;
  }
  // The person's place moved to another browser. Once they take it back, the game opens again.
  if (removed === 'moved' && status === 'closed') {
    return (
      <Centered>
        <MovedPlaceScreen
          tableId={tableId}
          name={table?.name}
          onTakenBack={() => store.getState().reconnect()}
          onSettled={() => navigate('/')}
        />
      </Centered>
    );
  }
  if (removed === 'taken_back') {
    // The server sends the name of whoever took the place back.
    if (!removedBy) return <Navigate to="/" replace />;
    return (
      <Centered>
        <EmptyState
          icon="users"
          title={`${removedBy} took this place back in another browser.`}
          titleAs="h1"
          action={
            <Button asChild variant="primary" icon="home">
              <RouterLink to="/">Home</RouterLink>
            </Button>
          }
        />
      </Centered>
    );
  }
  if (removed !== null && removed !== 'moved') {
    const text = inGame && table !== null ? goneFromGame(removed, table) : REMOVED_TEXT[removed];
    return (
      <Centered>
        <EmptyState
          icon="log-out"
          title={text.title}
          description={text.description}
          action={<HomeButton />}
        />
      </Centered>
    );
  }
  if (status === 'closed' && closeReason === 'auth_failed') {
    return (
      <Centered>
        <AuthFailed />
      </Centered>
    );
  }
  // The game service no longer has the game, so waiting won't help. The screen offers the way out, and it stays
  // through a retry until a snapshot arrives.
  if (closeReason === 'game_missing' && status !== 'open') return <GameMissing tableId={tableId} />;
  if (!ready) {
    return (
      <Centered>
        <div className={styles.loading} role="status">
          <Spinner size={32} label="" />
          <p>{status === 'reconnecting' ? 'Reconnecting' : 'Loading'}</p>
          {status === 'reconnecting' && (
            <p className={styles.loadingHint}>
              {connectionError?.code === 'rate_limited'
                ? connectionError.detail
                : "The server or the game service isn't answering. Ask the server host to check them."}
            </p>
          )}
        </div>
      </Centered>
    );
  }
  if (list && (!inGame || !table?.campaign || !playing)) return <MissingPage />;
  // A return sends the lobby before it clears the game. Keep the same play screen until the game leaves.
  if (table?.campaign && (playing || hasGame)) {
    const missing = inGame ? <GameLostPart table={table} /> : <MissingVisit table={table} />;
    return (
      <Suspense fallback={<LoadingScreen />}>
        <CampaignGame end={end}>
          {!inGame && table.phase === 'between' ? (
            <LobbyPage banner={<ConnectionBanner />} />
          ) : gameCantLoad(table) ? (
            missing
          ) : hasGame ? (
            <PlayShell />
          ) : (
            <LoadingScreen />
          )}
        </CampaignGame>
      </Suspense>
    );
  }
  if (inGame && gameCantLoad(table)) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <GameLostPart table={table} />
      </Suspense>
    );
  }
  if (hasGame) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <PlayShell />
      </Suspense>
    );
  }
  if (playing) {
    return (
      <Centered>
        <div className={styles.loading} role="status">
          <Skeleton shape="block" height={120} />
          <p>Loading</p>
        </div>
      </Centered>
    );
  }
  // A game with no referee gathers its party on a page of its own.
  const Gathering = inGame ? PartyPagePart : LobbyPage;
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Gathering
        banner={
          <>
            <ConnectionBanner />
            <RejoinPrompt />
          </>
        }
      />
    </Suspense>
  );
}

/** Opens a table's live session and shows its lobby or its play screen. */
function TableSessionView({ tableId, token }: { tableId: string; token: string }) {
  const store = useTableSession(tableId, token);
  const end = useCampaignMessages(store);
  useEffect(
    () => () => {
      useMapBus.getState().reset();
      useTableUi.getState().reset();
      useCombatStage.getState().reset();
      useTownUi.getState().reset();
    },
    [tableId],
  );
  if (store === null) {
    return (
      <Centered>
        <Spinner size={32} label="Loading" />
      </Centered>
    );
  }
  return (
    <TableProvider store={store}>
      <TableScreen end={end} />
    </TableProvider>
  );
}

/** `/tables/:tableId`: the table's lobby before the game starts, and the play screen after. */
export function TablePage() {
  const { tableId = '' } = useParams();
  useEffect(() => void preloadTableScreens(), []);
  const status = useIdentity((s) => s.status);
  const token = useIdentity((s) => s.token);
  const notice = useIdentity((s) => s.notice);
  const reason = useIdentity((s) => s.ended);
  // Another tab that signs out says no reason, and this page knows only that it had a user.
  const [hadUser, setHadUser] = useState(token !== null);
  if (token !== null && !hadUser) setHadUser(true);
  const ended = reason ?? (hadUser ? SIGNED_OUT : null);
  if (status === 'unknown') {
    return (
      <Centered>
        <Spinner size={32} label="Loading" />
      </Centered>
    );
  }
  if (status === 'anonymous' && notice === 'retired') {
    return (
      <Centered>
        <RetiredSignIn />
      </Centered>
    );
  }
  if (status === 'anonymous' && ended !== null) {
    return (
      <Centered>
        <EmptyState
          icon="log-out"
          title={ended.title}
          titleAs="h1"
          description={ended.detail}
          action={
            <Button asChild variant="primary" icon="home">
              <RouterLink to="/">Home</RouterLink>
            </Button>
          }
        />
      </Centered>
    );
  }
  if (status === 'anonymous' || token === null) {
    return (
      <Centered>
        <NotInGame />
      </Centered>
    );
  }
  return <TableSessionView tableId={tableId} token={token} />;
}
