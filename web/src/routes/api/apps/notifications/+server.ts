import { error, json } from '@sveltejs/kit';
import { ValiError } from 'valibot';
import { listNotifications, queryOf } from '#lib/server/api/notifications';
import type { RequestHandler } from './$types';

/** The phone's notifications, newest first, with the apps that sent them. */
export const GET: RequestHandler = ({ url }) => {
	try {
		return json(listNotifications(queryOf(url.searchParams)));
	} catch (err) {
		if (err instanceof ValiError) error(400, err.message);
		throw err;
	}
};
