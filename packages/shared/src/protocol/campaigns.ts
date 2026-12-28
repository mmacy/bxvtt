import { z } from 'zod';
import { ListedAdventure } from './adventures';

const number = z.int().nonnegative();
const version = z.string().min(1).max(128);
export const GoOnRequest = z.strictObject({
  game_number: number,
  adventure: z.string().min(1).max(512),
  version,
});
export const QuestionAnswer = z.strictObject({ version, answer: z.enum(['agree', 'refuse', 'withdraw']) });
export const RetryActRequest = z.strictObject({ game_number: number, attempt: number });
export type GoOnRequest = z.infer<typeof GoOnRequest>;
export type QuestionAnswer = z.infer<typeof QuestionAnswer>;

const Loss = z.discriminatedUnion('code', [
  z.object({ code: z.literal('leaves'), adventure: z.string(), resumes: z.boolean() }),
  z.object({ code: z.enum(['starts_over', 'saves', 'shares']), adventure: z.string() }),
  z.object({ code: z.literal('unsold'), names: z.array(z.string()) }),
  z.object({ code: z.enum(['chart', 'autosaves']) }),
  z.object({ code: z.literal('place'), next: z.boolean() }),
  z.object({ code: z.literal('waiting'), characters: z.array(z.string()), town: z.string() }),
]);
export type CampaignLoss = z.infer<typeof Loss>;
const facts = { losses: z.array(Loss), version };
const addedBy = z.object({ name: z.string(), source: z.enum(['added', 'rolled']), at: z.string() });
const Adventure = z.object({
  listing: ListedAdventure,
  status: z.enum(['new', 'unfinished', 'won']),
  current: z.boolean(),
  starts_over: z.boolean(),
  added_by: addedBy.nullable(),
  private: z.boolean(),
  journal: z.boolean(),
  fits: z.literal(false).optional(),
  leave: z.array(z.string()).optional(),
  cause: z.enum(['no_map', 'other_map', 'unplaced']).optional(),
  ...facts,
});
export type CampaignAdventure = z.infer<typeof Adventure>;
const Question = z.strictObject({
  id: z.string(),
  kind: z.literal('go_on'),
  asker: z.string(),
  ends_at: z.string(),
  waiting: z.array(z.string()),
  title: z.string(),
  added_by: z.string().nullable(),
  ...facts,
  adventure: z.string().optional(),
  confirmed: z.boolean().optional(),
  agreed: z.boolean().optional(),
});
export type CampaignQuestion = z.infer<typeof Question>;
export const CampaignState = z.strictObject({
  game_number: number,
  lasting: z.boolean(),
  visit: z
    .object({ adventure: Adventure, entry: z.object({ party: z.array(z.string()), clock_rounds: number }) })
    .nullable(),
  going_on: z.object({ can: z.boolean(), leave: z.array(z.string()), ...facts }).nullable(),
  may_ask: z.boolean(),
  asker: z.string().nullable(),
  act: z
    .object({
      id: z.string(),
      kind: z.literal('go_on'),
      attempt: number,
      asker: z.string(),
      title: z.string(),
      status: z.enum(['pending', 'failed']),
      cause: z.string().nullable(),
      may_retry: z.boolean(),
    })
    .nullable(),
  carry_on: z.null(),
  question: Question.nullable(),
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
