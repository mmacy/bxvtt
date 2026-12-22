/**
 * What a member's turn can do beyond the first commands: begin a magic option (with its confirmations and its pick),
 * open a door, hide, leave by an exit, hand an item over, wake a sleeper, and strike a body. The turn panel, the
 * board's click, and the menu of choices all call these, so each action asks the same questions and sends the same
 * command wherever the person starts it.
 */
import type {
  TacticalAttackOption,
  TacticalBodyAttackOption,
  TacticalExitOption,
  TacticalMagicOption,
  TacticalTurnPreview,
} from '@bxvtt/shared/bxapi';
import { itemNoun, memberName, spellFormName } from '@bxvtt/shared/text';
import { useCallback, useMemo } from 'react';
import { useGame, useTextContext } from '@/app';
import { useBattlePeople } from '../people';
import {
  isUnidentified,
  magicAction,
  magicKind,
  magicVerb,
  pickPlan,
  itemKindOf,
  MAGIC_PHASE,
  type MagicKind,
} from './actions';
import { pathTo } from './model';
import { attackPhase, attackVerb, leftBehind } from './tactics';
import * as confirm from './confirm';
import { usePickState, type Pick } from './pick';
import {
  partySeesUndead,
  useEncounterGroups,
  useTacticalCommands,
  useTacticalSlice,
  useTacticalView,
  usePhase,
  useWorkOf,
} from './hooks';
import { useActionCommands } from './useActions';

export interface TurnActions {
  /** Whether a command is on its way. */
  pending: boolean;
  /** Asks, then sends: a blow or a shot at a monster. */
  attack: (option: TacticalAttackOption) => void;
  /** Asks, then sends: a blow or a shot at a body. */
  strikeBody: (option: TacticalBodyAttackOption) => void;
  /** Begins a magic option: asks what needs asking, then acts at once or starts a pick. */
  chooseMagic: (option: TacticalMagicOption) => void;
  /** Hands a potion to another member to drink. */
  giveToDrink: (option: TacticalMagicOption, target: string) => void;
  hide: () => void;
  door: (door: {
    action: 'open_door' | 'close_door';
    door_side: 'north' | 'east' | 'south' | 'west';
  }) => void;
  exit: (option: TacticalExitOption) => void;
  give: (option: TacticalMagicOption, target: string) => void;
  wake: (option: TacticalMagicOption, target: string) => void;
}

