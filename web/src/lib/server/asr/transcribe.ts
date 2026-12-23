import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ASR_BASE_URL, ASR_LANGUAGES } from '$app/env/private';
import {
	DEFAULT_ENGINE,
	findEngine,
	type CrispEngine,
	type Engine,
	type EngineId
} from '#lib/asr/engines';
import { warmModels } from '#lib/server/llama-swap';
import {
	hasSpeech,
	parseTranscript,
	SAMPLE_RATE,
	seconds,
	splitChunks,
	toWav,
	type Transcript
} from './audio';

/** Longest audio accepted; longer input is rejected rather than silently cut. */
export const MAX_SECONDS = 10 * 60;
const REQUEST_TIMEOUT_MS = 120_000;

export class AudioError extends Error {}

/**
 * Asks llama-swap for the model `engine` will transcribe with, so the
 * recording that is about to start finds it loaded. Fire-and-forget: a
 * warm-up must never delay or fail the transcription.
 */
export function warmEngine(engine: Engine): void {
	warmModels(ASR_BASE_URL, [engine.model]);
}

/**
 * Decode any container/codec ffmpeg understands (webm/opus from Chrome,
 * mp4/aac from Safari, ogg, m4a, wav, ...) to 16 kHz mono PCM. The input goes
 * through a temp file because mp4 is not always readable from a pipe.
 */
