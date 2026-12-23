import { DEFAULT_ASSISTANT_NAME } from '#lib/pi/assistant-name';
import { grantedText } from '../../granted-files';
import path from 'node:path';
import type {
	Checkin,
	CheckinKind,
	CheckinOverview,
	CheckinReason,
	CheckinSettings
} from '#lib/apps/checkins/types';
import { m } from '#lib/paraglide/messages.js';
import { versionOf } from '#lib/server/sync/version';
import { current } from '../sqlite';
import type { AssistantApp } from '../types';
import type { NotificationActivity } from '../notifications/store';
import { momentOf, MOMENT_LOOKBACK_MS } from './moments';
import {
	clockOf,
	coversFrom,
	dayOf,
	decide,
	delaysOf,
	historyRange,
	IGNORE_AFTER_MS,
	LATE_MS,
	previousDay,
	shiftOf,
	startOfDay,
	windowsOf,
	type PlannedWindow
} from './plan';
import { checkinPrompt, FINISH_TOOL, type CheckinChat } from './prompt';
import { CheckinStore, type StoredCheckin } from './store';
import { checkinsExtension } from './tools';

/** How often the scheduler looks whether a check-in is due. */
export const TICK_MS = 30_000;
/** The user wrote to the assistant this recently: they are chatting, so no check-in now. */
export const BUSY_MS = 10 * 60_000;
/** A check-in whose chat has not started after this long failed to. */
const SENDING_MS = 10 * 60_000;
/**
 * A window whose grace ended longer ago than this is left out rather than
 * recorded as missed: check-ins were just turned on, or the server was down
 * for a while.
 */
const MISSED_WITHIN_MS = 10 * 60_000;

export interface CheckinsDeps {
	name?: () => string;
	/** The notes vault, where check-ins save, and the agent's cwd, which relative paths start from. */
	vault: string;
	cwd: string;
	/** The phone's notifications in `[since, before)`, without their content. */
	activity?: (since: number, before: number) => NotificationActivity[];
	/** The chats, check-ins among them. */
	chats?: () => Promise<(CheckinChat & { id: string })[]>;
	/**
	 * Starts a chat with this first message, tagged as a check-in; resolves
	 * to its id once started. `created` gets the id before the message goes,
	 * so the chat is known as a check-in from its first step; `failed` hears
	 * of a first message that could not be written once the chat had started,
	 * so the check-in is not left waiting on a chat that will never ask.
	 */
	startChat?: (chat: {
		title: string;
		prompt: string;
		created: (sessionId: string) => void;
		failed: (error: string) => void;
	}) => Promise<string>;
	now?: () => number;
}

export type CheckinsApp = AssistantApp & {
	store: () => CheckinStore;
	overview: () => CheckinOverview;
	/** Looks whether a check-in is due, and sends or skips it; what the scheduler runs. */
	tick: () => Promise<void>;
	/** Sends a check-in now, whatever the plan; resolves to its chat's id. */
	checkInNow: () => Promise<string>;
};

export class CheckinError extends Error {}

/** The chat's title, in the check-ins' language (Romanian for `auto`, as the prompt guesses). */
function titleOf(checkin: { kind: CheckinKind; slot: string }, settings: CheckinSettings) {
	const locale = settings.language === 'en' ? 'en' : 'ro';
	return checkin.kind === 'evening'
		? m.checkin_title_evening({}, { locale })
		: m.checkin_title({ time: checkin.slot }, { locale });
}

/** A check-in as the API shows it. */
function withoutPlannedAt(checkin: StoredCheckin): Checkin {
	const { plannedAt, ...shown } = checkin;
	void plannedAt;
	return shown;
}

function withoutFrontmatter(text: string) {
	return text.replace(/^---\n[\s\S]*?\n---\n?/, '');
}

/**
 * Check-ins: a few times a day, the assistant asks what the user did and what is
 * worth remembering, in a chat of its own, and saves the answers to the
 * journal. The times and the evening summary come from the settings; when
 * each goes out, within its window, from `plan.ts` and `moments.ts`.
 */
