import { error, json } from '@sveltejs/kit';
import * as v from 'valibot';
import { body, noContent } from '#lib/server/api/http';
import { db } from '#lib/server/db';
import { listDevices, revokeDevice } from '#lib/server/auth/devices';
import type { RequestHandler } from './$types';

/**
 * The owner's signed-in browsers and phones, for the Android app's Settings
 * (the web reads the same through `#lib/devices.remote`). Times are epoch
 * milliseconds, as the app keeps them.
 *
 * Both methods are private by default: the gate in `hooks.server.ts` answers
 * a request without a session, by cookie or by bearer token (AUTH.md).
 */

export const GET: RequestHandler = ({ locals }) => {
	if (!locals.user || !locals.session) error(401, 'Unauthorized');
	return json({
		devices: listDevices(db, locals.user.id, locals.session.id).map((device) => ({
			id: device.id,
			current: device.current,
			userAgent: device.userAgent,
			ipAddress: device.ipAddress,
			createdAt: device.createdAt.getTime(),
			updatedAt: device.updatedAt.getTime(),
			expiresAt: device.expiresAt.getTime()
		}))
	});
};

/** Signs one device out. This one signs out with `/api/auth/sign-out` instead. */
export const DELETE: RequestHandler = async ({ request, locals }) => {
	if (!locals.user || !locals.session) error(401, 'Unauthorized');
	const { id } = await body(request, v.object({ id: v.pipe(v.string(), v.minLength(1)) }));
	if (id === locals.session.id) error(400, 'Sign out on this device instead.');
	if (!revokeDevice(db, locals.user.id, id)) error(404, 'No such device');
	return noContent();
};
