import { query } from '$app/server';
import { getSettings as read } from '#lib/server/pi/runtime';

// Changes go through the JSON API, as the Android app's do, so they work offline (`#lib/offline`).
export const getSettings = query(() => read());