async function decode(audio: Uint8Array, signal?: AbortSignal): Promise<Int16Array> {
	const dir = await mkdtemp(path.join(tmpdir(), 'kemiri-assistant-asr-'));
	try {
		const input = path.join(dir, 'input');
		await writeFile(input, audio);
		const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', input];
		args.push('-t', String(MAX_SECONDS + 1), '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE));
		args.push('-f', 's16le', '-acodec', 'pcm_s16le', 'pipe:1');
		const ffmpeg = spawn('ffmpeg', args, { signal, stdio: ['ignore', 'pipe', 'pipe'] });

		const out: Buffer[] = [];
		let stderr = '';
		ffmpeg.stdout.on('data', (chunk: Buffer) => out.push(chunk));
		ffmpeg.stderr.on('data', (chunk: Buffer) => (stderr += chunk));
		const code = await new Promise<number | null>((resolve, reject) => {
			ffmpeg.on('error', reject);
			ffmpeg.on('close', resolve);
		});
		if (code !== 0) {
			throw new AudioError(`Could not decode audio: ${stderr.trim().split('\n').at(-1) ?? code}`);
		}

		const bytes = Buffer.concat(out);
		// Copy into a fresh, aligned buffer: Buffer.concat may return a pooled slice.
		const pcm = new Int16Array(bytes.length >> 1);
		new Uint8Array(pcm.buffer).set(bytes.subarray(0, pcm.length * 2));
		return pcm;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

interface Recognition extends Transcript {
	/** Mean token logprob of the answer; higher is more confident. */
	score: number;
}

interface RecognizeOptions {
	prompt?: string;
	/** Force a language (English name, e.g. "Romanian") instead of detecting it. */
	language?: string;
	signal?: AbortSignal;
}

const baseUrl = () => ASR_BASE_URL.replace(/\/$/, '');

function requestSignal(signal?: AbortSignal) {
	const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Qwen3-ASR on llama-server: audio goes in as a chat message. */
async function recognizeQwen(
	pcm: Int16Array,
	model: string,
	options: RecognizeOptions
): Promise<Recognition> {
	const { prompt, language, signal } = options;
	const messages: unknown[] = [];
	// Qwen3-ASR treats system text as context: names and terms in it are spelled right.
	if (prompt?.trim()) messages.push({ role: 'system', content: prompt.trim() });
	messages.push({
		role: 'user',
		content: [
			{
				type: 'input_audio',
				input_audio: { data: Buffer.from(toWav(pcm)).toString('base64'), format: 'wav' }
			}
		]
	});
	// Prefilling the answer's language tag makes the model transcribe in that language.
	if (language) messages.push({ role: 'assistant', content: `language ${language}<asr_text>` });

	const res = await fetch(`${baseUrl()}/chat/completions`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ model, messages, temperature: 0, logprobs: true }),
		signal: requestSignal(signal)
	});
	if (!res.ok) throw new Error(`Speech model failed (${res.status}): ${await errorText(res)}`);
	const body = (await res.json()) as {
		choices?: {
			message?: { content?: string };
			logprobs?: { content?: { logprob: number }[] };
		}[];
	};
	const choice = body.choices?.[0];
	const transcript = parseTranscript(choice?.message?.content ?? '');
	const logprobs = choice?.logprobs?.content ?? [];
	return {
		text: transcript.text,
		language: transcript.language ?? language,
		score: logprobs.reduce((sum, t) => sum + t.logprob, 0) / Math.max(1, logprobs.length)
	};
}

const expected = ASR_LANGUAGES.split(',')
	.map((l) => l.trim())
	.filter(Boolean);

function isExpected(language: string) {
	return expected.some((l) => l.toLowerCase() === language.toLowerCase());
}

/**
 * Detection is unreliable on short clips full of names: Romanian comes back
 * as Italian, or as Russian written in Cyrillic. When the detected language
 * is not one the user speaks, transcribe once per expected language and keep
 * the most confident. (Across *all* languages confidence does not work: a
 * Cyrillic transliteration scores higher than the correct Romanian.)
 */
async function transcribeQwen(
	pcm: Int16Array,
	model: string,
	options: RecognizeOptions
): Promise<Transcript> {
	const detected = await recognizeQwen(pcm, model, options);
	if (options.language || !detected.language || !expected.length || isExpected(detected.language)) {
		return detected;
	}
	let best: Recognition | undefined;
	for (const language of expected) {
		const forced = await recognizeQwen(pcm, model, { ...options, language });
		if (!best || forced.score > best.score) best = forced;
	}
	return best ?? detected;
}

/** Look up a language (English name or ISO code) among those an engine knows. */
function findLanguage(
	engine: CrispEngine,
	wanted: string
): { name: string; code: string } | undefined {
	const lower = wanted.toLowerCase();
	const hit = Object.entries(engine.languages).find(
		([name, code]) => name.toLowerCase() === lower || code === lower
	);
	return hit && { name: hit[0], code: hit[1] };
}

/**
 * The language to send a CrispASR engine: the requested one (English name or
 * ISO code), else, for an engine that cannot detect, the first expected
 * language it supports, else English. Undefined means let the engine detect.
 */
export function crispLanguage(
	engine: CrispEngine,
	requested?: string
): { name: string; code: string } | undefined {
	if (requested) {
		const hit = findLanguage(engine, requested);
		if (!hit) throw new AudioError(`${engine.label} does not support ${requested}`);
		return hit;
	}
	if (engine.detect !== 'none') return undefined;
	for (const name of expected) {
		const hit = findLanguage(engine, name);
		if (hit) return hit;
	}
	return { name: 'English', code: 'en' };
}

/**
 * One request to CrispASR's OpenAI-style /audio/transcriptions. `code` is an
 * ISO code, `auto` to have the server detect it, or undefined to send none.
 */
async function recognizeCrisp(
	pcm: Int16Array,
	engine: CrispEngine,
	code: string | undefined,
	signal?: AbortSignal
): Promise<Recognition> {
	const form = new FormData();
	form.append('file', new Blob([toWav(pcm)], { type: 'audio/wav' }), 'audio.wav');
	form.append('model', engine.model);
	if (code) form.append('language', code);
	form.append('response_format', 'verbose_json');
	const res = await fetch(`${baseUrl()}/audio/transcriptions`, {
		method: 'POST',
		body: form,
		signal: requestSignal(signal)
	});
	if (!res.ok) throw new Error(`Speech model failed (${res.status}): ${await errorText(res)}`);
	const body = (await res.json()) as {
		text?: string;
		language?: string;
		segments?: { avg_logprob?: number }[];
	};
	const logprobs = (body.segments ?? []).flatMap((s) => s.avg_logprob ?? []);
	// With detection off the server echoes `auto`, or its -l default: not a finding.
	const reported = code && body.language ? body.language : undefined;
	return {
		text: (body.text ?? '').trim(),
		language: reported && (findLanguage(engine, reported)?.name ?? reported),
		score: logprobs.length
			? logprobs.reduce((sum, lp) => sum + lp, 0) / logprobs.length
			: Number.NEGATIVE_INFINITY
	};
}

/**
 * Canary is told the language and decodes in it, so speech in another one
 * comes out translated. CrispASR's detection (ECAPA) is right on ~99.5% of
 * FLEURS clips; when it names a language the user does not speak, transcribe
 * once per expected language and keep the most confident. (On 883 Romanian
 * clips a forced English translation outscored the Romanian 12 times, so the
 * confidence check only arbitrates detection misses, never replaces it.)
 */
async function transcribeCrisp(
	pcm: Int16Array,
	engine: CrispEngine,
	options: RecognizeOptions
): Promise<Transcript> {
	const language = crispLanguage(engine, options.language);
	if (language || engine.detect === 'model') {
		const result = await recognizeCrisp(pcm, engine, language?.code, options.signal);
		return { text: result.text, language: language?.name };
	}
	const detected = await recognizeCrisp(pcm, engine, 'auto', options.signal);
	if (!expected.length || (detected.language && isExpected(detected.language))) return detected;
	let best: Recognition | undefined;
	for (const name of expected) {
		const code = findLanguage(engine, name)?.code;
		if (!code) continue;
		const forced = await recognizeCrisp(pcm, engine, code, options.signal);
		if (!best || forced.score > best.score) best = forced;
	}
	return best ?? detected;
}

/** llama-swap, llama-server and CrispASR answer `{ error: string }` or `{ error: { message } }`. */
async function errorText(res: Response): Promise<string> {
	const raw = await res.text();
	try {
		const { error } = JSON.parse(raw) as { error?: string | { message?: string } };
		const message = typeof error === 'string' ? error : error?.message;
		if (message) return message;
	} catch {
		// Not JSON; fall through to the raw body.
	}
	return raw.slice(0, 300);
}

export interface TranscribeResult extends Transcript {
	engine: EngineId;
	/** Seconds of audio received. */
	duration: number;
}

/** Turn a voice message (any common audio format) into text. */
export async function transcribe(
	audio: Uint8Array,
	options: RecognizeOptions & { engine?: string } = {}
): Promise<TranscribeResult> {
	const engine = findEngine(options.engine ?? DEFAULT_ENGINE);
	if (!engine) throw new AudioError(`Unknown speech model: ${options.engine}`);
	// Fail fast on a language the engine cannot do, before decoding anything.
	if (engine.protocol === 'transcriptions') crispLanguage(engine, options.language);

	const pcm = await decode(audio, options.signal);
	const duration = Math.round(seconds(pcm) * 10) / 10;
	if (seconds(pcm) > MAX_SECONDS) {
		throw new AudioError(`Audio is longer than ${MAX_SECONDS / 60} minutes`);
	}
	if (!hasSpeech(pcm)) return { text: '', engine: engine.id, duration };

	// Sequential on purpose: llama-swap serves each model with a single slot.
	const parts: Transcript[] = [];
	for (const chunk of splitChunks(pcm, engine.chunkSeconds)) {
		if (!hasSpeech(chunk)) continue;
		parts.push(
			engine.protocol === 'chat'
				? await transcribeQwen(chunk, engine.model, options)
				: await transcribeCrisp(chunk, engine, options)
		);
	}
	return {
		text: parts
			.map((p) => p.text)
			.filter(Boolean)
			.join(' '),
		language: parts.find((p) => p.language)?.language,
		engine: engine.id,
		duration
	};
}
