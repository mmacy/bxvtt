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
import { partySeesUndead } from '@bxvtt/shared/protocol';
import { itemNoun, memberName, spellFormName } from '@bxvtt/shared/text';
import { useCallback, useMemo } from 'react';
import { useTableStoreApi, useTextContext } from '@/app';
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
import { useBattleNow, type BattleNow } from './battleNow';
import { attackKey, pathTo } from './model';
import { attackPhase, attackVerb, leftBehind } from './tactics';
import * as confirm from './confirm';
import { deadOf, offersMagic, pickCandidates, usePickState, type Pick } from './pick';
import {
  useShownFighters,
  useShownGame,
  useTacticalCommands,
  useTacticalSlice,
  useTacticalView,
} from './hooks';
import { currentTurns, offersNow, useActionCommands } from './useActions';

export interface TurnActions {
  /** Whether a command is on its way. */
  pending: boolean;
  /** Asks, then sends: a blow or a shot at a monster. */
  attack: (option: TacticalAttackOption) => void;
  /** Asks, then sends: a blow or a shot at a body. */
  strikeBody: (option: TacticalBodyAttackOption) => void;
  /** Begins a magic option: asks what needs asking, then acts at once, on the target when one is named, or starts a pick. */
  chooseMagic: (option: TacticalMagicOption, target?: string) => void;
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

/** Whether a turn offers the same blow or shot at a monster. */
const offersAttack = (wanted: TacticalAttackOption) => (turn: TacticalTurnPreview | undefined) =>
  turn?.attacks.some((option) => attackKey(option) === attackKey(wanted)) ?? false;

/** Whether a turn offers the same blow or shot at a body. */
const offersBlow = (wanted: TacticalBodyAttackOption) => (turn: TacticalTurnPreview | undefined) =>
  turn?.body_attacks.some(
    (option) =>
      option.target_id === wanted.target_id &&
      option.kind === wanted.kind &&
      (option.weapon_id ?? null) === (wanted.weapon_id ?? null) &&
      (option.ammunition_id ?? null) === (wanted.ammunition_id ?? null),
  ) ?? false;

const sameExit = (a: TacticalExitOption, b: TacticalExitOption) =>
  a.exit === b.exit && a.square[0] === b.square[0] && a.square[1] === b.square[1];

/** The turn actions of one member, whose preview is given. */
export function useTurnActions(memberId: string, preview: TacticalTurnPreview | undefined): TurnActions {
  const ctx = useTextContext();
  const view = useTacticalView();
  const now = useBattleNow();
  const playerView = useShownGame()?.view;
  const fighters = useShownFighters();
  const commands = useTacticalCommands();
  const actions = useActionCommands();
  const store = useTableStoreApi();
  // A turn older than the game offers nothing to send, so every control waits.
  const { fresh } = useTacticalSlice();
  const ask = usePickState((s) => s.ask);
  const startPick = usePickState((s) => s.startPick);

  const guardPhase = useCallback(
    (
      at: BattleNow | null,
      actionPhase: Parameters<typeof leftBehind>[0]['actionPhase'],
      verb: string,
      offered: (turn: TacticalTurnPreview | undefined) => boolean,
      go: () => void,
    ) => {
      const words = (battle: BattleNow) => {
        const { view: field, turns, phase, workOf, moved } = battle;
        if (!offered(turns[memberId])) return null;
        const passed = leftBehind({ acting: field.acting, actor: memberId, phase, actionPhase, workOf });
        if (passed.length === 0) return null;
        return confirm.endPhases(
          passed.map(({ phase: left, ids }) => {
            const partly = left === 'movement' ? ids.filter((id) => moved.has(id)) : [];
            return {
              phase: left,
              names: ids.filter((id) => !partly.includes(id)).map((id) => memberName(id, battle.ctx)),
              moved: partly.map((id) => memberName(id, battle.ctx)),
            };
          }),
          verb,
        );
      };
      if (at === null || words(at) === null) go();
      else ask({ memberIds: [memberId], words, run: go });
    },
    [memberId, ask],
  );

  return useMemo(() => {
    const member = fighters.find(({ person }) => person.id === memberId)?.sheet;
    const name = memberName(memberId, ctx);

    const begin = (option: TacticalMagicOption, kind: MagicKind, target?: string) => {
      const plan = pickPlan(option, playerView);
      const base = magicAction(memberId, option);
      if (target !== undefined) {
        if (offersNow(store, memberId, option, target, true))
          void actions.act({ ...base, targets: [target] });
        return;
      }
      if (plan.kind === 'now') {
        if (offersNow(store, memberId, option)) void actions.act(base);
        return;
      }
      const itemWord = option.item_id ? itemNoun(option.item_id, ctx) : '';
      const spell =
        option.spell_id && kind === 'cast' ? spellFormName(option.spell_id, option.reversed, ctx) : null;
      // A staff that strikes offers monsters alone, so one that offers a member of the party heals.
      const healsWithStaff =
        !option.spell_id &&
        itemKindOf(member, option.item_id, ctx) === 'staff' &&
        option.targets.some((id) => fighters.some(({ person }) => person.id === id));
      const pick: Pick = {
        kind: plan.kind,
        memberId,
        option,
        name: spell ?? (option.spell_id ? spellFormName(option.spell_id, option.reversed, ctx) : itemWord),
        base,
        candidates: pickCandidates(option, view?.combatants ?? [], deadOf(playerView)),
        standing: (view?.combatants ?? []).map((combatant) => combatant.id),
        want: plan.kind === 'multi' ? plan.want : null,
        repeat: plan.kind === 'multi' ? plan.repeat : false,
        picks: [],
        start: null,
        aimKind: plan.kind === 'aim' ? plan.rule.kind : null,
        ...(healsWithStaff ? { itemSide: 'party' as const } : {}),
      };
      startPick(pick);
    };

    const chooseMagic = (option: TacticalMagicOption, target?: string) => {
      const kind = magicKind(option, itemKindOf(member, option.item_id, ctx));
      const offered = (turn: TacticalTurnPreview | undefined) => offersMagic(turn, option, target);
      const go = (at: BattleNow | null) =>
        guardPhase(at, MAGIC_PHASE, magicVerb(kind), offered, () => begin(option, kind, target));
      const unseen = (at: BattleNow) => !partySeesUndead(at.view, at.groups);
      if (kind === 'turn_undead' && now !== null && unseen(now)) {
        ask({
          memberIds: [memberId],
          words: (at) => (offered(at.turns[memberId]) && unseen(at) ? confirm.turnUndead(name) : null),
          run: go,
        });
      } else if (
        kind !== 'ready' &&
        option.item_id &&
        !option.spell_id &&
        isUnidentified(member, option.item_id)
      ) {
        // Readying an unidentified item doesn't use its magic, so only a use asks first.
        const draft = confirm.useUnknown(itemNoun(option.item_id, ctx), name);
        ask({ memberIds: [memberId], words: (at) => (offered(at.turns[memberId]) ? draft : null), run: go });
      } else go(now);
    };

    const giveToDrink = (option: TacticalMagicOption, target: string) => {
      const offered = (turn: TacticalTurnPreview | undefined) => offersMagic(turn, option, target);
      const go = (at: BattleNow | null) =>
        guardPhase(at, MAGIC_PHASE, magicVerb('give_drink'), offered, () => {
          if (offersNow(store, memberId, option, target))
            void actions.act({ ...magicAction(memberId, option), targets: [target] });
        });
      if (option.item_id && isUnidentified(member, option.item_id)) {
        const draft = confirm.useUnknown(itemNoun(option.item_id, ctx), name);
        ask({ memberIds: [memberId], words: (at) => (offered(at.turns[memberId]) ? draft : null), run: go });
      } else go(now);
    };
    /** Hands an item over, or wakes someone, which bxapi counts in the phase of magic. */
    const help = (option: TacticalMagicOption, target: string, kind: 'give' | 'wake') =>
      guardPhase(
        now,
        MAGIC_PHASE,
        magicVerb(kind),
        (turn) => offersMagic(turn, option, target),
        () => void actions.act({ ...magicAction(memberId, option), targets: [target] }),
      );

    /** Drops a choice from a menu that stayed open while the board went on to a turn that isn't on screen. */
    const whenCurrent =
      <Args extends unknown[]>(act: (...args: Args) => void) =>
      (...args: Args) => {
        if (currentTurns(store) !== null) act(...args);
      };

    return {
      pending: actions.pending || commands.pending || !fresh,
      attack: whenCurrent((option) =>
        guardPhase(now, attackPhase(option), attackVerb(option), offersAttack(option), () => {
          void commands.attack(memberId, {
            target_id: option.target_id,
            weapon_id: option.weapon_id,
            ammunition_id: option.ammunition_id,
            back_stab: option.back_stab != null,
          });
        }),
      ),
      strikeBody: whenCurrent((option) =>
        guardPhase(now, attackPhase(option), attackVerb(option), offersBlow(option), () => {
          void actions.act({
            character_id: memberId,
            action: 'attack',
            targets: [option.target_id],
            ...(option.weapon_id ? { weapon_id: option.weapon_id } : {}),
            ...(option.ammunition_id ? { ammunition_id: option.ammunition_id } : {}),
          });
        }),
      ),
      chooseMagic: whenCurrent(chooseMagic),
      giveToDrink: whenCurrent(giveToDrink),
      hide: whenCurrent(() => void actions.act({ character_id: memberId, action: 'hide' })),
      door: whenCurrent(
        (door) =>
          void actions.act({ character_id: memberId, action: door.action, door_side: door.door_side }),
      ),
      exit: whenCurrent((option) => {
        if (!preview) return;
        const words = ({ view: field, turns }: BattleNow) => {
          if (!turns[memberId]?.exits.some((entry) => sameExit(entry, option))) return null;
          const others = field.combatants.filter(
            (entry) => entry.side === 'party' && entry.id !== memberId && entry.able,
          );
          return confirm.leaveBattle(name, others.length === 0, playerView?.location.kind === 'wilderness');
        };
        const path = pathTo(preview, option.square);
        ask({ memberIds: [memberId], words, run: () => void commands.move(memberId, path, option.exit) });
      }),
      give: whenCurrent((option, target) => help(option, target, 'give')),
      wake: whenCurrent((option, target) => help(option, target, 'wake')),
    };
  }, [
    playerView,
    store,
    fighters,
    memberId,
    ctx,
    view,
    now,
    preview,
    actions,
    commands,
    fresh,
    ask,
    startPick,
    guardPhase,
  ]);
}
