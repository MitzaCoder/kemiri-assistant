import { command, query } from '$app/server';
import { getSessions } from '#lib/chat.remote';
import * as tasks from '#lib/server/api/tasks';

const { TaskId } = tasks;

// Changes go through the JSON API, as the Android app's do, so they work offline (`#lib/offline`).
export const getTasks = query(() => tasks.listTasks());

/** Starts a run now, besides the schedule, and returns its chat. */
export const runTaskNow = command(TaskId, async (id) => {
	const sessionId = await tasks.runTaskNow(id);
	void getTasks().refresh();
	void getSessions().refresh();
	return sessionId;
});
