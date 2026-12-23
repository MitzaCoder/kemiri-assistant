/**
 * Warming a model on llama-swap. llama-swap loads a model on the first
 * request that reaches it and unloads it after its idle timeout; a `GET` to
 * `/upstream/<model>/` is how its own UI's load button asks for one: it
 * starts the model and waits for it to be ready before it proxies, so no
 * completion is run. The upstream's own reply (CrispASR answers 404) does
 * not matter; the model is what was wanted.
 *
 * Warming is fire-and-forget (`warmModels`): it must never delay or fail the
 * request that triggered it. The speech servers are at `ASR_BASE_URL` and
 * `TTS_BASE_URL`.
 *
 * Kept free of SvelteKit imports, like the apps' stores, so tests can load
 * it alone.
 */

/** How long a warm request waits for llama-swap; if it runs out the load goes on. */
const WARM_TIMEOUT_MS = 60_000;

/**
 * Asks llama-swap at `baseUrl` (its `/v1`, e.g. `ASR_BASE_URL`) to load
 * `model`, and resolves once llama-swap has proxied the request. Rejects
 * when it cannot be reached or the wait runs out.
 */
export async function warmModel(
	baseUrl: string,
	model: string,
	fetch: typeof globalThis.fetch = globalThis.fetch
): Promise<void> {
	const url = new URL(`/upstream/${encodeURIComponent(model)}/`, baseUrl);
	// llama-swap's UI busts the cache the same way: a stale GET would not start the model.
	url.searchParams.set('_', String(Date.now()));
	await fetch(url, { signal: AbortSignal.timeout(WARM_TIMEOUT_MS) });
}

/** Warms `models` at once, each fire-and-forget; the same model twice is warmed once. */
export function warmModels(
	baseUrl: string,
	models: Iterable<string>,
	fetch: typeof globalThis.fetch = globalThis.fetch
): void {
	for (const model of new Set(models)) void warmModel(baseUrl, model, fetch).catch(() => {});
}
