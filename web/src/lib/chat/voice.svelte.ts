import { resolve } from '$app/paths';
import { DEFAULT_ENGINE, findEngine, type EngineId } from '#lib/asr/engines';
import { speech } from './speech.svelte';

export type VoiceStatus = 'idle' | 'recording' | 'transcribing';

export interface Transcription {
	text: string;
	language?: string;
	duration: number;
}

/** Recording auto-stops here; the server accepts up to 10 minutes. */
export const MAX_RECORD_SECONDS = 5 * 60;

/** Preferred first; Safari only records mp4. */
const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];

/**
 * `getUserMedia` only exists in secure contexts (HTTPS or localhost). Over
 * plain HTTP the composer falls back to picking/recording an audio file.
 */
export function canRecord(): boolean {
	return (
		typeof navigator !== 'undefined' &&
		!!navigator.mediaDevices?.getUserMedia &&
		typeof MediaRecorder !== 'undefined'
	);
}

const ENGINE_KEY = 'kemiri-assistant.voice.engine';

/** The speech model picked on this device. */
export function savedEngine(): EngineId {
	try {
		return findEngine(localStorage.getItem(ENGINE_KEY))?.id ?? DEFAULT_ENGINE;
	} catch {
		return DEFAULT_ENGINE;
	}
}

export function saveEngine(engine: EngineId) {
	try {
		localStorage.setItem(ENGINE_KEY, engine);
	} catch {
		// Private mode or storage disabled: the choice lasts for this page only.
	}
}

export async function transcribe(
	audio: Blob,
	engine: EngineId,
	signal?: AbortSignal
): Promise<Transcription> {
	// A raw audio body rather than multipart: behind the tailnet HTTPS proxy the
	// app sees http://, and Kit's CSRF check rejects cross-origin form posts.
	const url = `${resolve('/api/transcribe')}?engine=${encodeURIComponent(engine)}`;
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': audio.type || 'application/octet-stream' },
		body: audio,
		signal
	});
	if (!res.ok) {
		const body = (await res.json().catch(() => undefined)) as { message?: string } | undefined;
		throw Object.assign(new Error(body?.message ?? `HTTP ${res.status}`), { status: res.status });
	}
	return res.json();
}

/**
 * Voice message input: record from the microphone (or take an audio file),
 * send it to `/api/transcribe` and hand the text back for review.
 */
export class VoiceInput {
	status = $state<VoiceStatus>('idle');
	/** Seconds recorded so far. */
	elapsed = $state(0);
	engine = $state<EngineId>(DEFAULT_ENGINE);

	#recorder?: MediaRecorder;
	#chunks: Blob[] = [];
	#timer?: ReturnType<typeof setInterval>;
	#abort?: AbortController;
	#discard = false;

	constructor(
		private readonly handlers: {
			ontext: (text: string) => void;
			/** The audio held no speech. */
			onempty: () => void;
			onerror: (error: unknown) => void;
			/** Recording hit MAX_RECORD_SECONDS and was stopped. */
			onlimit: () => void;
			/** The server was out of reach: the recording, to keep for later (`#lib/offline`). */
			onoffline?: (audio: Blob) => void;
		}
	) {}

	async start() {
		if (this.status !== 'idle') return;
		// Ask llama-swap for the model now, before the recording ends and the
		// transcription waits for it; fire-and-forget, and the engine is known.
		void fetch(`${resolve('/api/transcribe/warm')}?engine=${encodeURIComponent(this.engine)}`, {
			method: 'POST'
		}).catch(() => {});
		// A reply read aloud would be heard by the microphone, and talked over.
		speech.stop();
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
			});
		} catch (err) {
			this.handlers.onerror(err);
			return;
		}

		const mimeType = MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
		const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
		this.#recorder = recorder;
		this.#chunks = [];
		this.#discard = false;
		recorder.ondataavailable = (e) => {
			if (e.data.size) this.#chunks.push(e.data);
		};
		recorder.onstop = () => {
			for (const track of stream.getTracks()) track.stop();
			clearInterval(this.#timer);
			this.#recorder = undefined;
			const blob = new Blob(this.#chunks, { type: recorder.mimeType });
			this.#chunks = [];
			if (this.#discard || !blob.size) {
				this.status = 'idle';
				return;
			}
			void this.transcribeFile(blob);
		};

		recorder.start(1000);
		this.status = 'recording';
		this.elapsed = 0;
		const started = Date.now();
		this.#timer = setInterval(() => {
			this.elapsed = Math.floor((Date.now() - started) / 1000);
			if (this.elapsed >= MAX_RECORD_SECONDS) {
				this.handlers.onlimit();
				this.stop();
			}
		}, 250);
	}

	/** Stop recording and transcribe what was captured. */
	stop() {
		if (this.#recorder?.state === 'recording') this.#recorder.stop();
	}

	/** Throw away the recording, or abandon a transcription in flight. */
	cancel() {
		this.#discard = true;
		this.stop();
		this.#abort?.abort();
	}

	async transcribeFile(audio: Blob) {
		this.status = 'transcribing';
		const abort = new AbortController();
		this.#abort = abort;
		try {
			const { text } = await transcribe(audio, this.engine, abort.signal);
			if (abort.signal.aborted) return;
			if (text) this.handlers.ontext(text);
			else this.handlers.onempty();
		} catch (err) {
			if (abort.signal.aborted) return;
			// A request that never reached the server, rather than one it refused.
			if (err instanceof TypeError && this.handlers.onoffline) this.handlers.onoffline(audio);
			else this.handlers.onerror(err);
		} finally {
			if (this.#abort === abort) {
				this.#abort = undefined;
				this.status = 'idle';
			}
		}
	}
}
