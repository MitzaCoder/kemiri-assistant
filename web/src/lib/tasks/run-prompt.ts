import { formatRunTime, TIME_ZONE } from './schedule';

/**
 * The message a scheduled run sends: a bracketed header for the agent, then
 * the task's prompt. The chat recognizes it (see {@link parseTaskRun}) and
 * shows the prompt with a small label instead of the header.
 */
export function taskRunPrompt(
	task: { id: string; title: string; prompt: string },
	scheduledFor: number | undefined,
	now = Date.now()
): string {
	const trigger = scheduledFor
		? `scheduled for ${formatRunTime(scheduledFor, 'en-GB')}`
		: 'started by hand from the Tasks page';
	return (
		`[Scheduled task "${task.title}" (id ${task.id}), ${trigger}. ` +
		`It is now ${formatRunTime(now, 'en-GB')} (${TIME_ZONE}). ` +
		'The user is probably not watching: they get a notification with the first line of your ' +
		'reply, so start with the outcome. Do not do anything that needs their approval, such as ' +
		'paying; prepare it and ask for it in your reply.]\n\n' +
		task.prompt
	);
}

export interface TaskRun {
	title: string;
	id: string;
	/** The bracketed header, for a tooltip. */
	header: string;
	prompt: string;
}

const RUN = /^(\[Scheduled task "([\s\S]*?)" \(id ([0-9a-f-]{36})\), [^\]]*\])\n\n([\s\S]*)$/;

export function parseTaskRun(text: string): TaskRun | undefined {
	const match = RUN.exec(text);
	if (!match) return undefined;
	return { header: match[1], title: match[2], id: match[3], prompt: match[4] };
}
