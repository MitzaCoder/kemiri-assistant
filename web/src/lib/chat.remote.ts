import { command, query } from '$app/server';
import * as v from 'valibot';
import * as chat from '#lib/server/api/chat';
import { getModelCatalog } from '#lib/server/pi/runtime';
import { listSessions } from '#lib/server/pi/sessions';

// Changes go through the JSON API, as the Android app's do, so they work offline (`#lib/offline`).
const { ChatName, SessionId, UiAnswer } = chat;

export const getModels = query(() => getModelCatalog());

export const getSessions = query(() => listSessions());

/** Stops the run. Queued messages are returned so the browser can restore them, like pi's TUI. */
export const abortRun = command(SessionId, (sessionId) => chat.abort(sessionId));

export const respondToUi = command(
	v.object({ sessionId: SessionId, requestId: v.string(), response: UiAnswer }),
	({ sessionId, requestId, response }) => chat.answerUi(sessionId, requestId, response)
);

export const renameChat = command(
	v.object({ sessionId: SessionId, name: ChatName }),
	async ({ sessionId, name }) => {
		await chat.rename(sessionId, name);
		void getSessions().refresh();
	}
);
