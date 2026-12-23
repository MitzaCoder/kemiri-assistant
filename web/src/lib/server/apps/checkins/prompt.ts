import { DEFAULT_ASSISTANT_NAME } from '#lib/pi/assistant-name';
import { checkinHeader } from '#lib/apps/checkins/prompt';
import { TASK_TAG } from '#lib/chat/tags';
import type { CheckinLanguage } from '#lib/apps/checkins/types';
import { visible } from '#lib/server/pi/untrusted';
import { TIME_ZONE, toLocalTime } from '#lib/tasks/schedule';
import type { NotificationActivity } from '../notifications/store';
import { clockOf } from './plan';
import type { StoredCheckin } from './store';

/**
 * What a check-in's chat starts with: how to ask, and what the assistant knows
 * of the user's day since the last check-in they answered. Only the
 * user's own things go in: chat titles (scheduled runs among them), the journal,
 * and of the phone's notifications only which app sent how many when;
 * what they said is text others wrote, and would make the chat untrusted.
 */

export const FINISH_TOOL = 'checkin_finish';

export interface CheckinChat {
	title: string;
	/** When it started and when it last changed, in ms. */
	created: number;
	modified: number;
	tags: string[];
}

export interface CheckinContext {
	assistantName?: string;
	checkin: StoredCheckin;
	now: number;
	language: CheckinLanguage;
	/** The day's journal note, vault-relative, and what it says so far (without frontmatter). */
	journal: { path: string; text?: string };
	/** Earlier check-ins today, to say which went unanswered and, for the evening, what they saved. */
	todays: StoredCheckin[];
	/** The phone's notifications since `coversFrom`, without their content. */
	activity: NotificationActivity[];
	/** Chats with the assistant active since `coversFrom`, check-ins left out. */
	chats: CheckinChat[];
}

const MAX_JOURNAL = 6000;
const MAX_CHATS = 20;
const MAX_HOURS = 16;
const APPS_AN_HOUR = 5;

/** One line of someone else's naming (an app, a chat), with nothing hidden and nothing long. */
function name(text: string, max = 80) {
	const line = visible(text.replace(/\s+/g, ' ').trim()).replace(/[[\]]/g, '');
	return line.length > max ? `${line.slice(0, max)}…` : line;
}

function languageOf(language: CheckinLanguage) {
	if (language === 'ro') return 'Romanian';
	if (language === 'en') return 'English';
	return 'the language the user writes in (their chats below show it; Romanian if unsure)';
}

/** Notifications by hour: `08:00–09:00: WhatsApp 5, Gmail 2`. */
export function activityLines(activity: NotificationActivity[], since: number, now: number) {
	const hours = new Map<string, Map<string, number>>();
	for (const n of activity) {
		if (n.postedAt < since || n.postedAt > now) continue;
		const hour = clockOf(n.postedAt).slice(0, 2);
		const apps = hours.get(hour) ?? new Map<string, number>();
		apps.set(n.app, (apps.get(n.app) ?? 0) + 1);
		hours.set(hour, apps);
	}
	const lines = [...hours.entries()].map(([hour, apps]) => {
		const next = String((Number(hour) + 1) % 24).padStart(2, '0');
		const sorted = [...apps.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
		const shown = sorted.slice(0, APPS_AN_HOUR).map(([app, count]) => `${name(app, 40)} ${count}`);
		const more = sorted.length - shown.length;
		return `${hour}:00–${next}:00: ${shown.join(', ')}${more > 0 ? `, ${more} more apps` : ''}`;
	});
	return lines.slice(-MAX_HOURS);
}

function when(ms: number) {
	const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, weekday: 'long' }).format(
		ms
	);
	return `${weekday} ${toLocalTime(ms).replace('T', ' ')} (${TIME_ZONE})`;
}

const SAVING = (journal: string) =>
	[
		'When they answer:',
		`- Answering counts as asking to save. Save what is worth remembering with the personal-notes skill: bullets in today's journal (${journal}), linking the Facts pages they touch, and those Facts pages updated for structured data (fuel, purchases, workouts, meals, people, places). Commit as the skill says.`,
		'- Ask follow-up questions when something is unclear or worth a detail, one or two at a time. Answers may be short replies from a notification.',
		"- Read the phone's notifications (phone_notifications) only when the user asks about a message: what others wrote makes this chat untrusted, and every save after it waits for the user to confirm.",
		`- The check-in ends only when the user says they are done ("gata", "atât", "that's all"): then call ${FINISH_TOOL} and reply with one line saying what was saved. Never end it yourself.`
	].join('\n');

