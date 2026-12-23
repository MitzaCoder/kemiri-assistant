// Makes a one-time pairing link (AUTH.md): a browser link for every route this
// server answers on, and the Android app's link as a terminal QR code. With no
// device left, this is the only way in.
//
//   bun run pair
//
// Reads DATABASE_URL and KEMIRI_ASSISTANT_PUBLIC_URLS from the environment or `.env`.
// Start the server first to create or upgrade its database.
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import * as schema from '../src/lib/server/db/schema';
import { createAuth } from '../src/lib/server/auth/options';
import { ensureOwner } from '../src/lib/server/auth/owner';
import { pairLinks } from '../src/lib/server/pairing/links';
import { describePairing, offerLinks } from '../src/lib/server/pairing/print';
import { parsePublicUrls, primaryRoute } from '../src/lib/server/pairing/routes';
import { serverIdentity } from '../src/lib/server/pairing/store';
import { terminalQr } from '../src/lib/server/pairing/terminal';
import { mintPairingToken } from '../src/lib/server/pairing/tokens';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
	console.error('DATABASE_URL is not set (see .env.example).');
	process.exit(1);
}

const client = new Database(databaseUrl);
client.exec('PRAGMA busy_timeout = 5000');

if (!hasTable(client, 'user')) {
	client.close();
	console.error(
		`${databaseUrl} has no account tables yet. Start the server first, then try again.`
	);
	process.exit(1);
}

try {
	const routes = parsePublicUrls(process.env.KEMIRI_ASSISTANT_PUBLIC_URLS);
	const primary = primaryRoute(routes);
	if (!primary)
		throw new Error('KEMIRI_ASSISTANT_PUBLIC_URLS names no URL this server is reachable at.');

	const db = drizzle(client, { schema });
	const auth = createAuth({
		db,
		publicUrls: routes.map((route) => route.url),
		// This process answers no requests: the secret only has to exist and be stable.
		secret: process.env.BETTER_AUTH_SECRET || `cli-only-${'0'.repeat(48)}`
	});
	await ensureOwner((await auth.$context).internalAdapter);

	const { token, expiresAt } = mintPairingToken(client);
	const serverId = serverIdentity(client);
	const ordered = [primary, ...routes.filter((route) => route.url !== primary.url)];
	const offer = offerLinks(
		ordered.map((route) => pairLinks({ route: route.url, serverId, token })),
		expiresAt
	);
	console.log(`${describePairing(offer)}\n`);
	console.log(terminalQr(offer.app));
	console.log();
} catch (err) {
	console.error(err instanceof Error ? err.message : err);
	process.exitCode = 1;
} finally {
	client.close();
}

function hasTable(db: Database, table: string): boolean {
	return Boolean(
		db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
	);
}
