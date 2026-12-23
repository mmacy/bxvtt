import { useState } from 'react';
import {
  formatShortcut,
  getApi,
  useApiAction,
  useBattleRound,
  useCombatStage,
  useIsReferee,
  useLensSwitch,
  useShownMode,
  useAlone,
  useMembers,
  useNoReferee,
  usePlayerView,
  usePreferences,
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
import { useTableMenu } from '@/features/lobby';
import { RETURN_TO_LOBBY_CONFIRM } from './returnToLobby';
import { useShownClock } from './clock';
import { TopBarSupplies } from './Supplies';
import styles from './table.module.css';

const GAME_MODES: readonly string[] = [
  'town',
  'exploring',
  'encounter',
  'battle',
  'tactical',
  'game_over',
  'victory',
];

/** Whether a bxapi mode is one the kit's mode badge knows. */
export function isGameMode(mode: string | null): mode is GameMode {
  return mode !== null && GAME_MODES.includes(mode);
}

/** The play screen's top bar: table name, mode, clock, referee lens, presence, and the table menu. */
export function ShellTopBar() {
  const table = useTableDetail();
  const mode = useShownMode();
  const view = usePlayerView();
  const battleRoundNow = useBattleRound();
  const playing = useCombatStage((s) => s.playing);
  const moment = useCombatStage((s) => s.moment);
  const clock = useShownClock();
  const members = useMembers();
  const noReferee = useNoReferee();
  const alone = useAlone();
  const referee = useIsReferee();
  const lens = useLensSwitch();
  const setPreference = usePreferences((s) => s.set);
  const { run } = useApiAction();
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

  const end = async () => {
    await run(() => getApi().endGame(table.id), {
      success: 'Returned to lobby',
      errorTitle: "Couldn't end the game",
    });
  };

  // While combat plays back, the round and the clock follow the playback, so they never run ahead of the board.
  // Otherwise the round is the one the party is declaring for, as the battle board shows it.
  const round = playing && moment !== null ? moment.round : battleRoundNow;
  return (
    <>
      <TableTopBar
        tableName={table.name}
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
            </>
          ) : undefined
        }
        actions={
          referee ? (
            <Tooltip
              content="Show the full map, hidden monsters, and referee tools instead of the player view"
              shortcut={formatShortcut('shift+l')}
            >
              <span className={styles.lens}>
                <Switch
                  label="Referee lens"
                  checked={lens}
                  labelPosition="start"
                  onCheckedChange={(checked) => setPreference('refereeLens', checked)}
                />
              </span>
            </Tooltip>
          ) : undefined
        }
        presence={
          // Alone there is nobody else to show.
          alone ? undefined : (
            <AvatarStack
              label={noReferee ? `${members.length} in the game` : undefined}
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
            items={menu.items}
          />
        }
      />
      {menu.dialogs}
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