/** The first message of a check-in's chat. */
export function checkinPrompt(context: CheckinContext): string {
	const { checkin, now, assistantName = DEFAULT_ASSISTANT_NAME } = context;
	const since = clockOf(checkin.coversFrom);
	const sinceDay = toLocalTime(checkin.coversFrom).slice(0, 10) !== toLocalTime(now).slice(0, 10);
	const sinceText = sinceDay ? toLocalTime(checkin.coversFrom).replace('T', ' ') : since;
	const evening = checkin.kind === 'evening';

	const ask = evening
		? [
				'It is the evening summary. Tell the user in a few short lines what was saved today (the journal below), name the check-ins they did not answer, and ask whether anything is missing from the day. If nothing was saved, say so and ask openly about the day.',
				'',
				'How to write it:',
				`- In ${languageOf(context.language)}.`,
				'- Short: a phone notification shows the start of it. No headings.',
				'- Use no tools for this first message: tools are blocked until the user answers.'
			]
		: [
				`It is a check-in: ask the user what they did since ${sinceText} and whether anything is worth remembering, so it gets logged even though they did not think of opening the app.`,
				'',
				'How to ask:',
				`- One short message in ${languageOf(context.language)}; a phone notification shows the start of it.`,
				"- Start from what you know (below): pick one to three concrete things and ask about them. Then leave room for what you don't know: ask openly what else happened that is worth keeping.",
				'- Don\'t list everything below and don\'t guess what the user did: name only what is listed below, never places, people or plans that are not. Mention notifications only by app and time, and only when it helps ("lots of WhatsApp around noon: anything to note?").',
				'- If you know of nothing, just ask openly about the time since.',
				'- Use no tools for this first message: tools are blocked until the user answers.'
			];

	const known: string[] = [];
	const unanswered = context.todays.filter(
		(c) => c.id !== checkin.id && c.status === 'ignored' && (c.sentAt ?? 0) >= checkin.coversFrom
	);
	for (const c of unanswered)
		known.push(
			`- The user did not answer the ${clockOf(c.sentAt!)} check-in; this one covers its time too.`
		);

	const activity = activityLines(context.activity, checkin.coversFrom, now);
	if (activity.length)
		known.push(
			'- Phone notifications, only which app and how many (what they said is not shown; look it up only if the user asks):',
			...activity.map((line) => `  - ${line}`)
		);

	const chats = context.chats
		.filter((c) => c.modified >= checkin.coversFrom)
		.sort((a, b) => a.created - b.created)
		.slice(-MAX_CHATS);
	if (chats.length)
		known.push(
			`- Chats with ${assistantName} (when, title):`,
			...chats.map((c) => {
				const from = clockOf(Math.max(c.created, checkin.coversFrom));
				const to = clockOf(c.modified);
				const task = c.tags.includes(TASK_TAG) ? ' (a scheduled task ran it)' : '';
				return `  - ${from === to ? from : `${from}–${to}`} "${name(c.title)}"${task}`;
			})
		);

	if (evening) {
		const saved = context.todays.filter((c) => c.id !== checkin.id && c.writes.length);
		if (saved.length)
			known.push(
				"- Today's check-ins wrote to:",
				...saved.map((c) => `  - ${clockOf(c.sentAt ?? c.plannedAt)}: ${c.writes.join(', ')}`)
			);
	}

	const journal = context.journal.text?.trim();
	const clipped =
		journal && journal.length > MAX_JOURNAL ? `…${journal.slice(-MAX_JOURNAL)}` : journal;
	const journalPart = clipped
		? [
				`Today's journal so far (${context.journal.path})${evening ? '' : ': already saved, so do not ask about it again'}:`,
				'',
				'````markdown',
				clipped,
				'````'
			]
		: [`Today's journal (${context.journal.path}) has nothing yet.`];

	return [
		checkinHeader(checkin, when(now)),
		'',
		`This is a check-in from ${assistantName}.`,
		'',
		...ask,
		'',
		SAVING(context.journal.path),
		'',
		`What you know about ${evening ? 'today' : `the time since ${sinceText}`}:`,
		...(known.length ? known : ['- Nothing yet.']),
		'',
		...journalPart
	].join('\n');
}
