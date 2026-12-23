import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/**
 * Text-to-speech, served by llama-swap (the `tts` model in the nix
 * config): Breeze TTS 2 reads English, OmniVoice every other language.
 * Each clones a voice of its own, from `agent/voices/<lang>.wav` and the
 * transcript in `<lang>.txt`, sent with each request; audio.cpp keeps it
 * after the first.
 */

/** Both models speak 24 kHz mono, 16-bit. */
export const SAMPLE_RATE = 24_000;

/**
 * The models, under the names llama-swap serves them: Breeze TTS 2 for
 * English, OmniVoice for every other language. The reply's language is
 * guessed before its spoken version names it, so only that model is loaded
 * to start with (`speech/index.ts`).
 */
export const TTS_MODELS = { en: 'breeze-tts-2', other: 'omnivoice' } as const;

export const ttsModelFor = (lang: string) => (lang === 'en' ? TTS_MODELS.en : TTS_MODELS.other);

/** The voice a language falls back to: Breeze's or OmniVoice's own. */
const fallbackVoice = (lang: string) => (lang === 'en' ? 'en' : 'ro');

export interface Voice {
	/** The reference clip, base64. */
	audio: string;
	/** What is said in it. */
	text: string;
}

/** The voice for `lang` in `dir`: its own, or its model's; undefined when there is none. */
export async function voiceFor(dir: string, lang: string): Promise<Voice | undefined> {
	for (const name of new Set([lang, fallbackVoice(lang)])) {
		if (!/^[a-z]{2}$/.test(name)) continue;
		try {
			const [audio, text] = await Promise.all([
				readFile(path.join(dir, `${name}.wav`)),
				readFile(path.join(dir, `${name}.txt`), 'utf8')
			]);
			return { audio: audio.toString('base64'), text: text.trim() };
		} catch {
			// No such voice: try the next.
		}
	}
	return undefined;
}

export class TtsError extends Error {}

/**
 * Speaks `text` in `lang` with `voice`, as 16-bit PCM chunks while they are
 * made. Throws `TtsError` when the server cannot be reached or fails.
 */
export async function* speak(
	baseUrl: string,
	opts: { text: string; lang: string; voice?: Voice; signal?: AbortSignal }
): AsyncGenerator<Buffer> {
	const body = {
		model: ttsModelFor(opts.lang),
		input: opts.text,
		language: opts.lang,
		response_format: 'pcm',
		stream_format: 'sse',
		// The same seed each time, so a voice does not drift from one sentence to the next.
		options: { seed: '42' },
		...(opts.voice && {
			voice_ref: { type: 'base64', data: opts.voice.audio },
			reference_text: opts.voice.text
		})
	};
	let res: Response;
	try {
		res = await fetch(`${baseUrl.replace(/\/$/, '')}/audio/speech`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
			body: JSON.stringify(body),
			signal: opts.signal
		});
	} catch (err) {
		if (opts.signal?.aborted) throw err;
		throw new TtsError(`Text-to-speech is unreachable: ${(err as Error).message}`);
	}
	if (!res.ok || !res.body) {
		throw new TtsError(
			`Text-to-speech failed (${res.status}): ${(await res.text()).slice(0, 300)}`
		);
	}
	yield* audioEvents(res.body);
}

/** The PCM in audio.cpp's server-sent events: `speech.audio.delta` until `speech.audio.done`. */
export async function* audioEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<Buffer> {
	const decoder = new TextDecoder();
	let pending = '';
	// A sample split across two deltas is carried over, so every chunk is whole samples.
	let odd: Buffer | undefined;
	for await (const chunk of body) {
		pending += decoder.decode(chunk, { stream: true });
		let newline: number;
		while ((newline = pending.indexOf('\n')) >= 0) {
			const line = pending.slice(0, newline).trimEnd();
			pending = pending.slice(newline + 1);
			if (!line.startsWith('data:')) continue;
			const data = line.slice(5).trim();
			if (data === '[DONE]') return;
			let event: { type?: string; audio?: string; error?: unknown; message?: unknown };
			try {
				event = JSON.parse(data);
			} catch {
				continue;
			}
			if (event.type === 'error')
				throw new TtsError(`Text-to-speech failed: ${JSON.stringify(event)}`);
			if (event.type === 'speech.audio.done') return;
			if (event.type !== 'speech.audio.delta' || !event.audio) continue;
			let pcm = Buffer.from(event.audio, 'base64');
			if (odd) {
				pcm = Buffer.concat([odd, pcm]);
				odd = undefined;
			}
			if (pcm.length % 2) {
				odd = pcm.subarray(pcm.length - 1);
				pcm = pcm.subarray(0, pcm.length - 1);
			}
			if (pcm.length) yield pcm;
		}
	}
}

/** Silence, `ms` long. */
export const silence = (ms: number) => Buffer.alloc(Math.round((SAMPLE_RATE * ms) / 1000) * 2);
