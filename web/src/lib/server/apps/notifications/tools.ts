import { Type } from '@earendil-works/pi-ai';
import { defineTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { PhoneNotification } from '#lib/apps/notifications/types';
import { fromLocalTime, TIME_ZONE, toLocalTime } from '#lib/tasks/schedule';
import type { NotificationStore } from './store';

export const TOOL = 'phone_notifications';

const AGO = /^(\d+)\s*(m|min|h|d)$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A time as the agent writes it: `30m`, `2h`, `3d` ago, `today`,
 * `yesterday`, `YYYY-MM-DD` or `YYYY-MM-DD HH:MM` (in {@link TIME_ZONE}).
 */
export function parseTime(text: string, now = Date.now()): number | undefined {
	const trimmed = text.trim().toLowerCase();
	const ago = AGO.exec(trimmed);
	if (ago) {
		const unit = ago[2][0] === 'd' ? 86_400_000 : ago[2][0] === 'h' ? 3_600_000 : 60_000;
		return now - Number(ago[1]) * unit;
	}
	const today = toLocalTime(now).slice(0, 10);
	if (trimmed === 'today') return fromLocalTime(`${today}T00:00`);
	if (trimmed === 'yesterday') {
		const [year, month, day] = today.split('-').map(Number);
		const date = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
		return fromLocalTime(`${date}T00:00`);
	}
	if (DAY.test(trimmed)) return fromLocalTime(`${trimmed}T00:00`);
	return fromLocalTime(trimmed);
}

const REMOVAL = {
	opened: 'opened',
	dismissed: 'dismissed',
	app: 'withdrawn by the app',
	other: 'gone'
};

/** One line per notification, oldest first, as the model reads a timeline. */
export function formatNotifications(items: PhoneNotification[], now = Date.now()): string {
	const today = toLocalTime(now).slice(0, 10);
	return [...items]
		.reverse()
		.map((n) => {
			const local = toLocalTime(n.postedAt);
			const when = local.startsWith(today) ? local.slice(11) : local.replace('T', ' ');
			const who =
				n.sender && n.conversation && n.sender !== n.conversation
					? `${n.sender} in ${n.conversation}`
					: (n.sender ?? n.conversation ?? n.title);
			const title = n.title && n.title !== who && n.title !== n.conversation ? `${n.title}: ` : '';
			const body = (n.text ?? '').replace(/\s*\n+\s*/g, ' / ');
			const state = n.removal ? ` (${REMOVAL[n.removal]})` : '';
			return `${when} ${n.app}${who ? ` · ${who}` : ''}: ${title}${body}${state}`;
		})
		.join('\n');
}

function text(value: string) {
	return { content: [{ type: 'text' as const, text: value }], details: undefined };
}

/** The agent's way into the phone's notifications. */
export function notificationsExtension(store: () => NotificationStore) {
	return (pi: ExtensionAPI) => {
		pi.registerTool(
			defineTool({
				name: TOOL,
				label: 'Phone notifications',
				description:
					"The notifications the user's phone showed in the last 30 days: messages (WhatsApp, " +
					'Signal, SMS, …), email previews, deliveries, bank alerts, reminders. Use it for "what did ' +
					'I miss", "did Ana write", "when does the parcel come". Newest first by default; filter to ' +
					'keep it short. Opened or dismissed ones are marked.',
				promptSnippet: "Search the notifications the user's phone showed",
				parameters: Type.Object({
					since: Type.Optional(
						Type.String({
							description: `From when: "30m", "2h", "3d" ago, "today", "yesterday", "YYYY-MM-DD" or "YYYY-MM-DD HH:MM" (${TIME_ZONE}). Default: all 30 days.`
						})
					),
					until: Type.Optional(Type.String({ description: 'Up to when, in the same forms.' })),
					app: Type.Optional(
						Type.String({ description: 'An app, e.g. "WhatsApp", "Gmail", "Revolut".' })
					),
					from: Type.Optional(Type.String({ description: 'A person, group or sender name.' })),
					text: Type.Optional(Type.String({ description: 'Words that must appear.' })),
					limit: Type.Optional(
						Type.Number({ description: 'At most this many, the newest (default 30, up to 200).' })
					)
				}),
				async execute(_id, params) {
					const now = Date.now();
					const time = (value: string | undefined, name: string) => {
						if (value === undefined) return undefined;
						const ms = parseTime(value, now);
						if (ms === undefined) throw new Error(`Can't read the time "${value}" (${name}).`);
						return ms;
					};
					const limit = Math.min(Math.max(Math.round(params.limit ?? 30), 1), 200);
					const items = store().search({
						since: time(params.since, 'since'),
						before: time(params.until, 'until'),
						app: params.app,
						from: params.from,
						text: params.text,
						limit: limit + 1
					});
					if (items.length === 0) return text('No notifications match.');
					const shown = items.slice(0, limit);
					const more = items.length > limit ? ` (more match; narrow it or raise the limit)` : '';
					return text(
						`${shown.length} notifications, oldest first, times in ${TIME_ZONE}${more}:\n` +
							formatNotifications(shown, now)
					);
				}
			})
		);
	};
}
