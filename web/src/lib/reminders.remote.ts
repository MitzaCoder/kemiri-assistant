import { command, query } from '$app/server';
import * as api from '#lib/server/api/reminders';

// Changes go through the JSON API, as the Android app's do, so they work offline (`#lib/offline`).

export const getReminders = query(api.ReminderQuery, (query) => api.listReminders(query));

export const getReminderSummary = query(() => api.reminderSummary());

export const draftReminder = command(api.DraftRequest, (request) => api.draftReminder(request));
