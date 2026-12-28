import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { UndoVisit } from '@/features/campaign/UndoVisit';
import { adventuresPath, useDeparture } from '@/features/campaign/useCampaign';
import {
  getApi,
  useApiAction,
  battleRound,
  useCombatStage,
  useGiveOrder,
  useIsReferee,
  useLensSwitch,
  useShownMode,
  useMembers,
  useNoReferee,
  usePlayerView,
  usePreferences,
  useShownGame,
  useTableDetail,
} from '@/app';
import {
  AvatarStack,
  ConfirmDialog,
  DropdownMenu,
  GameClock,
  IconButton,
  Switch,
  TableTopBar,
  Tooltip,
  type GameMode,
} from '@/ui';
import { FriendsControl, InviteDialog } from '@/features/friends';
import { useTableMenu } from '@/features/lobby';
import { RETURN_TO_LOBBY_CONFIRM } from './returnToLobby';
import { useShownClock } from './clock';
import { RestOwed, TopBarSupplies } from './Supplies';
import styles from './table.module.css';

const GAME_MODES: readonly string[] = [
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

/** Whether a bxapi mode is one the kit's mode badge knows. */
export function isGameMode(mode: string | null): mode is GameMode {
  return mode !== null && GAME_MODES.includes(mode);
}

/** The play screen's top bar: table name, mode, clock, referee lens, presence, and the table menu. */
export function ShellTopBar() {
  const table = useTableDetail();
  const { state, offered, reason, undoReason } = useDeparture();
  const navigate = useNavigate();
  const mode = useShownMode();
  const view = usePlayerView();
  const { view: shown } = useShownGame();
  const playing = useCombatStage((s) => s.playing);
  const moment = useCombatStage((s) => s.moment);
  const clock = useShownClock();
  const members = useMembers();
  const noReferee = useNoReferee();
  const referee = useIsReferee();
  const lens = useLensSwitch();
  const setPreference = usePreferences((s) => s.set);
  const { run } = useApiAction();
  const order = useGiveOrder();
  const [undo, setUndo] = useState(false);
  const [confirm, setConfirm] = useState<'end' | null>(null);
  const tableId = table?.id ?? null;
  const menu = useTableMenu('play', {
    save: () => {
      if (tableId === null) return;
      void run(() => getApi().createSave(tableId), {
        success: 'Game saved',
        errorTitle: "Couldn't save the game",
      });
    },
    returnToLobby: () => setConfirm('end'),
  });
  if (table === null) return null;

  const adventure = state?.visit?.adventure.listing.name;
  const items = [...menu.items];
  if (offered && table.phase === 'playing') {
    items.splice(2, 0, {
      label: state?.lasting ? 'Adventures' : 'Leave adventure',
      icon: 'adventure',
      disabled: !!reason,
      disabledReason: reason,
      onSelect: () => navigate(adventuresPath(table.id)),
    });
  }
  if (state?.visit?.stuck && state.visit.may_undo)
    items.splice(offered && table.phase === 'playing' ? 3 : 2, 0, {
      label: 'Undo visit',
      icon: 'undo',
      disabled: !!undoReason,
      disabledReason: undoReason,
      onSelect: () => setUndo(true),
    });
  const end = async () => {
    await run(() => order((api) => api.endGame(table.id)), {
      errorTitle: "Couldn't end the game",
    });
  };

  // While combat plays back, the round and the clock follow the playback, so they never run ahead of the board.
  // Otherwise the round is the one the party is declaring for, as the battle board shows it.
  const round = playing && moment !== null ? moment.round : battleRound(shown?.encounter);
  return (
    <>
      <TableTopBar
        tableName={adventure && adventure !== table.name ? `${table.name}, ${adventure}` : table.name}
        mode={isGameMode(mode) ? mode : undefined}
        clock={
          view && clock ? (
            <>
              <Tooltip content={clock.tooltip}>
                <span className={styles.clockWrap} tabIndex={0}>
                  <GameClock
                    time={clock.time}
                    daytime={clock.daytime}
                    round={(mode === 'battle' || mode === 'tactical') && round !== null ? round : undefined}
                  />
                </span>
              </Tooltip>
              <TopBarSupplies />
              <RestOwed />
            </>
          ) : undefined
        }
        actions={
          referee ? (
            <span className={styles.lens}>
              <Switch
                label="Referee lens"
                checked={lens}
                labelPosition="start"
                onCheckedChange={(checked) => setPreference('refereeLens', checked)}
              />
            </span>
          ) : undefined
        }
        presence={
          noReferee ? (
            <FriendsControl />
          ) : (
            <AvatarStack
              max={6}
              fit
              users={members.map((m) => ({
                id: m.user_id,
                name: m.name,
                color: m.color,
                presence: m.online ? 'online' : 'offline',
                referee: m.role === 'referee',
              }))}
            />
          )
        }
        menu={
          <DropdownMenu
            align="end"
            trigger={<IconButton icon="menu" label={noReferee ? 'Game menu' : 'Table menu'} />}
            items={items}
          />
        }
      />
      {undo && state && <UndoVisit state={state} close={() => setUndo(false)} />}
      {menu.dialogs}
      <InviteDialog />
      <ConfirmDialog
        open={confirm === 'end'}
        onOpenChange={(open) => !open && setConfirm(null)}
        {...RETURN_TO_LOBBY_CONFIRM}
        tone="danger"
        onConfirm={end}
      />
    </>
  );
}
