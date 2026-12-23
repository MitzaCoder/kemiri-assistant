import type { ModelRef, ThinkingLevel } from '#lib/pi/types';

/** When a task runs: once at a wall-clock time, or on a cron pattern (both in `TIME_ZONE`). */
export type TaskSchedule = { kind: 'once'; at: string } | { kind: 'cron'; cron: string };

export type TaskStatus = 'running' | 'done' | 'failed' | 'missed';

/** A scheduled task as the browser sees it. Times are epoch milliseconds. */
export interface TaskInfo {
	id: string;
	title: string;
	prompt: string;
	schedule: TaskSchedule;
	/** The chat every run continues; unset when each run starts a new chat. */
	sessionId?: string;
	model?: ModelRef;
	thinkingLevel?: ThinkingLevel;
	enabled: boolean;
	nextRunAt?: number;
	lastRunAt?: number;
	lastSessionId?: string;
	lastStatus?: TaskStatus;
	lastError?: string;
	running: boolean;
}

/** What the tasks page and the agent tools send to create or change a task. */
export interface TaskInput {
	title: string;
	prompt: string;
	schedule: TaskSchedule;
	/** Null starts a new chat for every run. */
	sessionId: string | null;
	model?: ModelRef;
	thinkingLevel?: ThinkingLevel;
	enabled?: boolean;
}
