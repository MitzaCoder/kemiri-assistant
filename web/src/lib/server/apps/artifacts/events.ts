import type { ArtifactStore } from './store';

/**
 * An artifact's events as an SSE stream (`[id]/events`): `build`, `data`,
 * `state` and `manifest`. Every enqueue is guarded and every listener and
 * timer is dropped on `cancel` or abort, so a frame that closes or reloads
 * cannot make the heartbeat write into a closed controller and take the
 * server down (`ERR_INVALID_STATE`).
 */

const KEEP_ALIVE_MS = 20_000;

export function artifactEvents(
	store: ArtifactStore,
	id: string,
	signal: AbortSignal
): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	let controller: ReadableStreamDefaultController<Uint8Array>;
	let closed = false;
	let keepAlive: ReturnType<typeof setInterval> | undefined;

	function cleanup() {
		if (closed) return;
		closed = true;
		if (keepAlive) clearInterval(keepAlive);
		store.events.off('build', onBuild);
		store.events.off('data', onData);
		store.events.off('state', onState);
		store.events.off('manifest', onManifest);
	}

	function enqueue(text: string) {
		if (closed) return;
		try {
			controller.enqueue(encoder.encode(text));
		} catch {
			// The client is gone: stop quietly rather than throw into the timer.
			cleanup();
		}
	}

	function send(event: string, data: unknown) {
		enqueue(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
	}

	const onBuild = (payload: { artifact: string; id: string | null; ok: boolean }) => {
		if (payload.artifact === id) send('build', { id: payload.id, ok: payload.ok });
	};
	const onData = (payload: { artifact: string; name: string }) => {
		if (payload.artifact === id) send('data', { name: payload.name });
	};
	const onState = (payload: {
		artifact: string;
		key: string;
		value: unknown;
		version: string;
		by?: string;
	}) => {
		if (payload.artifact !== id) return;
		send('state', {
			key: payload.key,
			value: payload.value,
			version: payload.version,
			...(payload.by ? { by: payload.by } : {})
		});
	};
	const onManifest = (payload: { artifact: string }) => {
		if (payload.artifact === id) send('manifest', {});
	};

	return new ReadableStream<Uint8Array>({
		start(streamController) {
			controller = streamController;
			store.events.on('build', onBuild);
			store.events.on('data', onData);
			store.events.on('state', onState);
			store.events.on('manifest', onManifest);
			keepAlive = setInterval(() => enqueue(': keep-alive\n\n'), KEEP_ALIVE_MS);
			keepAlive.unref?.();
			signal.addEventListener('abort', cleanup, { once: true });
		},
		cancel() {
			cleanup();
		}
	});
}
