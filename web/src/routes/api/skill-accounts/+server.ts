import { error, json } from '@sveltejs/kit';
import { toolRoots } from '#lib/server/pi/box';
import { accountStatus, changeAccount } from '#lib/server/pi/skill-accounts';
import type { RequestHandler } from './$types';
function status() {
	return json(accountStatus(toolRoots), { headers: { 'cache-control': 'no-store' } });
}
export const GET: RequestHandler = () => status();
export const POST: RequestHandler = async ({ request }) => {
	if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') error(415);
	const body = await request.json().catch(() => null);
	if (!changeAccount(toolRoots, body)) error(400);
	return status();
};
