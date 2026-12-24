/**
 * The uses of a thing, as menu entries: what the party can do with a lever, a shrine, or a ferryman. A thing is a feature
 * of a room or of the town, and bxapi's view lists the uses on offer now with the author's label, the price, and the
 * reasons it would refuse each one. Nothing here decides a rule.
 */
import type { FeatureUseView } from '@bxvtt/shared/bxapi';
import { describeRejectionsText, featureUseLabel, lowerFirst } from '@bxvtt/shared/text';
import { featuresToUse, type GameCommand, type HereFeature } from '@/app';
import type { MenuEntry } from '@/ui';
import { cacheSnippet, joinGroups, type ActionContext } from './actions';
import { livingMembers } from './party';

/** What the uses of a thing need of it. A feature of the town has the same fields as one of a room. */
export type UsableThing = Pick<HereFeature, 'id' | 'uses'>;

/** The refusals that are about the party or the room, so they hold for every use of a thing. */
const REFUSES_ALL: ReadonlySet<string> = new Set([
  'exploration.feature.not_calm',
  'exploration.feature.nobody_able_to_act',
]);

/**
 * Why nothing can be done with a thing, when one cause holds for all its uses, such as creatures that aren't calm.
 *
 * @returns The reason in the game's words, or `null` when each use has its own answer.
 */
export function usesRefusal(ctx: Pick<ActionContext, 'text'>, thing: UsableThing): string | null {
  const shared = thing.uses.map((use) => use.rejections.find(({ code }) => REFUSES_ALL.has(code)));
  const [first] = shared;
  return first !== undefined && shared.every((rejection) => rejection !== undefined)
    ? describeRejectionsText([first], ctx.text)
    : null;
}

/**
 * One use of a thing. It is off, with the reason, while the viewer may not act for the party, which holds for every use
 * alike, and otherwise while bxapi would refuse it. When bxapi takes it from some of the members the viewer can order and not from others, it is a submenu
 * that asks who does it. Otherwise the command names nobody, and the first member who can act does it.
 *
 * @param fresh - Whether the use wasn't on offer when this browser last showed the thing.
 */
export function entryForUse(
  ctx: ActionContext,
  thing: UsableThing,
  use: FeatureUseView,
  fresh = false,
): Extract<MenuEntry, { type?: 'item' | 'submenu' }> {
  const label = featureUseLabel(use);
  const icon = 'hand';
  const reason =
    ctx.permission('use_feature', lowerFirst(use.label)).reason ??
    (use.rejections.length > 0 ? describeRejectionsText(use.rejections, ctx.text) : null);
  const description = fresh ? 'New' : null;
  if (reason !== null) return { label, icon, description, disabled: true, disabledReason: reason };
  const command: GameCommand = { command_type: 'use_feature', feature_id: thing.id, use_id: use.id };
  const members = livingMembers(ctx.view.party).filter((member) => ctx.can('use_feature', member.id));
  const rejections = (id: string) => use.member_rejections[id] ?? [];
  const able = members.filter((member) => rejections(member.id).length === 0);
  const refused = members.filter((member) => rejections(member.id).length > 0);
  if (able.length === 0 || refused.length === 0)
    return { label, icon, description, onSelect: () => ctx.run(command) };
  return {
    type: 'submenu',
    label,
    icon,
    description,
    items: [
      { type: 'label', label: 'Choose who does this' },
      ...able.map((member) => ({
        label: member.name,
        onSelect: () => ctx.run({ ...command, character_id: member.id }),
      })),
      ...refused.map((member) => ({
        label: member.name,
        disabled: true,
        disabledReason: describeRejectionsText(rejections(member.id), ctx.text),
      })),
    ],
  };
}

/** The uses of every thing where the party stands, for a menu, while the party explores. */
export function thingUseEntries(ctx: ActionContext): MenuEntry[] {
  return ctx.here?.exploring === true ? entriesForThings(ctx, featuresToUse(ctx.here)) : [];
}

/**
 * The things where the party stands that calm creatures don't keep it from. A thing out of the party's reach isn't one.
 */
export function thingsBesideCalm(ctx: ActionContext): HereFeature[] {
  return featuresToUse(ctx.here).filter((thing) => usesRefusal(ctx, thing) === null);
}

/**
 * The uses of several things, for one menu. A thing with several uses has the
 * start of its description over them, and so has each of two things whose one use has the same label.
 */
export function entriesForThings(ctx: ActionContext, things: readonly HereFeature[]): MenuEntry[] {
  const entries = (thing: HereFeature) => thing.uses.map((use) => entryForUse(ctx, thing, use));
  const plain = ({ id, uses: [use, ...others] }: HereFeature) =>
    others.length === 0 &&
    !things.some(
      (other) => other.id !== id && other.uses.length === 1 && other.uses[0]?.label === use?.label,
    );
  return joinGroups(
    things.filter(plain).flatMap(entries),
    ...things
      .filter((thing) => !plain(thing))
      .map((thing): MenuEntry[] => {
        const name = cacheSnippet(thing);
        return [...(name === null ? [] : [{ type: 'label' as const, label: name }]), ...entries(thing)];
      }),
  );
}
