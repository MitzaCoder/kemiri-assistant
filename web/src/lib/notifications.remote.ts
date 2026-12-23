import { query } from '$app/server';
import * as api from '#lib/server/api/notifications';

export const getNotifications = query(api.NotificationQuery, (query) =>
	api.listNotifications(query)
);

export const getTriageState = query(() => api.triageState());
