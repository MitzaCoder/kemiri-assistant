import type { AssistantAuth } from './options';

/**
 * The owner (AUTH.md): one better-auth user, made by the server on first start,
 * with no email and no password. Devices pair into it, and nothing on the
 * network can make another account.
 */

/** better-auth's own adapter, as the app's auth context and the CLI both expose it. */
export type OwnerAdapter = Awaited<AssistantAuth['$context']>['internalAdapter'];

/** The `user` row the sessions belong to, in better-auth's shape. */
export type Owner = Awaited<ReturnType<OwnerAdapter['listUsers']>>[number];

/**
 * The owner's placeholders: better-auth stores an email for every user, but
 * nobody signs in with one and it is never shown or mailed.
 */
const OWNER_EMAIL = 'owner@kemiri-assistant.invalid';
const OWNER_NAME = 'Owner';

/** The owner, making it the first time: idempotent, so a start and `bun run pair` can both call it. */
export async function ensureOwner(adapter: OwnerAdapter): Promise<Owner> {
	const existing = await findOwner(adapter);
	if (existing) return existing;

	try {
		return await adapter.createUser(
			{ email: OWNER_EMAIL, name: OWNER_NAME, emailVerified: true },
			// The server provisions the owner itself; better-auth's `validateUserInfo`
			// hook sees this as the method, and nothing on the network uses it.
			{ method: 'kemiri-assistant' }
		);
	} catch (err) {
		// Two starts at once: the unique email lets one of them win.
		const raced = await findOwner(adapter);
		if (raced) return raced;
		throw err;
	}
}

async function findOwner(adapter: OwnerAdapter): Promise<Owner | undefined> {
	const [found] = await adapter.listUsers(1);
	return found;
}
