import type { Api, Model } from '@earendil-works/pi-ai';
import { createChecker } from './checker';
import { beginForeground } from './foreground';
import { getModelRuntime, modelFor } from './runtime';

/**
 * The models an OpenAI-compatible server has loaded, from llama-swap's
 * `/running` next to its `/v1`; undefined for servers that do not say.
 */
async function loaded(model: Model<Api>): Promise<ReadonlySet<string> | undefined> {
	if (!model.baseUrl) return undefined;
	const res = await fetch(new URL('/running', model.baseUrl), {
		signal: AbortSignal.timeout(2000)
	});
	if (!res.ok) return undefined;
	const body = (await res.json()) as { running?: { model?: unknown; state?: unknown }[] };
	if (!Array.isArray(body.running)) return undefined;
	return new Set(
		body.running.flatMap((r) =>
			typeof r.model === 'string' && r.state !== 'stopping' ? [r.model] : []
		)
	);
}

/** The command checker chats use: the model picked for command checks in Settings → Models. */
export const commandChecker = createChecker({
	model: () => modelFor('guard'),
	complete: async (model, context, options) => {
		// The user waits on the guard dialog while this runs: subagents wait to start.
		const end = beginForeground();
		try {
			return await (await getModelRuntime()).completeSimple(model, context, options);
		} finally {
			end();
		}
	},
	loaded
});