export function checkinsApp(appsDir: string, deps: CheckinsDeps): CheckinsApp {
	const dir = path.join(appsDir, 'checkins');
	const file = path.join(dir, 'checkins.db');
	const now = deps.now ?? Date.now;

	// Survive Vite HMR in dev: module state is re-created, globalThis is not.
	const global = globalThis as typeof globalThis & {
		__kemiriAssistantCheckins?: Record<
			string,
			{ store?: CheckinStore; lastUserMessageAt?: number; ticking?: Promise<void> }
		>;
	};
	const state = ((global.__kemiriAssistantCheckins ??= {})[file] ??= {});
	const store = () => (state.store = current(state.store, CheckinStore, file));

	const busy = (at: number) =>
		state.lastUserMessageAt !== undefined && at - state.lastUserMessageAt < BUSY_MS;

	function shifts(settings: CheckinSettings, day: string): Record<string, number> {
		const { since, before } = historyRange(day);
		return Object.fromEntries(
			settings.times.map((slot) => [
				slot,
				shiftOf(delaysOf(store().history('time', slot, since, before)))
			])
		);
	}

	function windows(settings: CheckinSettings, day: string, todays: StoredCheckin[]) {
		return windowsOf(settings, day, shifts(settings, day), todays);
	}

	async function checkinChats(): Promise<(CheckinChat & { id: string })[]> {
		return (await deps.chats?.().catch(() => [])) ?? [];
	}

	/** Chats the user had with the assistant, check-ins left out. */
	async function userChats() {
		return (await checkinChats()).filter((c) => !store().bySession(c.id));
	}

	/** Nothing happened since the user last answered a check-in today: no notifications, no chats. */
	async function nothingNewSince(todays: StoredCheckin[], at: number) {
		const answered = todays.flatMap((c) => (c.lastMessageAt === null ? [] : [c.lastMessageAt]));
		if (!answered.length) return false;
		const since = Math.max(...answered);
		if (deps.activity?.(since, at + 1).some((n) => n.postedAt >= since)) return false;
		return !(await userChats()).some((c) => c.modified > since);
	}

	async function journalOf(day: string) {
		const rel = `Journal/${day}.md`;
		const text = await Promise.resolve()
			.then(() => grantedText(path.join(deps.vault, rel)))
			.catch(() => undefined);
		return { path: rel, text: text === undefined ? undefined : withoutFrontmatter(text) };
	}

	async function send(
		entry: { day: string; slot: string; kind: CheckinKind; plannedAt: number; coversFrom: number },
		reason: CheckinReason,
		settings: CheckinSettings,
		at: number
	): Promise<string> {
		if (!deps.startChat) throw new CheckinError('Check-ins cannot start chats here.');
		const claimed = store().claim(entry, reason, at);
		if (!claimed) throw new CheckinError('That check-in went out already.');
		// The ones before it that are still unanswered are let go; it covers their time.
		store().ignoreStale(at, claimed.id);
		try {
			const todays = store().day(entry.day);
			const prompt = checkinPrompt({
				assistantName: deps.name?.() ?? DEFAULT_ASSISTANT_NAME,
				checkin: claimed,
				now: at,
				language: settings.language,
				journal: await journalOf(entry.day),
				todays,
				activity: deps.activity?.(claimed.coversFrom, at + 1) ?? [],
				chats: await userChats()
			});
			return await deps.startChat({
				title: titleOf(claimed, settings),
				prompt,
				created: (sessionId) => store().sent(claimed.id, sessionId),
				failed: (error) => store().failed(claimed.id, error)
			});
		} catch (err) {
			const error = err instanceof Error ? err.message : String(err);
			store().failed(claimed.id, error);
			throw err;
		}
	}

	function entryOf(window: PlannedWindow, todays: StoredCheckin[], settings: CheckinSettings) {
		return {
			day: window.day,
			slot: window.slot,
			kind: window.kind,
			plannedAt: window.plannedAt,
			// The evening looks back over the whole day; a check-in, since the last answer.
			coversFrom:
				window.kind === 'evening'
					? startOfDay(window.day, settings)
					: coversFrom(todays, window.day, settings)
		};
	}

	async function tickOnce() {
		const at = now();
		store().ignoreStale(at - IGNORE_AFTER_MS);
		for (const c of store().day(dayOf(at)))
			if (c.status === 'sending' && at - (c.sentAt ?? at) > SENDING_MS)
				store().failed(c.id, 'Its chat did not start.');
		const settings = store().settings();
		if (!settings.enabled) return;

		// Yesterday's windows too, for an evening that runs past midnight.
		const today = dayOf(at);
		const days = [previousDay(today), today];
		const todays = days.flatMap((day) => store().day(day));
		const planned = days.flatMap((day) =>
			windows(
				settings,
				day,
				todays.filter((c) => c.day === day)
			).filter((w) => at <= w.to + LATE_MS + MISSED_WITHIN_MS)
		);
		const activity = deps.activity?.(at - MOMENT_LOOKBACK_MS, at + 1) ?? [];
		const lastSent = store().lastSent();
		let nothingNew = false;
		const eveningDue = planned.find((w) => w.kind === 'evening' && at >= w.from);
		if (eveningDue)
			nothingNew = await nothingNewSince(
				todays.filter((c) => c.day === eveningDue.day),
				at
			);

		const decision = decide({
			windows: planned,
			todays,
			now: at,
			moment: momentOf(activity, at),
			busy: busy(at),
			lastSentAt: lastSent?.sentAt ?? undefined,
			nothingNew: () => nothingNew
		});
		if (!decision) return;
		const dayRows = todays.filter((c) => c.day === decision.window.day);
		const entry = entryOf(decision.window, dayRows, settings);
		if (decision.action === 'skip') store().skip(entry, decision.reason);
		else
			await send(entry, decision.reason, settings, at).catch((err) =>
				console.error(`Check-in ${entry.day} ${entry.slot} failed`, err)
			);
	}

	function tick(): Promise<void> {
		state.ticking ??= tickOnce()
			.catch((err) => console.error('Check-ins failed', err))
			.finally(() => (state.ticking = undefined));
		return state.ticking;
	}

	function overview(): CheckinOverview {
		const at = now();
		const settings = store().settings();
		const day = dayOf(at);
		const today = store().day(day);
		const upcoming = settings.enabled
			? windows(settings, day, today)
					.filter(
						(w) =>
							!today.some((c) => c.kind === w.kind && c.slot === w.slot) && at <= w.to + LATE_MS
					)
					.map(({ kind, slot, shift, from, to }) => ({ kind, slot, shift, from, to }))
			: [];
		return {
			settings,
			today: today.map(withoutPlannedAt),
			upcoming,
			shifts: settings.adaptive ? shifts(settings, day) : {}
		};
	}

	return {
		id: 'checkins',
		store,
		tick,
		extension: checkinsExtension(store, { cwd: deps.cwd, vault: deps.vault, now }),
		// It only marks the check-in done, which the user sees in its chat.
		tools: { [FINISH_TOOL]: { contained: true } },
		offline: { read: overview, version: () => versionOf(overview()) },
		onUserMessage(sessionId, at) {
			state.lastUserMessageAt = Math.max(state.lastUserMessageAt ?? 0, at);
			store().message(sessionId, at);
		},
		overview,
		async checkInNow() {
			const at = now();
			const settings = store().settings();
			const day = dayOf(at);
			const todays = store().day(day);
			return send(
				{
					day,
					slot: clockOf(at),
					kind: 'manual',
					plannedAt: at,
					coversFrom: coversFrom(todays, day, settings)
				},
				'manual',
				settings,
				at
			);
		},
		start() {
			const timer = setInterval(() => void tick(), TICK_MS);
			timer.unref?.();
			const sweep = setInterval(
				() => {
					try {
						store().sweep();
					} catch (err) {
						console.error('Failed to delete old check-ins', err);
					}
				},
				24 * 60 * 60_000
			);
			sweep.unref?.();
			void tick();
			return () => {
				clearInterval(timer);
				clearInterval(sweep);
			};
		}
	};
}
