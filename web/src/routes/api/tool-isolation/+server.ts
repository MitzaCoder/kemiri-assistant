import { closeAllChatBrowsers } from '#lib/server/pi/chat-browser';
import { error, json } from '@sveltejs/kit';
import { agentDir, toolRoots } from '#lib/server/pi/box';
import { allowsHostTools, setIsolation } from '#lib/server/pi/isolation-setting';
import { isolationStatus } from '#lib/server/pi/tool-fence';
import type { RequestHandler } from './$types';

function response(refresh = false) {
	const status = isolationStatus(toolRoots, refresh);
	return json(
		status === 'on' || status === 'off' ? { status } : { status: 'unavailable', reason: status },
		{ headers: { 'cache-control': 'no-store' } }
	);
}
export const GET: RequestHandler = () => response();
export const POST: RequestHandler = async ({ request }) => {
	if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') error(415);
	const body = await request.json();
	if (body?.choice !== 'isolate' && body?.choice !== 'allow-host-access') error(400);
	const wasHost = allowsHostTools(agentDir);
	setIsolation(agentDir, body.choice === 'isolate');
	if (wasHost !== allowsHostTools(agentDir)) closeAllChatBrowsers();
	return response(true);
};
