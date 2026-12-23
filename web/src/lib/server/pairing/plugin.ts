import { createAuthEndpoint, APIError } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import type { BetterAuthPlugin } from 'better-auth';
import * as v from 'valibot';
import { ensureOwner } from '../auth/owner';
import { PAIR_ENDPOINT } from './constants';
import type { SqliteStore } from './store';
import { consumePairingToken } from './tokens';

/**
 * `POST /api/auth/pair` (AUTH.md): the exchange a pairing link makes. It is a
 * better-auth endpoint so its answer is an ordinary session: the cookie for a
 * browser and, through the bearer plugin, `set-auth-token` for the Android app.
 *
 * A token that is wrong, used or expired is a `401` and leaves no trace; the
 * rate limiter keeps guessing cheap (see `#lib/server/auth/options`).
 */
export function pairingPlugin({ store }: { store: SqliteStore }): BetterAuthPlugin {
	return {
		id: 'kemiri-assistant-pairing',
		endpoints: {
			pair: createAuthEndpoint(
				PAIR_ENDPOINT,
				{
					method: 'POST',
					body: v.object({
						// The link's fragment: base64url, but never trusted to be.
						token: v.pipe(v.string(), v.minLength(1)),
						/** What the device calls itself in Settings; unset keeps the user agent. */
						deviceName: v.optional(v.pipe(v.string(), v.maxLength(200)))
					})
				},
				async (ctx) => {
					if (!consumePairingToken(store, ctx.body.token))
						throw new APIError('UNAUTHORIZED', {
							message: 'This pairing link is wrong, used or expired.'
						});

					const owner = await ensureOwner(ctx.context.internalAdapter);
					const session = await ctx.context.internalAdapter.createSession(
						owner.id,
						false,
						ctx.body.deviceName ? { userAgent: ctx.body.deviceName } : undefined
					);
					await setSessionCookie(ctx, { session, user: owner });
					return ctx.json({ token: session.token, user: { id: owner.id, name: owner.name } });
				}
			)
		}
	};
}
