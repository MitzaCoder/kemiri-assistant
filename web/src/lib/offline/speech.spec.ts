import { describe, expect, it } from 'vitest';
import { parseSpeechPath, rangeOf, ranged, speechPath } from './speech';

describe('speech paths', () => {
	it('name a reply by its chat and turn, and back', () => {
		const path = speechPath('01a0f72f-b459', 1790853494927);
		expect(path).toBe('/api/sessions/01a0f72f-b459/speech/1790853494927');
		expect(parseSpeechPath(path)).toEqual({ chat: '01a0f72f-b459', turn: 1790853494927 });
		expect(parseSpeechPath('/api/sessions/x/transcript')).toBeUndefined();
	});
});

describe('rangeOf', () => {
	it('reads the ranges <audio> asks for', () => {
		expect(rangeOf('bytes=0-', 1000)).toEqual({ start: 0, end: 999 });
		expect(rangeOf('bytes=100-199', 1000)).toEqual({ start: 100, end: 199 });
		expect(rangeOf('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 });
		expect(rangeOf('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
	});

	it('refuses what it cannot serve', () => {
		expect(rangeOf(null, 1000)).toBeUndefined();
		expect(rangeOf('bytes=1000-', 1000)).toBeUndefined();
		expect(rangeOf('bytes=5-1', 1000)).toBeUndefined();
		expect(rangeOf('items=0-1', 1000)).toBeUndefined();
	});
});

describe('ranged', () => {
	const kept = () =>
		new Response(new Uint8Array([...Array(10).keys()]), {
			headers: { 'content-type': 'audio/ogg' }
		});

	it('serves a kept reply whole', async () => {
		const res = await ranged(kept(), null);
		expect(res.status).toBe(200);
		expect(res.headers.get('content-length')).toBe('10');
		expect(res.headers.get('content-type')).toBe('audio/ogg');
	});

	it('serves the part a range asks for', async () => {
		const res = await ranged(kept(), 'bytes=2-4');
		expect(res.status).toBe(206);
		expect(res.headers.get('content-range')).toBe('bytes 2-4/10');
		expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([2, 3, 4]);
	});
});
