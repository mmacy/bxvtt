/**
 * Everything that opens over the page either closes when the table's game changes, or is on a list here with the reason
 * that it can stay. A restored save puts another game under what is open, and its buttons would then act on that game.
 */
import { describe, expect, it } from 'vitest';

/** Each source file of the app that isn't a test or part of the gallery, by its path from `src`. */
const sources = Object.entries(
  import.meta.glob<string>('/src/**/*.tsx', { query: '?raw', import: 'default', eager: true }),
)
  .map(([path, source]) => [path.replace('/src/', ''), source] as const)
  .filter(([path]) => !path.endsWith('.test.tsx') && !path.includes('gallery/'));

/** The files that match, by path. */
const files = (pattern: RegExp) =>
  sources.flatMap(([path, source]) => (pattern.test(source) ? [path] : [])).sort();

/** Portals whose content holds no control that gives an order, so a new game changes nothing about them. */
const HOLDS_NO_ORDER: Record<string, string> = {
  'ui/components/ControlHelp.tsx': 'the text of a tooltip',
  'ui/layout/TableLayout.tsx': 'a live region',
  'features/combat/EncounterItems.tsx': 'a live region',
  'features/referee/book/PlayBook.tsx': 'the module reader, which reads the adventure',
  'features/referee/book/LobbyBook.tsx': 'the module reader, before any game',
};

/** Windows with `stays`: what each holds, and what ends a choice in it. */
const STAYS: Record<string, string> = {
  'app/shortcuts.tsx': 'the list of keyboard shortcuts, which has no buttons',
  'features/compendium/Compendium.tsx': 'the rules reference',
  'features/friends/Invite.tsx': 'the invite link, which belongs to the table',
  'features/home/ProfileDialogs.tsx': "the person's own profile",
  'features/home/ReturnLinkDialog.tsx': "the person's own return link",
  'features/home/SoundMotionDialog.tsx': 'settings of this browser',
  'features/lobby/TableMenu.tsx': 'the versions and the licence',
  'features/lobby/TableSettingsDialog.tsx':
    'settings of the table; its questions are windows of their own, which close',
  'features/referee/SavesDialog.tsx':
    'the list of saves; the question about a restore closes and is forgotten',
  'features/referee/book/BookDrawer.tsx': 'the module reader',
  'features/wizard/CharacterWizard.tsx': 'a new character, which AddCharacter asks about again',
  'ui/layout/TableLayout.tsx': 'the panels on a phone, whose choices have the game as their key',
};

describe('what opens over the page', () => {
  it('closes with the game, or holds no order', () => {
    const portals = files(/\.Portal\b|createPortal\(/);
    expect(portals).toContain('ui/components/CommandPalette.tsx');
    const closes = files(/useCloseWithScope\(/);
    expect(
      portals.filter((path) => !closes.includes(path) && !(path in HOLDS_NO_ORDER)),
      'Call useCloseWithScope in each of these, or say in HOLDS_NO_ORDER why it can stay.',
    ).toEqual([]);
    expect(Object.keys(HOLDS_NO_ORDER).filter((path) => !portals.includes(path))).toEqual([]);
  });

  it('comes from the kit', () => {
    // A feature that builds a window from the primitives of Radix, or from the browser's own, would miss the scope.
    const own = files(/from 'radix-ui'|<dialog\b|\spopover=("|\{?['"])/);
    expect(own.filter((path) => !path.startsWith('ui/'))).toEqual([]);
  });

  it('stays only with a reason', () => {
    const stays = files(/^\s*stays(=|$)|<[A-Z]\w*\b[^\n]*\sstays[\s/>=]/m);
    expect(
      stays.filter((path) => !(path in STAYS)),
      'Say in STAYS what each of these holds, and what ends a choice about the game in it.',
    ).toEqual([]);
    expect(Object.keys(STAYS).filter((path) => !stays.includes(path))).toEqual([]);
  });
});
