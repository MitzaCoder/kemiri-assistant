import { error } from '@sveltejs/kit';
import { getSession } from '#lib/server/pi/sessions';
import type { WireEvent } from '#lib/pi/types';
import type { RequestHandler } from './$types';

const HEARTBEAT_MS = 15_000;

/**
 * Server-sent events for one chat: a `snapshot` event with the full state,
 * then every `WireEvent` as a default `message` event.
 */
export const GET: RequestHandler = async ({ params, request }) => {
	const live = await getSession(params.id);
	if (!live) error(404, 'Chat not found');

	const encoder = new TextEncoder();
	let cleanup = () => {};

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			const write = (chunk: string) => {
				try {
					controller.enqueue(encoder.encode(chunk));
				} catch {
					cleanup();
				}
			};

			write(`event: snapshot\ndata: ${JSON.stringify(live.snapshot())}\n\n`);
			const unwatch = live.watch((event: WireEvent) => write(`data: ${JSON.stringify(event)}\n\n`));
			const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);

			cleanup = () => {
				clearInterval(heartbeat);
				unwatch();
				cleanup = () => {};
			};
			request.signal.addEventListener('abort', () => {
				cleanup();
				try {
					controller.close();
				} catch {
					// Already closed.
				}
			});
		},
		cancel() {
			cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
			'x-accel-buffering': 'no'
		}
	});
};
