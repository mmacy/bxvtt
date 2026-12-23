import { z } from 'zod';
import { LIMITS, PickableUserColor, Timestamp, UserColor, UserId, displayString } from './common';

/** A person at a table, as every member of a shared table sees them. */
export const User = z.object({
  id: UserId,
  /** The display name, or `""` for a person who hasn't chosen one. Nobody else ever sees a person with no name. */
  name: z.string(),
  color: UserColor,
  created_at: Timestamp,
});
/** A person at a table. */
export type User = z.infer<typeof User>;

/**
 * Body of `POST /api/users`: create a user, with a display name or without one. The server picks the color. A person with
 * no name can play alone. A request that would show them to someone else, such as joining a game, gets 403
 * `name_required` until they choose one with `PATCH /api/users/me`.
 */
export const CreateUserRequest = z.strictObject({
  name: displayString(LIMITS.userName).optional(),
});
/** Body of `POST /api/users`. */
export type CreateUserRequest = z.infer<typeof CreateUserRequest>;

/**
 * Response of `POST /api/users`: the new user and the secret token the browser stores. The server shows the
 * token only here. Send it as `Authorization: Bearer <token>` on every request and in the WebSocket `auth`
 * message.
 */
export const CreateUserResponse = z.object({
  user: User,
  token: z.string(),
});
/** Response of `POST /api/users`. */
export type CreateUserResponse = z.infer<typeof CreateUserResponse>;

/** Body of `PATCH /api/users/me`: change the display name, the color, or both. */
export const UpdateUserRequest = z
  .strictObject({
    name: displayString(LIMITS.userName).optional(),
    color: UserColor.refine((color) => PickableUserColor.safeParse(color).success, {
      message: 'Choose one of the available user colors.',
    }).optional(),
  })
  .refine((value) => value.name !== undefined || value.color !== undefined, {
    message: 'Provide a name, a color, or both.',
  });
/** Body of `PATCH /api/users/me`. */
export type UpdateUserRequest = z.infer<typeof UpdateUserRequest>;
