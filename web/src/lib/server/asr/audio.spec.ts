import { describe, expect, it } from 'vitest';
import { hasSpeech, parseTranscript, SAMPLE_RATE, splitChunks, toWav } from './audio';

function tone(secs: number, amplitude: number): Int16Array {
	const pcm = new Int16Array(Math.round(secs * SAMPLE_RATE));
	for (let i = 0; i < pcm.length; i++) {
		pcm[i] = Math.round(amplitude * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE));
	}
	return pcm;
}

function concat(...parts: Int16Array[]): Int16Array {
	const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

describe('hasSpeech', () => {
	it('rejects digital silence and a faint noise floor', () => {
		expect(hasSpeech(new Int16Array(5 * SAMPLE_RATE))).toBe(false);
		expect(hasSpeech(tone(5, 60))).toBe(false); // ~ -57 dBFS
	});

	it('accepts normal speech levels', () => {
		expect(hasSpeech(tone(1, 3000))).toBe(true); // ~ -24 dBFS
	});

	it('ignores a click shorter than the minimum speech length', () => {
		expect(hasSpeech(concat(new Int16Array(SAMPLE_RATE), tone(0.1, 8000)))).toBe(false);
	});
});

describe('splitChunks', () => {
	it('keeps short audio whole', () => {
		const pcm = tone(30, 3000);
		expect(splitChunks(pcm, 120)).toEqual([pcm]);
	});

	it('cuts inside the quiet gap near the chunk limit', () => {
		// 100 s of "speech", a 1 s pause, then 50 s more.
		const pcm = concat(tone(100, 3000), new Int16Array(SAMPLE_RATE), tone(50, 3000));
		const chunks = splitChunks(pcm, 120, 30);
		expect(chunks).toHaveLength(2);
		const cut = chunks[0].length / SAMPLE_RATE;
		expect(cut).toBeGreaterThanOrEqual(100);
		expect(cut).toBeLessThanOrEqual(101);
		expect(chunks[0].length + chunks[1].length).toBe(pcm.length);
	});

	it('never exceeds the limit', () => {
		const chunks = splitChunks(tone(500, 3000), 120);
		expect(chunks.length).toBeGreaterThanOrEqual(5);
		for (const c of chunks) expect(c.length).toBeLessThanOrEqual(120 * SAMPLE_RATE);
	});
});

describe('toWav', () => {
	it('writes a 16 kHz mono 16-bit PCM header', () => {
		const wav = toWav(new Int16Array([1, -1, 32767]));
		const view = new DataView(wav.buffer);
		expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe('RIFF');
		expect(new TextDecoder().decode(wav.subarray(8, 16))).toBe('WAVEfmt ');
		expect(view.getUint16(22, true)).toBe(1);
		expect(view.getUint32(24, true)).toBe(16_000);
		expect(view.getUint32(40, true)).toBe(6);
		expect(view.getInt16(46, true)).toBe(-1);
		expect(wav.length).toBe(50);
	});
});

describe('parseTranscript', () => {
	it('splits the language tag from the text', () => {
		expect(parseTranscript('language Romanian<asr_text>Bună ziua, Kemiri.')).toEqual({
			text: 'Bună ziua, Kemiri.',
			language: 'Romanian'
		});
	});

	it('drops a "None" language and keeps untagged output as text', () => {
		expect(parseTranscript('language None<asr_text>')).toEqual({ text: '', language: undefined });
		expect(parseTranscript(' plain text ')).toEqual({ text: 'plain text' });
	});
});
