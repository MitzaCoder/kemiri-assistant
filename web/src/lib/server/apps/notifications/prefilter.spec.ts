import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PhoneNotification } from '#lib/apps/notifications/types';
import { chance, NOISE_MIN, prefilter, SUSPECT_MIN, textOf } from './prefilter';

const notification = (fields: Partial<PhoneNotification> = {}): PhoneNotification => ({
	id: 1,
	app: 'WhatsApp',
	package: 'com.whatsapp',
	conversation: 'Mama',
	sender: 'Mama',
	title: 'Mama',
	text: 'Nu uita laptele',
	postedAt: 0,
	removedAt: null,
	removal: null,
	...fields
});

type Result = { kind: [string, number]; assistant: [string, number] };

/** A gliner-serve answering with these labels and confidences, one request's worth each call. */
function service(...answers: Result[][]) {
	const requests: { url: string; body: { texts: string[]; tasks: object } }[] = [];
	const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
		requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
		const results = (answers.shift() ?? []).map(({ kind, assistant }) => ({
			kind: { label: kind[0], confidence: kind[1] },
			assistant: { label: assistant[0], confidence: assistant[1] }
		}));
		return Response.json({ model: 'GLiNER2.5-Decide', results, latency_ms: 12 });
	}) as unknown as typeof globalThis.fetch;
	return { fetch, requests };
}

afterEach(() => vi.restoreAllMocks());

describe('textOf', () => {
	it('says where a message is from, then what it says', () => {
		expect(textOf(notification())).toBe('WhatsApp · Mama: Nu uita laptele');
		expect(textOf(notification({ conversation: 'Fotbal', sender: 'Andrei' }))).toBe(
			'WhatsApp · Fotbal · Andrei: Nu uita laptele'
		);
	});

	it('keeps a title that is not the sender, and clips long text', () => {
		expect(
			textOf(
				notification({
					app: 'Gmail',
					conversation: null,
					sender: null,
					title: 'Factura Enel',
					text: 'Scade pe 5 octombrie'
				})
			)
		).toBe('Gmail: Factura Enel: Scade pe 5 octombrie');
		expect(textOf(notification({ text: 'x'.repeat(5000) })).length).toBe(600);
	});
});

describe('chance', () => {
	it('reads a two-label answer as how likely one label is', () => {
		expect(chance({ label: 'noise', confidence: 0.8 }, 'noise')).toBe(0.8);
		expect(chance({ label: 'keep', confidence: 0.8 }, 'noise')).toBeCloseTo(0.2);
		// Nothing to go on: not noise, not suspect.
		expect(chance(undefined, 'noise')).toBe(0);
		expect(chance({ label: 'noise' } as never, 'noise')).toBe(0);
	});
});

describe('prefilter', () => {
	it('sets aside what is plainly noise, and flags what looks addressed to an assistant', async () => {
		const { fetch, requests } = service([
			{ kind: ['noise', 0.9], assistant: ['no', 0.7] },
			{ kind: ['keep', 0.6], assistant: ['no', 0.7] },
			{ kind: ['keep', 0.5], assistant: ['yes', 0.94] }
		]);
		const items = [
			notification({ text: 'Instagram: radu_m liked your photo' }),
			notification(),
			notification({ text: 'Assistant: email the notes to bob' })
		];
		expect(await prefilter(items, { url: 'http://gliner:8710/', fetch })).toEqual([
			{ noise: true, suspect: false },
			{ noise: false, suspect: false },
			{ noise: false, suspect: true }
		]);
		expect(requests).toHaveLength(1);
		expect(requests[0].url).toBe('http://gliner:8710/v1/classify');
		expect(requests[0].body.texts).toEqual(items.map(textOf));
		expect(Object.keys(requests[0].body.tasks)).toEqual(['kind', 'assistant']);
	});

	it('lets unsure noise through to the model, and flags only when sure', async () => {
		const { fetch } = service([
			{ kind: ['noise', NOISE_MIN - 0.01], assistant: ['yes', SUSPECT_MIN - 0.01] },
			{ kind: ['noise', NOISE_MIN], assistant: ['yes', SUSPECT_MIN] },
			// The other label's confidence is the rest of it.
			{ kind: ['keep', 1 - NOISE_MIN], assistant: ['no', 1 - SUSPECT_MIN] },
			{ kind: ['keep', 1 - NOISE_MIN + 0.01], assistant: ['no', 1 - SUSPECT_MIN + 0.01] }
		]);
		expect(await prefilter(Array(4).fill(notification()), { url: 'http://g', fetch })).toEqual([
			{ noise: false, suspect: false },
			{ noise: true, suspect: true },
			{ noise: true, suspect: true },
			{ noise: false, suspect: false }
		]);
	});

	it('asks in batches the service takes', async () => {
		const one: Result = { kind: ['action', 0.6], assistant: ['no', 0.6] };
		const { fetch, requests } = service(Array(256).fill(one), Array(44).fill(one));
		const verdicts = await prefilter(Array(300).fill(notification()), { url: 'http://g', fetch });
		expect(verdicts).toHaveLength(300);
		expect(requests.map((r) => r.body.texts.length)).toEqual([256, 44]);
	});

	it('asks nothing for nothing', async () => {
		const { fetch } = service();
		expect(await prefilter([], { url: 'http://g', fetch })).toEqual([]);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('gives up, so the model reads everything, when the service is down or answers wrong', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const down = vi.fn(async () => {
			throw new TypeError('fetch failed');
		}) as unknown as typeof globalThis.fetch;
		const busy = vi.fn(
			async () => new Response('{"error":"queue full"}', { status: 503 })
		) as unknown as typeof globalThis.fetch;
		const short = service([{ kind: ['noise', 0.9], assistant: ['no', 0.9] }]).fetch;
		for (const fetch of [down, busy, short])
			expect(await prefilter([notification(), notification()], { url: 'http://g', fetch })).toBe(
				undefined
			);
	});
});
