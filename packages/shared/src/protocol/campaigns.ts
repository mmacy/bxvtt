import type { PartyView, ChartView, AwayView } from '../bxapi';
import { z } from 'zod';
import { ListedAdventure } from './adventures';

const number = z.int().nonnegative();
const version = z.string().min(1).max(128);
export const TableQuery = z.object({ campaign: z.literal('adventures').optional() });
export type TableQuery = z.infer<typeof TableQuery>;
export const GoOnRequest = z.strictObject({
  game_number: number,
  adventure: z.string().min(1).max(512).optional(),
  version,
});
export const QuestionAnswer = z.strictObject({
  game_number: number,
  version,
  answer: z.enum(['agree', 'refuse', 'withdraw']),
});
export const RetryActRequest = z.strictObject({ game_number: number, attempt: number });
export type GoOnRequest = z.infer<typeof GoOnRequest>;
export type QuestionAnswer = z.infer<typeof QuestionAnswer>;

export const VisitRequest = GoOnRequest.extend({
  adventure: z.string().min(1).max(512),
  seed: z.int().optional(),
  name: z.string().min(1).max(200).optional(),
});
export const UndoRequest = z.strictObject({ version, game_number: number });
export const CampaignOrder = z.strictObject({ game_number: number });
export const CarryPreviewRequest = CampaignOrder.extend({
  revision: number,
  character_ids: z.array(z.string().min(1)).min(1),
});
export const CarryRequest = CarryPreviewRequest.extend({ version });
export const CampaignFileRequest = CampaignOrder.extend({
  published: z.boolean().optional(),
  placement: z.record(z.string(), z.unknown()).nullable().optional(),
}).refine((v) => v.published !== undefined || v.placement !== undefined);
export const GameFromSave = CampaignOrder.extend({
  request_id: z.string().min(1).max(128),
  host_key: z.string().optional(),
});
export const CarryLookup = z.object({
  status: z.enum(['unknown', 'ready', 'nobody']),
  revision: number,
  looking: z.boolean(),
  leaving: z.array(z.string()),
  groups: z.array(
    z.object({
      town: z.string().nullable(),
      candidates: z.array(z.object({ id: z.string(), name: z.string(), starter: z.boolean() })),
    }),
  ),
});
export type CarryLookup = z.infer<typeof CarryLookup>;
const MapCause = z.enum(['no_map', 'other_map', 'unplaced']);
const Loss = z.discriminatedUnion('code', [
  z.object({ code: z.literal('leaves'), adventure: z.string(), resumes: z.boolean() }),
  z.object({ code: z.literal('starts_over'), adventure: z.string(), cause: MapCause.optional() }),
  z.object({ code: z.enum(['saves', 'shares']), adventure: z.string() }),
  z.object({ code: z.literal('unsold'), names: z.array(z.string()) }),
  z.object({ code: z.enum(['chart', 'autosaves', 'goods', 'award']) }),
  z.object({ code: z.literal('place'), next: z.boolean() }),
  z.object({ code: z.literal('waiting'), characters: z.array(z.string()), town: z.string() }),
]);
export type CampaignLoss = z.infer<typeof Loss>;
export const CarryPreview = CarryPreviewRequest.omit({ game_number: true }).extend({
  rejections: z.array(z.string()),
  losses: z.array(Loss).optional(),
  version: version.optional(),
});
export type CarryPreview = z.infer<typeof CarryPreview>;
const facts = { losses: z.array(Loss), version };
const addedBy = z.object({ name: z.string(), source: z.enum(['added', 'rolled']), at: z.string() });
const Adventure = z.object({
  listing: ListedAdventure,
  status: z.enum(['new', 'unfinished', 'won']),
  current: z.boolean(),
  /** The open question is about this listing, which the reader already has. */
  proposed: z.literal(true).optional(),
  opened: z.boolean().optional(),
  published: z.boolean().optional(),
  placed: z.boolean().optional(),
  cause_text: z.string().optional(),
  starts_over: z.boolean(),
  added_by: addedBy.nullable(),
  private: z.boolean(),
  journal: z.boolean(),
  fits: z.literal(false).optional(),
  leave: z.array(z.string()).optional(),
  cause: MapCause.optional(),
  ...facts,
});
export type CampaignAdventure = z.infer<typeof Adventure>;
const Question = z.strictObject({
  id: z.string(),
  kind: z.enum(['go_on', 'visit', 'carry_on', 'undo', 'return', 'new_game', 'restore', 'add']),
  asker: z.string(),
  departure_only: z.literal(true).optional(),
  resumes: z.boolean().optional(),
  ends_at: z.string(),
  waiting: z.array(z.string()),
  title: z.string(),
  added_by: z.string().nullable(),
  ...facts,
  adventure: z.string().optional(),
  character_ids: z.array(z.string()).optional(),
  names: z.array(z.string()).optional(),
  leaving: z.array(z.string()).optional(),
  entry: z
    .object({ party: z.array(z.string()), clock_rounds: number, start_hour: number.nullish() })
    .optional(),
  confirmed: z.boolean().optional(),
  agreed: z.boolean().optional(),
});
export type CampaignQuestion = z.infer<typeof Question>;
export const CampaignState = z.strictObject({
  game_number: number,
  lasting: z.boolean(),
  visit: z
    .object({
      adventure: Adventure,
      entry: z.object({ party: z.array(z.string()), clock_rounds: number, start_hour: number.nullish() }),
      stuck: z.boolean(),
      may_undo: z.boolean(),
      ...facts,
    })
    .nullable(),
  going_on: z.object({ can: z.boolean(), leave: z.array(z.string()), ...facts }).nullable(),
  may_ask: z.boolean(),
  asker: z.string().nullable(),
  act: z
    .object({
      id: z.string(),
      kind: z.enum(['go_on', 'visit', 'carry_on', 'undo', 'return', 'new_game', 'restore', 'add']),
      departure_only: z.literal(true).optional(),
      attempt: number,
      asker: z.string(),
      title: z.string(),
      status: z.enum(['pending', 'failed']),
      cause: z.string().nullable(),
      may_retry: z.boolean(),
    })
    .nullable(),
  carry_on: CarryLookup.nullable(),
  lost: z.boolean().optional(),
  unavailable: z.boolean().optional(),
  last: z.object({ adventure_name: z.string(), outcome: z.string().nullable() }).nullable().optional(),
  party: z
    .custom<
      Omit<PartyView, 'members'> & { members: (PartyView['members'][number] & { user_id: string | null })[] }
    >()
    .optional(),
  companions: z.custom<PartyView['companions']>().optional(),
  waiting: z.custom<(AwayView & { user_id: string | null; town: string | null })[]>().optional(),
  clock_rounds: number.optional(),
  start_hour: number.optional(),
  map: z
    .object({
      chart: z.custom<ChartView>(),
      at: z.string().nullable(),
      town_id: z.string().nullable(),
      town_name: z.string().nullable(),
    })
    .nullable()
    .optional(),
  question: Question.nullable(),
  adventures_pending: z.literal(true).optional(),
  adventures: z.array(Adventure),
});
export type CampaignState = z.infer<typeof CampaignState>;
export const CampaignMessage = z.object({
  type: z.literal('campaign'),
  campaign: CampaignState,
  ended: z
    .object({
      id: z.string(),
      reason: z.enum(['refused', 'withdrawn', 'lapsed', 'changed', 'failed']),
      detail: z.string().optional(),
    })
    .optional(),
});
export type CampaignMessage = z.infer<typeof CampaignMessage>;
