import type { SubagentInfo, UiRequest } from '#lib/pi/types';
import { duration } from './time';

/**
 * A child as the panel shows it: the child's own `SubagentInfo`, plus the
 * derived bits the panel needs and the mapping from the chat's open questions
 * to "Waiting for you".
 */
export interface SubagentView extends SubagentInfo {
	/** This child's guard question is open, so the panel marks it. */
	waiting: boolean;
	/** `workingMs` formatted (`0.8s`, `1m 20s`). */
	workingTime: string;
}

/** The children in the panel's order, marking the one each open question waits on. */
export function subagentViews(
	subagents: readonly SubagentInfo[],
	waiting: ReadonlySet<string> = new Set()
): SubagentView[] {
	return subagents.map((info) => ({
		...info,
		waiting: waiting.has(info.id),
		workingTime: duration(info.workingMs)
	}));
}

/** The child ids the chat's open guard questions name, for `subagentViews`. */
export function waitingSubagents(requests: readonly UiRequest[]): Set<string> {
	return new Set(
		requests.flatMap((request) =>
			request.method === 'confirm' && request.subagentId ? [request.subagentId] : []
		)
	);
}
