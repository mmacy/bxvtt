/**
 * The key list of a battle on the grid, for the "Keyboard shortcuts" dialog. Every key of the battle screen is
 * listed here once, in the spec's words, whether a button, the board, or a handler registers it. Entries that
 * another component registers with the same label stand in for it, so the dialog lists a key once. The list shows
 * only while the stage is mounted, which is while the mode is `tactical`.
 */
import { useShortcut } from '@/app';
import { useTacticalView } from './hooks';

const GROUP = 'Battle';

function Key({
  id,
  label,
  keys,
  display,
}: {
  id: string;
  label: string;
  keys: string;
  display?: string[][];
}) {
  useShortcut({
    id: `tactical.help.${id}`,
    keys,
    label,
    group: GROUP,
    listOnly: true,
    display,
    run: () => {},
  });
  return null;
}

/** Registers the dialog's entries. Renders nothing. */
export function BattleKeys() {
  // The list ends with the battle, though the board stays on screen under the summary.
  if (useTacticalView() === null) return null;
  return (
    <>
      <Key id="select" keys="1" label="Select a character by marching order" display={[['1 to 9']]} />
      <Key id="next" keys="a" label="Select your next character with something to do" />
      <Key id="board" keys="m" label="Go to the board" />
      <Key id="arrows" keys="arrowup" label="Move the board's cursor" display={[['Arrow keys']]} />
      <Key id="enter" keys="enter" label="Move or attack at the cursor, or cast" />
      <Key id="menu" keys="shift+f10" label="Show every choice at the cursor" />
      <Key id="target-next" keys="t" label="Next creature to attack or choose" />
      <Key id="target-previous" keys="shift+t" label="Previous creature to attack or choose" />
      <Key id="space" keys="space" label="Choose or unchoose a target" />
      <Key id="end" keys="e" label="End the selected character's turn" />
      <Key id="end-party" keys="shift+e" label="End the party's turn" />
      <Key id="delay" keys="d" label="Delay the selected character's turn" />
      <Key id="nothing" keys="n" label="Nothing this round for the selected character" />
      <Key id="start" keys="mod+enter" label="Start the round" />
      <Key id="escape" keys="escape" label="Cancel, or skip the monsters' turns" />
      <Key id="pan" keys="shift+arrowup" label="Pan the board" display={[['Shift', 'Arrow keys']]} />
      <Key id="zoom" keys="+" label="Zoom in, zoom out" display={[['Plus'], ['Minus']]} />
      <Key id="fit" keys="0" label="Show the whole battlefield" />
      <Key id="centre" keys="c" label="Centre on the selected character" />
      <Key id="follow" keys="f" label="Follow the fight" />
    </>
  );
}
