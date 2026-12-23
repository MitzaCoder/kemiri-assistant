import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { m } from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime';
import { guardTitle, reasonText } from '#lib/chat/guard';
import { chatTag, questionTag, questionTagPrefix, type PushMessage } from '#lib/notifications';
import type { AgentMessage, GuardCheck, UiRequest } from '#lib/pi/types';
import { clearPhones, pushToAll } from '#lib/server/push';
import { excerpt, titleOf, truncate } from './text';

/** A pushed reply is shown in full up to this long: it may be a question to answer from the notification. */
const REPLY_LENGTH = 600;
/** Pushes nobody reads within this long are dropped (`TTL_SECONDS` in push.ts), so there is nothing to clear. */
const PUSHED_TTL_MS = 6 * 3600_000;

// Tags with a notification out, and since when. One per chat for a reply, one per question.
// Survive Vite HMR in dev.
const store = globalThis as typeof globalThis & { __kemiriAssistantPushed?: Map<string, number> };
const pushed = (store.__kemiriAssistantPushed ??= new Map());

function textOf(content: string | { type: string; text?: string }[]) {
	return typeof content === 'string'
		? content
		: content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

function chatTitle(session: AgentSession, messages: AgentMessage[], locale: Locale) {
	const first = messages.find((message) => message.role === 'user');
	return (
		session.sessionName ||
		(first && titleOf(textOf(first.content))) ||
		m.push_untitled({}, { locale })
	);
}

function notify(
	session: AgentSession,
	tag: string,
	body: (locale: Locale) => string,
	extra: (locale: Locale) => Partial<PushMessage> = () => ({})
) {
	const messages = session.messages as unknown as AgentMessage[];
	pushed.set(tag, Date.now());
	pushToAll((locale) => ({
		title: chatTitle(session, messages, locale),
		body: body(locale),
		url: `c/${session.sessionId}`,
		tag,
		...extra(locale)
	})).catch((err) => console.error('Failed to send notifications', err));
}

/**
 * Takes the notifications under `tags` off the phones, dropping those the push
 * service already dropped (nothing to clear then). Browsers can't take a
 * notification away without showing one; there the next reply replaces it.
 */
function clearTags(session: { sessionId: string; sessionName?: string }, tags: Iterable<string>) {
	const title = session.sessionName;
	for (const tag of tags) {
		const since = pushed.get(tag);
		if (since === undefined) continue;
		pushed.delete(tag);
		if (Date.now() - since > PUSHED_TTL_MS) continue;
		clearPhones((locale) => ({
			title: title || m.push_untitled({}, { locale }),
			body: m.push_answered_elsewhere({}, { locale }),
			url: `c/${session.sessionId}`,
			tag
		})).catch((err) => console.error('Failed to clear notifications', err));
	}
}

/** The reply's tag and every open question's tag for a chat. */
function tagsOfChat(sessionId: string): string[] {
	const prefix = questionTagPrefix(sessionId);
	return [chatTag(sessionId), ...[...pushed.keys()].filter((tag) => tag.startsWith(prefix))];
}

/**
 * The user wrote in a chat, on some device: every notification it has out
 * (its reply, and any questions still open) goes from the phones.
 */
export function clearChatNotification(session: { sessionId: string; sessionName?: string }) {
	clearTags(session, tagsOfChat(session.sessionId));
}

/** One question was answered: only its own notification goes. */
export function clearQuestionNotification(
	session: { sessionId: string; sessionName?: string },
	requestId: string
) {
	clearTags(session, [questionTag(session.sessionId, requestId)]);
}

/** A run ended: shows the start of the reply, or the error. Stopped runs are not announced. */
export function announceSettled(session: AgentSession) {
	const messages = session.messages as unknown as AgentMessage[];
	const last = messages.findLast((message) => message.role === 'assistant');
	if (!last || last.stopReason === 'aborted') return;
	if (last.stopReason === 'error') {
		const error = excerpt(last.errorMessage ?? '', 120);
		notify(session, chatTag(session.sessionId), (locale) =>
			m.push_run_failed({ error }, { locale })
		);
		return;
	}
	const reply = excerpt(textOf(last.content), REPLY_LENGTH);
	notify(
		session,
		chatTag(session.sessionId),
		(locale) => reply || m.push_reply_ready({}, { locale }),
		() => ({ chat: session.sessionId })
	);
}

/** A scheduled task could not run: it was missed, or its chat failed to start. Opens the tasks page. */
export function announceTaskProblem(
	task: { id: string; title: string },
	body: (locale: Locale) => string
) {
	pushToAll((locale) => ({
		title: task.title,
		body: body(locale),
		url: 'tasks',
		tag: `task:${task.id}`
	})).catch((err) => console.error('Failed to send notifications', err));
}

/** A call is shown in a push up to this long; the whole of it is in the chat. */
const ACTION_LENGTH = 240;

/**
 * A guard question as a push: what it asks, what the call does in plain
 * words, the first reason it asks, and the call itself, cut short. The
 * explanation is in the language the checker wrote it in.
 */
export function questionBody(check: GuardCheck, locale: Locale): string {
	const [reason] = check.reasons;
	return [
		guardTitle(check, locale),
		check.explanation,
		reason && `⚠ ${reasonText(reason, locale)}`,
		truncate(check.action, ACTION_LENGTH)
	]
		.filter(Boolean)
		.join('\n');
}

/**
 * An extension asked a question (select, confirm, input, editor) and the run
 * waits for it. A guard question can be answered from the notification:
 * Allow or Don't allow.
 */
export function announceUiRequest(session: AgentSession, request: UiRequest) {
	const tag = questionTag(session.sessionId, request.id);
	const check = request.method === 'confirm' ? request.check : undefined;
	if (!check) {
		const question = excerpt(request.title, 120);
		notify(session, tag, (locale) => m.push_needs_input({ question }, { locale }));
		return;
	}
	notify(
		session,
		tag,
		(locale) => questionBody(check, locale),
		(locale) => ({
			chat: session.sessionId,
			question: request.id,
			actions: [
				{ action: 'deny', title: m.guard_deny({}, { locale }) },
				{ action: 'allow', title: m.guard_allow({}, { locale }) }
			]
		})
	);
}
