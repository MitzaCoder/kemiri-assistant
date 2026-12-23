import { describe, expect, it, vi } from 'vitest';
import { warmModel, warmModels } from './llama-swap';

/** A fetch that records what it was asked for and answers, or throws, one per call. */
function service(...answers: (Response | Error)[]) {
	const requests: { url: string; init?: RequestInit }[] = [];
	const fetch = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
		requests.push({ url: String(input), init });
		const answer = answers.shift() ?? new Response(null, { status: 200 });
		if (answer instanceof Error) throw answer;
		return answer;
	}) as unknown as typeof globalThis.fetch;
	return { fetch, requests };
}

describe('warmModel', () => {
	it('GETs /upstream/<model>/ off the base, cache-busted, and waits for the load', async () => {
		const { fetch, requests } = service(new Response('nope', { status: 404 }));
		await warmModel('http://swap:12434/v1', 'parakeet-tdt-0.6b-v3', fetch);

		expect(requests).toHaveLength(1);
		const parsed = new URL(requests[0].url);
		expect(parsed.origin).toBe('http://swap:12434');
		// The `/v1` of the base goes; llama-swap serves `/upstream` at its root.
		expect(parsed.pathname).toBe('/upstream/parakeet-tdt-0.6b-v3/');
		expect(parsed.searchParams.get('_')).toBeTruthy();
		expect(requests[0].init?.signal).toBeDefined();
	});

	it('rejects when llama-swap cannot be reached', async () => {
		const { fetch } = service(new TypeError('fetch failed'));
		await expect(warmModel('http://swap/v1', 'canary-1b-v2', fetch)).rejects.toThrow(
			'fetch failed'
		);
	});
});

describe('warmModels', () => {
	it('starts every model, once each, and swallows failures', () => {
		const { fetch, requests } = service(new Response(null, { status: 200 }), new TypeError('down'));

		expect(() =>
			warmModels('http://swap:12434/v1', ['breeze-tts-2', 'omnivoice', 'breeze-tts-2'], fetch)
		).not.toThrow();

		// The fetches start synchronously, so the failure's rejection is already handled.
		expect(requests.map((r) => new URL(r.url).pathname)).toEqual([
			'/upstream/breeze-tts-2/',
			'/upstream/omnivoice/'
		]);
	});
});
