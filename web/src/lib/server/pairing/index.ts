import { ensureOwner, type OwnerAdapter } from '#lib/server/auth/owner';
import { sqlite } from '#lib/server/db';
import { PUBLIC_ROUTES, SERVER_NAME } from './config';
import { pairLinks } from './links';
import { describePairing, offerLinks, type PairingOffer } from './print';
import { primaryRoute, type ServerRoute } from './routes';
import { hasPairedDevice, serverIdentity } from './store';
import { terminalQr } from './terminal';
import { mintPairingToken } from './tokens';
import { SERVER_VERSION } from './version';

/**
 * The pairing side of the app (AUTH.md, "Pairing replaces the password"): the
 * server's public description, the one-time links a device gets in with, and
 * the link printed on start while no device is paired.
 */

export interface ServerDescription {
	id: string;
	name: string;
	version: string;
	routes: ServerRoute[];
}

/** `GET /.well-known/kemiri-assistant`: public, so a client can check the id before it sends anything. */
export function serverDescription(): ServerDescription {
	return {
		id: serverIdentity(sqlite),
		name: SERVER_NAME,
		version: SERVER_VERSION,
		routes: PUBLIC_ROUTES
	};
}

/**
 * A fresh offer: a token on a browser link for every route, and the app's link
 * on the first route that is not loopback, whose QR code a phone scans.
 */
export function newPairingOffer(): PairingOffer & { token: string } {
	const primary = primaryRoute(PUBLIC_ROUTES);
	if (!primary)
		throw new Error('KEMIRI_ASSISTANT_PUBLIC_URLS names no URL this server is reachable at');
	const ordered = [primary, ...PUBLIC_ROUTES.filter((route) => route.url !== primary.url)];
	const { token, expiresAt } = mintPairingToken(sqlite);
	const id = serverIdentity(sqlite);
	return {
		...offerLinks(
			ordered.map((route) => pairLinks({ route: route.url, serverId: id, token })),
			expiresAt
		),
		token
	};
}

/**
 * On start: makes the owner if this is a first start, and prints a pairing
 * link while no device is paired, so a fresh server can be reached at all.
 * `bun run pair` does the same on demand.
 */
export async function announcePairing(adapter: OwnerAdapter): Promise<void> {
	await ensureOwner(adapter);
	if (hasPairedDevice(sqlite)) return;
	if (process.env.KEMIRI_ASSISTANT_PAIRING_LOG === 'hint') {
		console.log('Pair a device with the pair command for this installation.');
		return;
	}
	const offer = newPairingOffer();
	console.log(`${describePairing(offer)}\n\n${terminalQr(offer.app)}\n`);
}
