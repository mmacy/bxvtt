import type { StoredCharacter } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMyCharacters } from '@/app';
import { fixtureSnapshot, restored } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import type * as Wizard from '@/features/wizard';
import type { CharacterWizardProps } from '@/features/wizard';
import stored from '../wizard/__fixtures__/stored.json';
import { AddCharacter } from './AddCharacter';

/** The props that the panel last gave the wizard, so a test can play what the wizard does. */
let wizardProps: CharacterWizardProps | null = null;

// The wizard has its own tests. Here it stands in for the dialog.
vi.mock('@/features/wizard', async (importOriginal) => ({
  ...(await importOriginal<typeof Wizard>()),
  CharacterWizard: (props: CharacterWizardProps) => {
    wizardProps = props;
    return props.open ? <div role="dialog" aria-label="Create a character" /> : null;
  },
}));

const character = (name: string): StoredCharacter => ({
  ...(stored as unknown as StoredCharacter),
  id: `chr_${name}`,
  name,
});

beforeEach(() => {
  resetMyCharacters();
  wizardProps = null;
});

/** The panel's button for one of the viewer's characters, in town for a referee or on the way for a player. */
function setup(role: 'referee' | 'player') {
  const snapshot = fixtureSnapshot(role === 'referee' ? 'town' : 'exploring', role);
  const { game } = snapshot;
  if (game === null) throw new Error('The fixture has no game.');
  const api = createFakeApi();
  api.listCharacters.mockResolvedValue({
    items: ['Finn', 'Fenn'].map((name) => ({ ...character(name), max_hp: 6 })),
  });
  const accepted = {
    accepted: true,
    rejections: [],
    events: [],
    messages: [],
    mode: game.mode,
    ended: false,
  };
  api.addGameMember.mockImplementation(() => {
    const now = view.store.getState().game ?? game;
    return Promise.resolve({ ...accepted, revision: now.revision, game: now });
  });
  api.addToRoster.mockResolvedValue(snapshot.table);
  const view = renderWithTable(<AddCharacter mode={game.mode} />, { snapshot, api });
  const words = role === 'referee' ? 'Add a character' : 'Offer a character';
  return {
    ...view,
    api,
    words,
    brought: () => api.addGameMember.mock.calls.length + api.addToRoster.mock.calls.length,
    restore: () => act(() => view.store.setState({ game: restored(game) })),
    open: () => view.user.click(screen.getByRole('button', { name: words })),
    /** Plays the wizard storing a character. A `during` runs after the press, while the server stores it. */
    create: async (during?: () => void) => {
      const props = wizardProps;
      if (props === null) throw new Error('The panel has not rendered the wizard.');
      during?.();
      await act(async () => {
        props.onCreated(character('Fenn'));
        props.onClose();
      });
    },
  };
}

describe.each(['referee', 'player'] as const)(
  'a character that a %s creates from the party panel',
  (role) => {
    it('joins without another question', async () => {
      const { user, open, create, brought } = setup(role);
      await open();
      await user.click(await screen.findByRole('button', { name: 'Create a character' }));
      await create();
      await waitFor(() => expect(brought()).toBe(1));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each(['before the last press', 'while the server stores it'])(
      'joins no restored game by itself: a restore %s',
      async (when) => {
        const { user, api, words, open, create, brought, restore } = setup(role);
        await open();
        await user.click(await screen.findByRole('button', { name: 'Create a character' }));
        if (when === 'before the last press') {
          restore();
          // What the person made so far stays.
          expect(screen.getByRole('dialog', { name: 'Create a character' })).toBeInTheDocument();
          await create();
        } else await create(restore);
        const dialog = await screen.findByRole('dialog', { name: words });
        expect(brought()).toBe(0);
        expect(api.listCharacters.mock.calls.length).toBeGreaterThan(1);
        for (const choice of within(dialog).getAllByRole('radio')) expect(choice).not.toBeChecked();
        await user.click(within(dialog).getByRole('radio', { name: 'Fenn' }));
        await user.click(
          within(dialog).getByRole('button', { name: role === 'referee' ? 'Add to party' : 'Offer' }),
        );
        await waitFor(() => expect(brought()).toBe(1));
      },
    );
  },
);

it('forgets the chosen character when a save is restored', async () => {
  const { user, open, restore, brought } = setup('referee');
  await open();
  await user.click(await screen.findByRole('radio', { name: 'Finn' }));
  restore();
  expect(screen.queryByRole('dialog')).toBeNull();
  await open();
  expect(await screen.findByRole('radio', { name: 'Finn' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Add to party' }));
  expect(brought()).toBe(0);
});
