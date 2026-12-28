import { CountryMap } from '@/features/referee/wilderness/RefereeMap';
import { useEffect, useRef, useState } from 'react';
import {
  somethingInFront,
  useAction,
  useFeed,
  useMapBus,
  useNoReferee,
  useShortcut,
  useShownGame,
  useShownMode,
  useTableStore,
  type ActionDefinition,
} from '@/app';
import {
  hexDirectionLabel,
  type CursorAct,
  type HexMapControls,
  type MapCover,
  type MapInset,
} from '@/hexmap';
import { crossedCountry, eventsAt } from './arrival';
import { useDirection } from './direction';

/** What Enter does on the cursor's hex, for the list of keys. */
function actLabel(act: CursorAct): string | null {
  if (act.kind === 'choose')
    return act.move.rounds == null
      ? `Choose ${hexDirectionLabel(act.move.direction).toLowerCase()}`
      : 'Choose this direction';
  return act.kind === 'inspect' ? 'Inspect this hex' : null;
}

/** An entry in the list of keys for keys that the map handles itself. */
function MapKey({ id, label, display }: { id: string; label: string; display: string[][] }) {
  useShortcut({
    id: `hexmap.${id}`,
    keys: '',
    label,
    group: 'Map',
    listOnly: true,
    display,
    run: () => {},
  });
  return null;
}

/** Runs an act that opens something over the map, once the palette that it was chosen from has gone. */
function onceClear(run: () => void, tries = 60) {
  requestAnimationFrame(() => {
    if (tries > 0 && somethingInFront()) onceClear(run, tries - 1);
    else run();
  });
}

/** An act of the map in the command palette. */
function MapAct({ id, ...definition }: ActionDefinition) {
  useAction({ id: `hexmap.${id}`, group: 'Map', ...definition });
  return null;
}

/** The keys of the two tools that this map has, in a game with no referee, whose screen has no rail of tools. */
function ToolKeys() {
  const setTool = useMapBus((s) => s.setTool);
  useShortcut({
    id: 'map.tool.select',
    keys: 'v',
    label: 'Select',
    group: 'Map',
    onPage: true,
    run: () => setTool('select'),
  });
  useShortcut({
    id: 'map.tool.pan',
    keys: 'h',
    label: 'Pan the map',
    group: 'Map',
    onPage: true,
    run: () => setTool('pan'),
  });
  // The next map can have no button or key that puts the tool away.
  useEffect(() => () => setTool('select'), [setTool]);
  return null;
}

/**
 * The map of the country, which fills the stage while the party is outdoors, in every mode. The party chooses its
 * direction on it while it travels. In an encounter and behind the range screen it only shows.
 *
 * @param inset - The strips of the stage that the place bar and the cards cover on a phone.
 * @param cover - The card in the stage's top corner on a wider screen, or `null`.
 */
export function HexStage({ inset, cover = null }: { inset?: MapInset; cover?: MapCover | null }) {
  const { view } = useShownGame();
  const mode = useShownMode();
  const feed = useFeed();
  const session = useTableStore((s) => s.game?.session_id ?? null);
  const revision = useTableStore((s) => s.game?.revision ?? null);
  const referee = !useNoReferee();
  const tool = useMapBus((s) => s.tool);
  const setTool = useMapBus((s) => s.setTool);
  const map = useRef<HexMapControls>(null);
  const { moves, chosen, choose } = useDirection();
  const [cursor, setCursor] = useState<{ act: CursorAct | null; readable: boolean }>({
    act: null,
    readable: true,
  });
  const travel = view?.travel ?? null;
  if (travel === null) return null;
  const traveling = mode === 'traveling';
  // The entry stands for the pan tool's too, which has the same label.
  const enter = cursor.act === null ? null : actLabel(cursor.act);
  return (
    <>
      <CountryMap
        stage
        // A restored save is another game, whose map opens anew.
        key={session}
        chart={travel.chart}
        at={travel.at}
        crossedPercent={travel.crossed_percent}
        moves={traveling ? moves : undefined}
        chosen={traveling ? (chosen?.direction ?? null) : null}
        onChoose={choose}
        daytime={view?.daytime !== false}
        panning={tool === 'pan'}
        glides={crossedCountry(eventsAt(feed, session, revision))}
        onCursorAct={(act, readable) => setCursor({ act, readable })}
        inset={inset}
        cover={cover}
        controls={map}
      />
      <MapKey id="cursor" label="Move the cursor" display={[['Arrow keys']]} />
      <MapKey id="pan" label="Pan the map" display={[['H'], ['Shift', 'Arrow keys']]} />
      {enter !== null && <MapKey id="enter" label={enter} display={[['Enter']]} />}
      <MapKey id="menu" label="Hex menu" display={[['Shift', 'F10']]} />
      <MapKey id="zoom-in" label="Zoom in" display={[['+']]} />
      <MapKey id="zoom-out" label="Zoom out" display={[['−']]} />
      <MapKey id="fit" label="Fit the map" display={[['0']]} />
      <MapKey id="centre" label="Centre on the party" display={[['C']]} />
      <MapKey id="reset" label="Reset cursor" display={[['Esc']]} />
      {!referee && <ToolKeys />}
      <MapAct id="select" label="Select" icon="pointer" shortcut="v" run={() => setTool('select')} />
      <MapAct id="pan" label="Pan the map" icon="hand" shortcut="h" run={() => setTool('pan')} />
      <MapAct
        id="inspect"
        label="Inspect a hex"
        icon="info"
        disabled={!cursor.readable}
        disabledReason="Unknown hex"
        run={() => onceClear(() => map.current?.inspect())}
      />
      <MapAct
        id="menu"
        label="Hex menu"
        icon="more"
        shortcut="shift+f10"
        run={() => onceClear(() => map.current?.openMenu())}
      />
      <MapAct id="zoom-in" label="Zoom in" icon="zoom-in" shortcut="+" run={() => map.current?.zoomIn()} />
      <MapAct
        id="zoom-out"
        label="Zoom out"
        icon="zoom-out"
        shortcut="-"
        run={() => map.current?.zoomOut()}
      />
      <MapAct id="fit" label="Fit the map" icon="maximize" shortcut="0" run={() => map.current?.fit()} />
      <MapAct
        id="centre"
        label="Centre on the party"
        icon="target"
        shortcut="c"
        run={() => map.current?.centreOnParty()}
      />
    </>
  );
}
