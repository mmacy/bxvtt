import { useState } from 'react';
import {
  useFeed,
  useMapBus,
  useNoReferee,
  useShortcut,
  useShownGame,
  useShownMode,
  useTableStore,
} from '@/app';
import { HexMap, hexDirectionLabel, type CursorAct, type MapCover, type MapInset } from '@/hexmap';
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
  const { moves, chosen, choose } = useDirection();
  const [act, setAct] = useState<CursorAct | null>(null);
  const travel = view?.travel ?? null;
  if (travel === null) return null;
  const traveling = mode === 'traveling';
  // The entry stands for the pan tool's too, which has the same label.
  const panKeys = [...(referee ? [['H']] : []), ['Shift', 'Arrow keys']];
  const enter = act === null ? null : actLabel(act);
  return (
    <>
      <HexMap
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
        onCursorAct={setAct}
        inset={inset}
        cover={cover}
      />
      <MapKey id="cursor" label="Move the cursor" display={[['Arrow keys']]} />
      <MapKey id="pan" label="Pan the map" display={panKeys} />
      {enter !== null && <MapKey id="enter" label={enter} display={[['Enter']]} />}
      <MapKey id="zoom-in" label="Zoom in" display={[['+']]} />
      <MapKey id="zoom-out" label="Zoom out" display={[['−']]} />
      <MapKey id="fit" label="Fit the map" display={[['0']]} />
      <MapKey id="centre" label="Centre on the party" display={[['C']]} />
      <MapKey id="reset" label="Reset cursor" display={[['Esc']]} />
    </>
  );
}
