/** Everything here works on 16 kHz mono signed 16-bit PCM, the format Qwen3-ASR expects. */
export const SAMPLE_RATE = 16_000;

const FRAME = SAMPLE_RATE * 0.03; // 30 ms
/** Frames quieter than this are silence. Browser mics with AGC idle around -60..-50 dBFS. */
const SPEECH_DBFS = -50;
/** A clip with less loud audio than this in total has no speech. */
const MIN_SPEECH_SECONDS = 0.3;

export function seconds(pcm: Int16Array): number {
	return pcm.length / SAMPLE_RATE;
}

function rms(pcm: Int16Array, start: number, end: number): number {
	let sum = 0;
	for (let i = start; i < end; i++) sum += pcm[i] * pcm[i];
	return Math.sqrt(sum / Math.max(1, end - start));
}

/**
 * Energy gate. Qwen3-ASR happily "transcribes" silence and room noise into
 * fluent sentences in random languages, so near-silent clips must never
 * reach the model.
 */
export function hasSpeech(pcm: Int16Array): boolean {
	const threshold = 32768 * 10 ** (SPEECH_DBFS / 20);
	const needed = Math.ceil((MIN_SPEECH_SECONDS * SAMPLE_RATE) / FRAME);
	let loud = 0;
	for (let start = 0; start < pcm.length; start += FRAME) {
		if (rms(pcm, start, Math.min(pcm.length, start + FRAME)) >= threshold && ++loud >= needed) {
			return true;
		}
	}
	return false;
}

/**
 * Split long audio into chunks of at most `maxSeconds`, cutting each at the
 * quietest 30 ms frame of its last `searchSeconds` so words are not sliced.
 */
export function splitChunks(pcm: Int16Array, maxSeconds = 120, searchSeconds = 20): Int16Array[] {
	const max = maxSeconds * SAMPLE_RATE;
	const search = Math.min(searchSeconds * SAMPLE_RATE, max / 2);
	const chunks: Int16Array[] = [];
	let start = 0;
	while (pcm.length - start > max) {
		let cut = start + max;
		let quietest = Infinity;
		for (let at = start + max - search; at + FRAME <= start + max; at += FRAME) {
			const level = rms(pcm, at, at + FRAME);
			if (level < quietest) {
				quietest = level;
				cut = at + FRAME / 2;
			}
		}
		chunks.push(pcm.subarray(start, cut));
		start = cut;
	}
	chunks.push(pcm.subarray(start));
	return chunks;
}

export function toWav(pcm: Int16Array): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(44 + pcm.length * 2);
	const view = new DataView(bytes.buffer);
	const ascii = (at: number, s: string) => {
		for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i));
	};
	ascii(0, 'RIFF');
	view.setUint32(4, 36 + pcm.length * 2, true);
	ascii(8, 'WAVE');
	ascii(12, 'fmt ');
	view.setUint32(16, 16, true); // fmt chunk size
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, SAMPLE_RATE, true);
	view.setUint32(28, SAMPLE_RATE * 2, true); // byte rate
	view.setUint16(32, 2, true); // block align
	view.setUint16(34, 16, true); // bits per sample
	ascii(36, 'data');
	view.setUint32(40, pcm.length * 2, true);
	for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
	return bytes;
}

export interface Transcript {
	text: string;
	/** Language the model detected, e.g. "Romanian"; undefined when none. */
	language?: string;
}

/** Qwen3-ASR answers `language Romanian<asr_text>Bună ziua.` */
export function parseTranscript(content: string): Transcript {
	const match = /^\s*language\s+([^<]*?)\s*<asr_text>([\s\S]*)$/.exec(content);
	if (!match) return { text: content.trim() };
	const language = match[1] && match[1].toLowerCase() !== 'none' ? match[1] : undefined;
	return { text: match[2].trim(), language };
}
