// The production entry point for the CLI, containers and NixOS.
import { createServer } from 'node:http';
import { parsePublicUrls } from './src/lib/server/pairing/routes.ts';

// Adapter-node reconstructs the request URL *before* SvelteKit checks a
// remote command's Origin. Tell it the configured scheme, not a client hint.
const routes = parsePublicUrls(process.env.KEMIRI_ASSISTANT_PUBLIC_URLS).map(
	({ url }) => new URL(url)
);
process.env.PROTOCOL_HEADER = 'x-forwarded-proto';
delete process.env.HOST_HEADER;
delete process.env.PORT_HEADER;
delete process.env.ADDRESS_HEADER;
const { handler } = await import('./build/handler.js');

const server = createServer((request, response) => {
	const { headers } = request;
	const host = headers.host?.toLowerCase();
	// Origin may narrow the configured choices (same host on both default
	// ports), never introduce another origin. Native clients can omit it.
	const route = routes.find(
		({ host: authority, origin }) =>
			authority === host && (headers.origin === undefined || headers.origin === origin)
	);
	if (!route || request.headersDistinct.host?.length !== 1 || !request.url?.startsWith('/')) {
		response
			.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
			.end(
				'Address not allowed. Open a configured address, or add the trusted URL (including scheme and port) to KEMIRI_ASSISTANT_PUBLIC_URLS and restart the server.'
			);
		return;
	}
	for (const name of Object.keys(headers)) {
		if (name === 'forwarded' || name.startsWith('x-forwarded-')) delete headers[name];
	}
	// Count requests by the socket peer, never a caller-provided address.
	headers['x-forwarded-for'] = request.socket.remoteAddress;
	headers['x-forwarded-proto'] = route.protocol.slice(0, -1);
	handler(request, response, () => response.writeHead(404).end('Not found'));
});
server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1');

// Stop accepting requests, give active streams time to finish, then leave
// even if the scheduler still has timers open.
function shutdown() {
	if (!server.listening) return;
	server.close(() => process.exit(0));
	setTimeout(() => server.closeAllConnections(), 30_000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
