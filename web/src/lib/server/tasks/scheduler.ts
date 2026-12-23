import { m } from '#lib/paraglide/messages.js';
import type { AgentMessage, ModelRef, ThinkingLevel } from '#lib/pi/types';
import { announceTaskProblem } from '#lib/server/pi/alerts';
import type { LiveSession } from '#lib/server/pi/live-session';
import { findModel, getSettings } from '#lib/server/pi/runtime';
import { TASK_TAG } from '#lib/chat/tags';
import { addChatTags, createSession, getSession } from '#lib/server/pi/sessions';
import { taskRunPrompt } from '#lib/tasks/run-prompt';
import { formatRunTime, toLocalTime } from '#lib/tasks/schedule';
import { advance, dueTasks, getTask, recordRun, TaskError, type TaskRow } from './store';

const TICK_MS = 15_000;

/**
 * A due run still starts this late (the server was restarting or asleep).
 * Later than that it is skipped and reported as missed: a check meant for
 * 08:00 may be useless or harmful at noon.
 */
const GRACE_MS = 10 * 60_000;

interface SchedulerState {
	timer?: ReturnType<typeof setInterval>;
	/** Tasks with a run in progress; a task never runs twice at once. */
	running: Set<string>;
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const store = globalThis as typeof globalThis & { __kemiriAssistantScheduler?: SchedulerState };
const state: SchedulerState = (store.__kemiriAssistantScheduler ??= { running: new Set() });

export function startScheduler() {
	if (state.timer) clearInterval(state.timer);
	state.timer = setInterval(tick, TICK_MS);
	state.timer.unref?.();
	tick();
}

// After an HMR update, swap the old module's timer for one running this code.
if (state.timer) startScheduler();

export function isRunning(id: string): boolean {
	return state.running.has(id);
}

function tick() {
	const now = Date.now();
	for (const task of dueTasks(now)) {
		const due = task.nextRunAt!.getTime();
		// Synchronously, before any await, so the next tick can't pick it up again.
		advance(task, now);
		if (now - due > GRACE_MS) {
			const time = toLocalTime(due).replace('T', ' ');
			recordRun(task.id, {
				lastStatus: 'missed',
				lastError: `Missed the run at ${time}: the server wasn't running.`
			});
			announceTaskProblem(task, (locale) =>
				m.push_task_missed({ time: formatRunTime(due, locale) }, { locale })
			);
		} else if (state.running.has(task.id)) {
			console.warn(`Task ${task.id} is still running; skipping its ${toLocalTime(due)} run`);
		} else {
			runTask(task.id, due).catch((err) => console.error(`Task ${task.id} failed to start`, err));
		}
	}
}

/**
 * Sends the task's prompt to its chat (or a new one) and returns that chat's id
 * once the run has started. `scheduledFor` is unset when started by hand.
 */
export async function runTask(id: string, scheduledFor?: number): Promise<string> {
	const task = getTask(id);
	if (!task) throw new TaskError(`No task with id ${id}.`);
	if (state.running.has(id)) throw new TaskError(`"${task.title}" is already running.`);
	state.running.add(id);

	let live: LiveSession;
	try {
		live = await chatFor(task);
	} catch (err) {
		state.running.delete(id);
		const error = err instanceof Error ? err.message : String(err);
		recordRun(id, { lastRunAt: new Date(), lastStatus: 'failed', lastError: error });
		announceTaskProblem(task, (locale) => m.push_task_failed({ error }, { locale }));
		throw err;
	}

	recordRun(id, {
		lastRunAt: new Date(),
		lastSessionId: live.id,
		lastStatus: 'running',
		lastError: null
	});
	// prompt() resolves when the run settles. If the chat was busy, the prompt is
	// queued as a follow-up and this resolves at once, so the status reads done early.
	// The chain isn't awaited by anyone: without the catch a throw in `recordRun`
	// (or anywhere later) would be an unhandled rejection that stops Node.
	live.session
		.prompt(taskRunPrompt(task, scheduledFor), {
			streamingBehavior: live.session.isStreaming ? 'followUp' : undefined
		})
		.then(
			() => failureOf(live),
			(err: unknown) => {
				const message = err instanceof Error ? err.message : String(err);
				live.emit({ type: 'error', message });
				return message;
			}
		)
		.then((error) =>
			recordRun(id, { lastStatus: error ? 'failed' : 'done', lastError: error ?? null })
		)
		.finally(() => state.running.delete(id))
		.catch((err) => console.error(`Task ${id} failed while recording its outcome`, err));
	return live.id;
}

async function chatFor(task: TaskRow): Promise<LiveSession> {
	if (task.sessionId) {
		const live = await getSession(task.sessionId);
		if (live) return live;
		// The chat was deleted; carry on in a new one rather than not at all.
	}
	const wanted: ModelRef | undefined =
		task.modelProvider && task.modelId
			? { provider: task.modelProvider, id: task.modelId }
			: undefined;
	// A task without a model of its own, or with one the box no longer allows,
	// runs with the model picked for tasks in Settings.
	const defaults = (await getSettings()).uses.tasks.runs;
	const model = wanted && (await findModel(wanted)) ? wanted : defaults.model;
	const thinkingLevel = (task.thinkingLevel as ThinkingLevel | null) ?? defaults.thinkingLevel;
	const live = await createSession(model, thinkingLevel);
	live.session.setSessionName(task.title);
	addChatTags(live.id, [TASK_TAG]);
	return live;
}

/** Why the run that just settled failed, if it did. */
function failureOf(live: LiveSession): string | undefined {
	const messages = live.session.messages as unknown as AgentMessage[];
	const last = messages.findLast((message) => message.role === 'assistant');
	if (last?.stopReason === 'error') return last.errorMessage ?? 'The run failed.';
	if (last?.stopReason === 'aborted') return 'Stopped.';
	return undefined;
}
