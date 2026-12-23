import { Fragment, useEffect } from 'react';
import { formatShortcut, SiteInfo, useMapBus, useShortcut, useTableUi, type MapToolId } from '@/app';
import { useShowMap } from '@/features/referee/book';
import { ToolRail, ToolRailButton, ToolRailDivider, type IconName } from '@/ui';
import styles from './table.module.css';

/** The map tools of the rail, with their hover help and shortcut keys. */
export const MAP_TOOLS: ReadonlyArray<{
  id: MapToolId;
  icon: IconName;
  label: string;
  tooltip: string;
  keys: string;
}> = [
  {
    id: 'select',
    icon: 'pointer',
    label: 'Select and move',
    tooltip: 'Select and move: step the party, open doors, and use features',
    keys: 'v',
  },
  {
    id: 'pan',
    icon: 'hand',
    label: 'Pan the map',
    tooltip: 'Pan the map without moving the party',
    keys: 'h',
  },
  {
    id: 'ruler',
    icon: 'ruler',
    label: 'Measure',
    tooltip: 'Measure distance in squares and feet, on your screen only',
    keys: 'r',
  },
  { id: 'ping', icon: 'ping', label: 'Ping', tooltip: 'Ping a spot for everyone at the table', keys: 'p' },
  { id: 'draw', icon: 'draw', label: 'Draw', tooltip: 'Draw on the map for everyone to see', keys: 'd' },
  { id: 'pin', icon: 'flag', label: 'Pin a note', tooltip: 'Pin a note that everyone can read', keys: 'n' },
  { id: 'erase', icon: 'eraser', label: 'Erase', tooltip: 'Erase drawings from the map', keys: 'e' },
];

/** The tools for friends, at a game with no referee: they show each other the map. */
const FRIEND_TOOLS = MAP_TOOLS.filter(
  (tool) => tool.id === 'ruler' || tool.id === 'ping' || tool.id === 'draw' || tool.id === 'erase',
).map((tool) => (tool.id === 'ping' ? { ...tool, tooltip: 'Ping a spot for your friends' } : tool));

/**
 * The map's tools in a game with friends and no referee. Without a tool the pointer moves the party, so pressing the
 * tool in use puts it away.
 */
export function FriendTools() {
  const tool = useMapBus((s) => s.tool);
  const setTool = useMapBus((s) => s.setTool);
  // A tool that this strip doesn't have, left over from another table, would have no button to put it away.
  useEffect(() => {
    if (!FRIEND_TOOLS.some((t) => t.id === useMapBus.getState().tool)) setTool('select');
    return () => setTool('select');
  }, [setTool]);
  return (
    <div className={styles.rail}>
      <ToolRail aria-label="Map tools">
        {FRIEND_TOOLS.map((t) => (
          <Fragment key={t.id}>
            <ToolShortcut id={t.id} label={t.label} keys={t.keys} toggle />
            <ToolRailButton
              icon={t.icon}
              label={t.label}
              tooltip={t.tooltip}
              shortcut={formatShortcut(t.keys)[0]}
              active={tool === t.id}
              onClick={() => setTool(tool === t.id ? 'select' : t.id)}
            />
          </Fragment>
        ))}
      </ToolRail>
    </div>
  );
}

function ToolShortcut({
  id,
  label,
  keys,
  toggle = false,
}: {
  id: MapToolId;
  label: string;
  keys: string;
  /** Whether the key puts the tool away while it is in use. */
  toggle?: boolean;
}) {
  const setTool = useMapBus((s) => s.setTool);
  const showMap = useShowMap();
  useShortcut({
    id: `map.tool.${id}`,
    keys,
    label,
    group: 'Map',
    run: () => {
      showMap();
      setTool(toggle && useMapBus.getState().tool === id ? 'select' : id);
    },
  });
  return null;
}

/**
 * The tool rail. In a dungeon it holds the map tools, which the map reads from `useMapBus`. Everywhere else it
 * keeps only its footer, so the rules reference button stays in the same place on every screen of play. The link to
 * the documentation and the version sit under the rail, outside the toolbar, because they aren't tools.
 */
export function MapToolRail({ mapTools = true }: { mapTools?: boolean }) {
  const tool = useMapBus((s) => s.tool);
  const setTool = useMapBus((s) => s.setTool);
  const openCompendium = useTableUi((s) => s.openCompendium);
  const showMap = useShowMap();
  return (
    <div className={styles.rail}>
      <ToolRail
        aria-label={mapTools ? 'Map tools' : 'Table tools'}
        footer={
          <ToolRailButton
            icon="book"
            label="Rules reference"
            tooltip="Rules reference: classes, spells, monsters, equipment, and tables"
            shortcut="B"
            onClick={() => openCompendium()}
          />
        }
      >
        {mapTools &&
          MAP_TOOLS.map((t, index) => (
            <Fragment key={t.id}>
              {index === 3 && <ToolRailDivider />}
              <ToolShortcut id={t.id} label={t.label} keys={t.keys} />
              <ToolRailButton
                icon={t.icon}
                label={t.label}
                tooltip={t.tooltip}
                shortcut={formatShortcut(t.keys)[0]}
                active={tool === t.id}
                onClick={() => {
                  showMap();
                  setTool(t.id);
                }}
              />
            </Fragment>
          ))}
      </ToolRail>
      <SiteInfo layout="stack" />
    </div>
  );
}
