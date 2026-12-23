import { command, query } from '$app/server';
import * as api from '#lib/server/api/checkins';
import { getSessions } from '#lib/chat.remote';

export const getCheckins = query(() => api.checkinOverview());

export const checkInNow = command(async () => {
	const result = await api.checkInNow();
	void getCheckins().refresh();
	void getSessions().refresh();
	return result;
});
