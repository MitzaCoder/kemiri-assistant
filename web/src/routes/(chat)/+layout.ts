import { getModels } from '#lib/chat.remote';
import { offline } from '#lib/offline/store.svelte';

// The chat is a live client app driven by server-sent events; skip SSR.
export const ssr = false;

/** The models, from the server, or offline from the browser's copy (`#lib/offline`). */
export async function load() {
	offline.start();
	try {
		const catalog = await getModels();
		if (catalog.assistantName) offline.initialName = catalog.assistantName;
		return { catalog };
	} catch (err) {
		await offline.ready();
		if (offline.catalog) return { catalog: offline.catalog };
		throw err;
	}
}
