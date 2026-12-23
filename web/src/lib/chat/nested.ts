import type { NestedCall, NestedToolCall, NestedToolCalls } from '#lib/pi/types';
import { m } from '#lib/paraglide/messages.js';
import { toolSummary } from './tools';

/**
 * A nested call as the chat shows it: a codemode script's `tools.x()` call,
 * live from `NestedCall` while the script runs, or from the outer tool
 * result's `nestedCalls` once it is history. Only the call is kept (never its
 * result), so the row shows the tool and its arguments.
 */
export interface NestedCallView {
	id: string;
	name: string;
	summary: string;
	status: 'running' | 'done' | 'error' | 'waiting' | 'unfinished';
	error?: string;
	durationMs?: number;
	/** 0 for a call the outer tool made, 1 for a call that call made, … */
	depth: number;
}

/** How deep under `rootId` a nested id sits, from the ids alone (`C/1/2` is 1 under `C`). */
function depthUnder(rootId: string, id: string): number {
	return id.slice(rootId.length).split('/').filter(Boolean).length - 1;
}

const belongsUnder = (rootId: string, id: string) => id.startsWith(`${rootId}/`);

function summaryOf(name: string, args: Record<string, unknown>, cwd?: string): string {
	return toolSummary(name, args, cwd);
}

/** The script's calls while it runs, in the order they started. */
export function liveNestedCalls(
	calls: Iterable<NestedCall>,
	rootId: string,
	cwd?: string,
	waiting: ReadonlySet<string> = new Set()
): NestedCallView[] {
	return [...calls]
		.filter((call) => belongsUnder(rootId, call.id))
		.map((call) => ({
			id: call.id,
			name: call.name,
			summary: summaryOf(call.name, (call.args ?? {}) as Record<string, unknown>, cwd),
			status: waiting.has(call.id) ? 'waiting' : call.status,
			error: call.error,
			durationMs: call.durationMs,
			depth: depthUnder(rootId, call.id)
		}));
}

/** The script's calls from the result of a finished one. */
export function historyNestedCalls(
	nested: NestedToolCalls | undefined,
	rootId: string,
	cwd?: string
): NestedCallView[] {
	return (nested?.calls ?? [])
		.filter((call) => belongsUnder(rootId, call.id))
		.map((call) => viewOf(call, rootId, cwd));
}

function viewOf(call: NestedToolCall, rootId: string, cwd?: string): NestedCallView {
	return {
		id: call.id,
		name: call.name,
		summary: call.arguments
			? summaryOf(call.name, call.arguments, cwd)
			: m.nested_arguments_large({ bytes: call.argumentsBytes ?? 0 }),
		status: call.status === 'ok' ? 'done' : call.status === 'error' ? 'error' : 'unfinished',
		error: call.error,
		durationMs: call.durationMs,
		depth: depthUnder(rootId, call.id)
	};
}
