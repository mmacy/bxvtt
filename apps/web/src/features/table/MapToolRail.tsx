import { Fragment, useEffect } from 'react';
import {
  formatShortcut,
  SiteInfo,
  useMapBus,
  usePartyLocation,
  useShortcut,
  useShownMode,
  useTableUi,
  type MapToolId,
} from '@/app';
import { useShowMap } from '@/features/referee/book';
import { ToolRail, ToolRailButton, ToolRailDivider, type IconName } from '@/ui';
import styles from './table.module.css';

/** The map tools of the rail, with their shortcut keys. */
export const MAP_TOOLS: ReadonlyArray<{
  id: MapToolId;
  icon: IconName;
  label: string;
  keys: string;
}> = [
  {
    id: 'select',
    icon: 'pointer',
    label: 'Select and move',
    keys: 'v',
  },
  {
    id: 'pan',
    icon: 'hand',
    label: 'Pan the map',
    keys: 'h',
  },
  {
    id: 'ruler',
    icon: 'ruler',
    label: 'Measure',
    keys: 'r',
  },
  { id: 'ping', icon: 'ping', label: 'Ping', keys: 'p' },
  { id: 'draw', icon: 'draw', label: 'Draw', keys: 'd' },
  { id: 'pin', icon: 'flag', label: 'Pin a note', keys: 'n' },
  { id: 'erase', icon: 'eraser', label: 'Erase', keys: 'e' },
];

/** The tools on the map of the country, which has no squares to measure and no marks to draw. */
const HEX_TOOLS: typeof MAP_TOOLS = MAP_TOOLS.flatMap((tool) =>
  tool.id === 'select' ? [{ ...tool, label: 'Select' }] : tool.id === 'pan' ? [tool] : [],
);

/** The tools for friends, at a game with no referee: they show each other the map. */
const FRIEND_TOOLS = MAP_TOOLS.filter(
  (tool) => tool.id === 'ruler' || tool.id === 'ping' || tool.id === 'draw' || tool.id === 'erase',
);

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
    onPage: true,
    run: () => {
      showMap();
      setTool(toggle && useMapBus.getState().tool === id ? 'select' : id);
    },
  });
  return null;
}

/**
 * The tool rail. In a dungeon it holds the map tools, which the map reads from `useMapBus`, and outdoors the two that the
 * map of the country has. Everywhere else it keeps only its footer, so the rules reference button stays in the same place on every screen of play. The link to
 * the documentation and the version sit under the rail, outside the toolbar, because they aren't tools.
 */
export function MapToolRail({ mapTools = true }: { mapTools?: boolean }) {
  const tool = useMapBus((s) => s.tool);
  const setTool = useMapBus((s) => s.setTool);
  const openCompendium = useTableUi((s) => s.openCompendium);
  const showMap = useShowMap();
  const outdoors = usePartyLocation()?.kind === 'wilderness';
  const mode = useShownMode();
  const onHexMap = outdoors && (mode === 'traveling' || mode === 'encounter' || mode === 'battle');
  const tools = mapTools ? MAP_TOOLS : onHexMap ? HEX_TOOLS : [];
  // A tool that this map doesn't have, left over from the last one, would have no button to put it away.
  const stray = onHexMap && !HEX_TOOLS.some((t) => t.id === tool);
  useEffect(() => {
    if (stray) setTool('select');
  }, [stray, setTool]);
  return (
    <div className={styles.rail}>
      <ToolRail
        aria-label={tools.length > 0 ? 'Map tools' : 'Table tools'}
        footer={
          <ToolRailButton icon="book" label="Rules reference" shortcut="B" onClick={() => openCompendium()} />
        }
      >
        {tools.map((t, index) => (
          <Fragment key={t.id}>
            {index === 3 && <ToolRailDivider />}
            <ToolShortcut id={t.id} label={t.label} keys={t.keys} />
            <ToolRailButton
              icon={t.icon}
              label={t.label}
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
