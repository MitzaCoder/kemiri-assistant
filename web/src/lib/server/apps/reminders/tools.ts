import { StringEnum, Type } from '@earendil-works/pi-ai';
import { defineTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Reminder } from '#lib/apps/reminders/types';
import { whoOf } from '#lib/apps/notifications/types';
import { parseRunTime, TIME_ZONE, toLocalTime } from '#lib/tasks/schedule';
import { UNTRUSTED_PREFIX } from '#lib/server/pi/untrusted';
import type { ToolTrust } from '../types';
import { ReminderError, type ReminderStore } from './store';

export const SET_REMINDER = 'set_reminder';
export const LIST_REMINDERS = 'list_reminders';
export const CHANGE_REMINDER = 'change_reminder';

/**
 * Listing only reads, and marks its output untrusted when a reminder in
 * it came from notifications (`list_reminders`). Setting and changing
 * one ask in an untrusted chat: a reminder puts its text in front of
 * the user, which a planted instruction could use.
 */
export const REMINDER_TOOLS: Readonly<Record<string, ToolTrust>> = {
	[SET_REMINDER]: {},
	[LIST_REMINDERS]: { readOnly: true },
	[CHANGE_REMINDER]: {}
};

const AT = Type.String({
	description: `When: "YYYY-MM-DD HH:MM", "today HH:MM", "tomorrow HH:MM" (${TIME_ZONE}), or "+30m" / "+2h".`
});

function text(value: string) {
	return { content: [{ type: 'text' as const, text: value }], details: undefined };
}

function timeOf(value: string): number {
	const at = parseRunTime(value);
	if (at === undefined) throw new ReminderError(`Can't read the time "${value}".`);
	return at;
}

const STATUS: Record<Reminder['status'], string> = {
	suggested: 'suggested, not accepted yet',
	set: 'set',
	fired: 'went off',
	done: 'marked done',
	dismissed: 'suggestion dismissed',
	cancelled: 'cancelled'
};

/** Where it came from, as the model reads it. */
function originOf(r: Reminder, chat: string | undefined): string {
	const [first] = r.notifications;
	if (first)
		return `${r.by === 'triage' ? 'suggested from' : 'from'} ${first.app} · ${whoOf(first)}`;
	if (r.chat)
		return r.chat.id === chat ? 'set in this chat' : `set in chat "${r.chat.title ?? r.chat.id}"`;
	return 'set by the user';
}

/** One line per reminder, as `list_reminders` gives them. */
export function formatReminders(reminders: Reminder[], chat?: string): string {
	return reminders
		.map(
			(r) =>
				`- [id ${r.id}] ${toLocalTime(r.at).replace('T', ' ')}, ${STATUS[r.status]}: ${r.text} (${originOf(r, chat)})`
		)
		.join('\n');
}

/**
 * The agent's reminders: plain ones, that put a text in front of the
 * user at a time. Unlike a scheduled task (`schedule_task`) no model runs
 * when one goes off. The user sees them on the Reminders page.
 */
export function remindersExtension(store: () => ReminderStore) {
	return (pi: ExtensionAPI) => {
		pi.registerTool(
			defineTool({
				name: SET_REMINDER,
				label: 'Set reminder',
				description:
					'Remind the user of something at a time: a notification with the text goes to their phone ' +
					'and browsers, and the reminder shows on the Reminders page, linked to this chat. For work ' +
					'to do at that time (check something, then tell the user), use schedule_task instead.',
				promptSnippet: 'Remind the user of something at a time',
				promptGuidelines: [
					'Use set_reminder when the user asks to be reminded ("remind me to call Ana at 5"); write the text as a short note to the user in their language.'
				],
				parameters: Type.Object({
					text: Type.String({ description: 'What to remind the user of: a short note to them.' }),
					at: AT
				}),
				async execute(_id, params, _signal, _onUpdate, ctx) {
					const reminder = store().create({
						text: params.text,
						at: timeOf(params.at),
						by: 'chat',
						chat: {
							id: ctx.sessionManager.getSessionId(),
							title: ctx.sessionManager.getSessionName()
						}
					});
					return text(`Set.\n${formatReminders([reminder], reminder.chat?.id)}`);
				}
			})
		);

		pi.registerTool(
			defineTool({
				name: LIST_REMINDERS,
				label: 'List reminders',
				description:
					"The user's reminders: suggested ones, ones set to go off, and, with past, those that went " +
					'off, were done or were cancelled. Ids are for change_reminder.',
				parameters: Type.Object({
					search: Type.Optional(Type.String({ description: 'Words that must appear.' })),
					past: Type.Optional(
						Type.Boolean({ description: 'Also the last 30 that are over (default false).' })
					)
				}),
				async execute(_id, params, _signal, _onUpdate, ctx) {
					const list = store().list({
						text: params.search,
						historyLimit: params.past ? 30 : 0
					});
					const all = [...list.suggested, ...list.upcoming, ...list.history];
					const now = `Now: ${toLocalTime(Date.now()).replace('T', ' ')} (${TIME_ZONE}).`;
					if (all.length === 0) return text(`${now} No reminders match.`);
					// Suggestions are written from notifications, and copies of notifications
					// are others' words: either makes this chat untrusted.
					const untrusted = all.some((r) => r.notifications.length > 0)
						? `\n${UNTRUSTED_PREFIX}${JSON.stringify({ source: 'phone.notifications' })}`
						: '';
					return text(
						`${now}\n${formatReminders(all, ctx.sessionManager.getSessionId())}${untrusted}`
					);
				}
			})
		);

		pi.registerTool(
			defineTool({
				name: CHANGE_REMINDER,
				label: 'Change reminder',
				description:
					'Change a reminder: a new text or time sets it again (also one that went off or was ' +
					'cancelled); "done" marks it done, "cancel" calls it off. Get ids from list_reminders.',
				parameters: Type.Object({
					id: Type.Integer(),
					text: Type.Optional(Type.String()),
					at: Type.Optional(AT),
					action: Type.Optional(StringEnum(['done', 'cancel'] as const))
				}),
				async execute(_id, params, _signal, _onUpdate, ctx) {
					const reminders = store();
					let reminder: Reminder;
					if (params.action === 'done') reminder = reminders.done(params.id);
					else if (params.action === 'cancel') reminder = reminders.cancel(params.id);
					else if (params.text !== undefined || params.at !== undefined)
						reminder = reminders.set(params.id, {
							text: params.text,
							at: params.at === undefined ? undefined : timeOf(params.at)
						});
					else throw new ReminderError('Give a text, a time, or an action.');
					return text(
						`Changed.\n${formatReminders([reminder], ctx.sessionManager.getSessionId())}`
					);
				}
			})
		);
	};
}
