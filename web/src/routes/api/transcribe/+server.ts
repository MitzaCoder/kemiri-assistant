import { error, json } from '@sveltejs/kit';
import { DEFAULT_ENGINE, ENGINES } from '#lib/asr/engines';
import { AudioError, transcribe } from '#lib/server/asr/transcribe';
import type { RequestHandler } from './$types';

const MAX_BYTES = 25 * 1024 * 1024;

/**
 * Transcribe a voice message. Accepts either
 * - `multipart/form-data` with a `file` field, like OpenAI's
 *   `/v1/audio/transcriptions`, or
 * - a raw audio body (`audio/*` or `application/octet-stream`).
 *
 * Optional form fields or query parameters:
 * - `engine`: `canary` (default), `parakeet`, `qwen3-asr` or
 *   `cohere-transcribe` (see GET);
 * - `language`: English name or ISO code, e.g. `Romanian`, to skip detection;
 * - `prompt`: names/terms to spell right (Qwen3-ASR only).
 *
 * Responds with `{ text, language?, engine, duration }`; `text` is empty when
 * the audio holds no speech.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) {
		error(413, 'Audio file is too large');
	}

	let audio: Uint8Array;
	const params = {
		engine: url.searchParams.get('engine'),
		prompt: url.searchParams.get('prompt'),
		language: url.searchParams.get('language')
	};
	if (request.headers.get('content-type')?.startsWith('multipart/form-data')) {
		const form = await request.formData();
		const file = form.get('file');
		if (!(file instanceof File)) error(400, 'Missing `file` field');
		audio = new Uint8Array(await file.arrayBuffer());
		for (const key of ['engine', 'prompt', 'language'] as const) {
			const value = form.get(key);
			if (typeof value === 'string') params[key] = value;
		}
	} else {
		audio = new Uint8Array(await request.arrayBuffer());
	}
	if (!audio.length) error(400, 'Empty audio');
	if (audio.length > MAX_BYTES) error(413, 'Audio file is too large');

	try {
		return json(
			await transcribe(audio, {
				engine: params.engine || undefined,
				prompt: params.prompt || undefined,
				language: params.language?.trim() || undefined,
				signal: request.signal
			})
		);
	} catch (err) {
		if (err instanceof AudioError) error(400, err.message);
		console.error('Transcription failed', err);
		error(502, err instanceof Error ? err.message : 'Transcription failed');
	}
};

/** The speech models a client can pick from. */
export const GET: RequestHandler = () =>
	json({
		default: DEFAULT_ENGINE,
		engines: ENGINES.map(({ id, label }) => ({ id, label }))
	});
