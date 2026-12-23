import { chatTag, questionTagPrefix } from '#lib/notifications';
import { getLocale } from '#lib/paraglide/runtime';

/** Repeats a "looking" report this often; the server forgets one after 50 s. */
const HEARTBEAT_MS = 20_000;

function randomId() {
	// crypto.randomUUID() needs a secure origin; the dev server also runs over plain HTTP.
	return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
		b.toString(16).padStart(2, '0')
	).join('');
}

/** Closes the chat's notification, and its questions', if any are showing. */
export async function closeNotifications(sessionId: string) {
	const registration = await navigator.serviceWorker?.getRegistration();
	const reply = chatTag(sessionId);
	const questions = questionTagPrefix(sessionId);
	const notifications = await registration?.getNotifications();
	for (const notification of notifications ?? [])
		if (notification.tag === reply || notification.tag.startsWith(questions)) notification.close();
}

/**
 * Tells the server while this chat is on screen and focused, so it only
 * sends push notifications when nobody is looking, and in which language
 * the command checker should explain calls. Opening the chat also
 * clears its notification. Returns a function that stops reporting.
 */
export function reportAttention(sessionId: string): () => void {
	const viewer = randomId();
	const url = `/api/sessions/${sessionId}/attention`;
	let attending = false;

	const send = () =>
		navigator.sendBeacon(url, JSON.stringify({ viewer, attending, locale: getLocale() }));
	const update = () => {
		const now = document.visibilityState === 'visible' && document.hasFocus();
		if (now === attending) return;
		attending = now;
		send();
		if (attending) void closeNotifications(sessionId).catch(() => {});
	};
	const leave = () => {
		if (!attending) return;
		attending = false;
		send();
	};

	const heartbeat = setInterval(() => attending && send(), HEARTBEAT_MS);
	document.addEventListener('visibilitychange', update);
	window.addEventListener('focus', update);
	window.addEventListener('blur', update);
	window.addEventListener('pagehide', leave);
	update();

	return () => {
		clearInterval(heartbeat);
		document.removeEventListener('visibilitychange', update);
		window.removeEventListener('focus', update);
		window.removeEventListener('blur', update);
		window.removeEventListener('pagehide', leave);
		leave();
	};
}
