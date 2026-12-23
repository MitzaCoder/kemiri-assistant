import { command, getRequestEvent, query } from '$app/server';
import * as v from 'valibot';
import { db } from '#lib/server/db';
import { listDevices, revokeDevice as revoke } from '#lib/server/auth/devices';

function signedIn() {
	const { locals } = getRequestEvent();
	if (!locals.user || !locals.session) throw new Error('Not signed in');
	return { user: locals.user, session: locals.session };
}

/** The browsers and phones signed in as the owner, newest activity first. */
export const getDevices = query(() => {
	const { user, session } = signedIn();
	return listDevices(db, user.id, session.id);
});

/** Signs one device out; the current one signs out with `authClient.signOut()` instead. */
export const revokeDevice = command(v.object({ id: v.string() }), async ({ id }) => {
	const { user, session } = signedIn();
	if (id === session.id) throw new Error('Sign out on this device instead.');
	revoke(db, user.id, id);
	await getDevices().refresh();
});