/** The turn actions of one member, whose preview is given. */
export function useTurnActions(memberId: string, preview: TacticalTurnPreview | undefined): TurnActions {
  const ctx = useTextContext();
  const view = useTacticalView();
  const groups = useEncounterGroups();
  const playerView = useGame()?.view;
  const fighters = useBattlePeople();
  const phase = usePhase();
  const workOf = useWorkOf();
  const commands = useTacticalCommands();
  const actions = useActionCommands();
  // A turn older than the game offers nothing to send, so every control waits.
  const { fresh } = useTacticalSlice();
  const ask = usePickState((s) => s.ask);
  const startPick = usePickState((s) => s.startPick);

  const guardPhase = useCallback(
    (actionPhase: Parameters<typeof leftBehind>[0]['actionPhase'], verb: string, go: () => void) => {
      const passed = leftBehind({ acting: view?.acting ?? [], actor: memberId, phase, actionPhase, workOf });
      if (passed.length === 0) {
        go();
        return;
      }
      const draft = confirm.endPhases(
        passed.map((entry) => ({ phase: entry.phase, names: entry.ids.map((id) => memberName(id, ctx)) })),
        verb,
      );
      ask({ ...draft, run: go });
    },
    [view, memberId, phase, workOf, ctx, ask],
  );

  return useMemo(() => {
    const member = fighters.find(({ person }) => person.id === memberId)?.sheet;
    const name = memberName(memberId, ctx);

    const begin = (option: TacticalMagicOption, kind: MagicKind) => {
      const plan = pickPlan(option, playerView);
      const base = magicAction(memberId, option);
      if (plan.kind === 'now') {
        void actions.act(base);
        return;
      }
      const itemWord = option.item_id ? itemNoun(option.item_id, ctx) : '';
      const spell =
        option.spell_id && kind === 'cast' ? spellFormName(option.spell_id, option.reversed, ctx) : null;
      const pick: Pick = {
        kind: plan.kind,
        memberId,
        option,
        name: spell ?? (option.spell_id ? spellFormName(option.spell_id, option.reversed, ctx) : itemWord),
        base,
        // osrlib lists targets only for creatures it accepts alone. A spell that takes several has none listed, so
        // the pick offers every monster in the battle and the server's preview refuses a wrong choice.
        candidates:
          option.targets.length > 0
            ? option.targets
            : (view?.combatants ?? [])
                .filter((combatant) => combatant.side === 'monsters')
                .map((combatant) => combatant.id),
        want: plan.kind === 'multi' ? plan.want : null,
        repeat: plan.kind === 'multi' ? plan.repeat : false,
        picks: [],
        start: null,
        aimKind: plan.kind === 'aim' ? plan.rule.kind : null,
      };
      startPick(pick);
    };

    const chooseMagic = (option: TacticalMagicOption) => {
      const kind = magicKind(option, itemKindOf(member, option.item_id, ctx));
      const go = () => guardPhase(MAGIC_PHASE, magicVerb(kind), () => begin(option, kind));
      if (kind === 'turn_undead' && view && !partySeesUndead(view, groups)) {
        ask({ ...confirm.turnUndead(name), run: go });
      } else if (
        kind !== 'ready' &&
        option.item_id &&
        !option.spell_id &&
        isUnidentified(member, option.item_id)
      ) {
        // Readying an unidentified item doesn't use its magic, so only a use asks first.
        ask({ ...confirm.useUnknown(itemNoun(option.item_id, ctx), name), run: go });
      } else go();
    };

    const giveToDrink = (option: TacticalMagicOption, target: string) => {
      const go = () =>
        guardPhase(
          MAGIC_PHASE,
          magicVerb('give_drink'),
          () => void actions.act({ ...magicAction(memberId, option), targets: [target] }),
        );
      if (option.item_id && isUnidentified(member, option.item_id)) {
        ask({ ...confirm.useUnknown(itemNoun(option.item_id, ctx), name), run: go });
      } else go();
    };

    return {
      pending: actions.pending || commands.pending || !fresh,
      attack: (option) =>
        guardPhase(attackPhase(option), attackVerb(option), () => {
          void commands.attack(memberId, {
            target_id: option.target_id,
            weapon_id: option.weapon_id,
            ammunition_id: option.ammunition_id,
            back_stab: option.back_stab != null,
          });
        }),
      strikeBody: (option) =>
        guardPhase(attackPhase(option), attackVerb(option), () => {
          void actions.act({
            character_id: memberId,
            action: 'attack',
            targets: [option.target_id],
            ...(option.weapon_id ? { weapon_id: option.weapon_id } : {}),
            ...(option.ammunition_id ? { ammunition_id: option.ammunition_id } : {}),
          });
        }),
      chooseMagic,
      giveToDrink,
      hide: () => void actions.act({ character_id: memberId, action: 'hide' }),
      door: (door) =>
        void actions.act({ character_id: memberId, action: door.action, door_side: door.door_side }),
      exit: (option) => {
        if (!preview) return;
        const others = (view?.combatants ?? []).filter(
          (entry) => entry.side === 'party' && entry.id !== memberId && entry.able,
        );
        const draft = confirm.leaveBattle(name, others.length === 0);
        const path = pathTo(preview, option.square);
        ask({ ...draft, run: () => void commands.move(memberId, path, option.exit) });
      },
      give: (option, target) =>
        void actions.act({
          character_id: memberId,
          action: 'give_item',
          ...(option.item_id ? { item_id: option.item_id } : {}),
          targets: [target],
        }),
      wake: (_option, target) =>
        void actions.act({ character_id: memberId, action: 'wake', targets: [target] }),
    };
  }, [
    playerView,
    fighters,
    memberId,
    ctx,
    view,
    groups,
    preview,
    actions,
    commands,
    fresh,
    ask,
    startPick,
    guardPhase,
  ]);
}
