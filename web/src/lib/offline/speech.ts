/**
 * Replies read aloud, kept for replay offline (`docs/VOICE.md`): the service
 * worker's `kemiri-assistant-speech` cache holds a reply's audio once it was played
 * and the server kept it whole. The service worker serves it from there,
 * with ranges; the offline store drops the audio of chats it no longer
 * keeps.
 */

export const SPEECH_CACHE = 'kemiri-assistant-speech';

/** A reply's audio, named by its chat and when its first message started. */
export const speechPath = (chat: string, turn: number) => `/api/sessions/${chat}/speech/${turn}`;

const SPEECH_PATH = /^\/api\/sessions\/([^/]+)\/speech\/(\d+)$/;

export function parseSpeechPath(pathname: string): { chat: string; turn: number } | undefined {
	const match = SPEECH_PATH.exec(pathname);
	return match ? { chat: match[1], turn: Number(match[2]) } : undefined;
}

/** The paths of the replies kept. */
export async function keptSpeech(): Promise<Set<string>> {
	if (typeof caches === 'undefined') return new Set();
	const cache = await caches.open(SPEECH_CACHE);
	return new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
}

/**
 * Keeps a reply's audio once the server has it whole: while it is still
 * read the server streams it, with no length, and that is not kept. Asks
 * again every `everyMs` until `signal` aborts; true once kept.
 */
export async function keepSpeech(
	chat: string,
	turn: number,
	{ signal, everyMs = 5000 }: { signal?: AbortSignal; everyMs?: number } = {}
): Promise<boolean> {
	if (typeof caches === 'undefined') return false;
	const path = speechPath(chat, turn);
	const cache = await caches.open(SPEECH_CACHE);
	while (!signal?.aborted) {
		if (await cache.match(path)) return true;
		const res = await fetch(path, { cache: 'no-store', signal }).catch(() => undefined);
		if (res?.ok && res.headers.get('content-length')) {
			await cache.put(path, res);
			return true;
		}
		// Still being read (or out of reach): leave the stream, ask again later.
		await res?.body?.cancel().catch(() => {});
		if (res && !res.ok) return false;
		await new Promise((resolve) => setTimeout(resolve, everyMs));
	}
	return false;
}

/** Drops the audio of replies whose chat is not in `chats`. */
export async function trimSpeech(chats: ReadonlySet<string>): Promise<Set<string>> {
	if (typeof caches === 'undefined') return new Set();
	const cache = await caches.open(SPEECH_CACHE);
	const left = new Set<string>();
	for (const request of await cache.keys()) {
		const path = new URL(request.url).pathname;
		const reply = parseSpeechPath(path);
		if (reply && chats.has(reply.chat)) left.add(path);
		else await cache.delete(request);
	}
	return left;
}

/** A byte range of `size` asked for in a `Range` header: `bytes=a-b`, `bytes=a-`, `bytes=-n`. */
export function rangeOf(
	header: string | null,
	size: number
): { start: number; end: number } | undefined {
	const match = header && /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match || (!match[1] && !match[2])) return undefined;
	const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
	const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
	return start <= end && start < size ? { start, end } : undefined;
}

/** A kept response, or the part of it `range` asks for, as the server would send it. */
export async function ranged(kept: Response, range: string | null): Promise<Response> {
	const body = await kept.blob();
	const headers = new Headers(kept.headers);
	const part = rangeOf(range, body.size);
	if (!part) {
		headers.set('content-length', String(body.size));
		return new Response(body, { status: 200, headers });
	}
	headers.set('content-length', String(part.end - part.start + 1));
	headers.set('content-range', `bytes ${part.start}-${part.end}/${body.size}`);
	return new Response(body.slice(part.start, part.end + 1), { status: 206, headers });
}
