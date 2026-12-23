import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { TIME_ZONE, toLocalTime } from '#lib/tasks/schedule';

/**
 * A message written offline reaches the model late (`docs/OFFLINE.md`): it is
 * told when it was written, as its "now", "today" and "in an hour" were
 * meant then. A hidden custom message after the user's, as the location
 * note is (`location.ts`), so the cached prompt before it stays valid.
 */

/** Written this much before it arrived, a message counts as late. */
export const LATE_MS = 2 * 60_000;

function span(ms: number): string {
	const min = Math.round(ms / 60_000);
	if (min < 60) return `${min} min`;
	const h = Math.floor(min / 60);
	const rest = min % 60;
	return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** One line, short for small local models: when it was written, how late, and what to make of it. */
export function writtenNote(writtenAt: number, now = Date.now()): string {
	const at = toLocalTime(writtenAt).replace('T', ' ');
	return (
		`The user wrote this message at ${at} (${TIME_ZONE}), ${span(now - writtenAt)} before it reached you: ` +
		`their device was offline. Read "now", "today" and times they give as of when they wrote it.`
	);
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const kept = globalThis as typeof globalThis & { __kemiriAssistantWritten?: Map<string, number> };
const pending = (kept.__kemiriAssistantWritten ??= new Map());

/**
 * The message about to go to chat `sessionId` was written at `writtenAt`.
 * Only a late one is noted; a device clock ahead of the server's counts as
 * on time.
 */
export function noteWritten(sessionId: string, writtenAt: number | undefined, now = Date.now()) {
	if (writtenAt !== undefined && now - writtenAt >= LATE_MS) pending.set(sessionId, writtenAt);
	else pending.delete(sessionId);
}

/** Adds the note to the run the late message starts. */
export function writtenExtension(pi: ExtensionAPI) {
	pi.on('before_agent_start', async (_event, ctx) => {
		const id = ctx.sessionManager.getSessionId();
		const writtenAt = pending.get(id);
		if (writtenAt === undefined) return;
		pending.delete(id);
		return {
			message: {
				customType: 'kemiri-assistant-written',
				content: writtenNote(writtenAt),
				display: false
			}
		};
	});
}
