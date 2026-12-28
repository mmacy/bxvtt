/**
 * Some referee commands show the players the true class of a companion who hides it, and the players can't unlearn it:
 * giving a player their orders, hiring them, making them a player character, and adding them to the party of a game whose
 * players control companions. The panel asks before it sends one, whichever form it comes from.
 */
import type { TextContext } from '@bxvtt/shared/text';
import { castName, possessive } from '@bxvtt/shared/text';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  RevealClassDialog,
  revealSentence,
  useAdventureDocument,
  useGame,
  useIsDisguised,
  useRefereeState,
  useTextContext,
  type Disguise,
  type GameCommand,
} from '@/app';
import { ConfirmDialog } from '@/ui';
import { asAdventure, className, type Adventure } from './model/adventure';

/** Commands that show a companion's whole sheet to a player. */
const SHOWS_THE_SHEET = new Set(['grant_control', 'set_retainer', 'make_player_character']);

/** Someone whose true class a command would show: a companion in the party, or a character who joins. */
type Reveal =
  | { kind: 'member'; memberId: string }
  | { kind: 'joiner'; characterRef: string; name: string; disguise: Disguise };

function isCommand(value: unknown): value is GameCommand {
  return (
    typeof value === 'object' &&
    value !== null &&
    'command_type' in value &&
    typeof value.command_type === 'string'
  );
}

/** A command and every command it runs: one that waits for the encounter to end, or the rewards of a quest. */
function withInner(command: GameCommand, adventure: Adventure | null): GameCommand[] {
  if (command.command_type === 'hold_until_encounter_ends' && isCommand(command.command))
    return [command.command];
  if (command.command_type === 'complete_quest' && command.grant_rewards === true) {
    const quest = adventure?.quests.find((entry) => entry.id === command.quest_id);
    return [command, ...(quest?.rewards ?? []).filter(isCommand)];
  }
  return [command];
}

/** The class a character hides and the class the players see, or `null` for a character who hides nothing. */
export function castDisguise(character: { class_id: string; appears_as?: string | null }): Disguise | null {
  const seen = character.appears_as ?? null;
  if (seen === null || seen === character.class_id) return null;
  return { shown: className(seen), truth: className(character.class_id) };
}

/**
 * Whether a companion's first orders come from a player in this game, who then sees their whole sheet. Nobody who joins
 * such a game is disguised.
 */
export function usePlayersControlCompanions(): boolean {
  return useGame()?.ruleset?.companion_control === 'player';
}

function revealsOf(
  commands: readonly GameCommand[],
  game: {
    adventure: Adventure | null;
    joined: Readonly<Record<string, string>>;
    playersControl: boolean;
    isDisguised: (memberId: string) => boolean;
    ctx: TextContext;
  },
): Reveal[] {
  const reveals = new Map<string, Reveal>();
  for (const command of commands.flatMap((entry) => withInner(entry, game.adventure))) {
    const { command_type: type, member_id: memberId, character_ref: ref } = command;
    if (SHOWS_THE_SHEET.has(type) && typeof memberId === 'string' && game.isDisguised(memberId))
      reveals.set(memberId, { kind: 'member', memberId });
    if (!game.playersControl || type !== 'join_party' || typeof ref !== 'string') continue;
    const character = game.adventure?.characters?.find((entry) => entry.id === ref);
    const disguise = character === undefined ? null : castDisguise(character);
    if (disguise !== null && !Object.hasOwn(game.joined, ref))
      reveals.set(`ref:${ref}`, {
        kind: 'joiner',
        characterRef: ref,
        name: castName(ref, game.ctx),
        disguise,
      });
  }
  return [...reveals.values()];
}

type Confirm = (commands: readonly GameCommand[]) => Promise<boolean>;

const GuardContext = createContext<Confirm>(() => Promise.resolve(true));

/** Asks before a command shows the players a companion's true class. Wrap the referee panel in it. */
export function RevealGuardProvider({ children }: { children: ReactNode }) {
  const state = useRefereeState();
  const document = useAdventureDocument().data;
  const playersControl = usePlayersControlCompanions();
  const isDisguised = useIsDisguised();
  const ctx = useTextContext();
  const [asking, setAsking] = useState<Reveal | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const confirm = useCallback<Confirm>(
    async (commands) => {
      const reveals = revealsOf(commands, {
        adventure: asAdventure(document),
        joined: state?.joined_characters ?? {},
        playersControl,
        isDisguised,
        ctx,
      });
      for (const reveal of reveals) {
        const ok = await new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setAsking(reveal);
        });
        resolver.current = null;
        setAsking(null);
        if (!ok) return false;
      }
      return true;
    },
    [document, state, playersControl, isDisguised, ctx],
  );

  // Only the first answer counts, so a dialog that confirms and then closes has agreed.
  const settle = useCallback((ok: boolean) => resolver.current?.(ok), []);

  // The question is moot once the players see the class another way, such as from another referee's command. The command
  // may no longer fit either, so it isn't sent.
  const moot = asking?.kind === 'member' && !isDisguised(asking.memberId);
  useEffect(() => {
    if (moot) settle(false);
  }, [moot, settle]);

  // Nor is a question about one game answered in another, such as after a restored save.
  const session = useGame()?.session_id;
  useEffect(() => () => settle(false), [session, settle]);

  const dialog = {
    open: true,
    onOpenChange: (open: boolean) => {
      if (!open) settle(false);
    },
    onConfirm: () => settle(true),
  };
  return (
    <GuardContext.Provider value={confirm}>
      {children}
      {asking?.kind === 'member' && (
        <RevealClassDialog key={asking.memberId} memberId={asking.memberId} {...dialog} />
      )}
      {asking?.kind === 'joiner' && (
        <ConfirmDialog
          key={asking.characterRef}
          title={`Show ${possessive(asking.name)} true class?`}
          description={revealSentence(asking.name, asking.disguise)}
          confirmLabel="Show class"
          tone="danger"
          {...dialog}
        />
      )}
    </GuardContext.Provider>
  );
}

/** Asks the referee before sending commands that show a hidden class. Resolves to whether to send. */
export function useRevealGuard(): Confirm {
  return useContext(GuardContext);
}
