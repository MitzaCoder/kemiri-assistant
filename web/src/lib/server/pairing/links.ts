/**
 * The links that pair a device (AUTH.md). Both carry the token in the fragment,
 * which a browser never sends to a server and so never reaches a log.
 *
 * The custom scheme changes when the project is renamed: `PAIR_URL_SCHEME` here,
 * and the Android manifest, are the only places that name it.
 */

export const PAIR_URL_SCHEME = 'kemiri-assistant';

export interface PairLinks {
	/** For a browser: `/pair` exchanges it and strips it from the address bar. */
	browser: string;
	/** For the Android app, which the phone's camera opens from the QR code. */
	app: string;
}

export function pairLinks({
	route,
	serverId,
	token
}: {
	/** One of the server's routes, e.g. `https://kemiri-assistant.example.ts.net`. */
	route: string;
	serverId: string;
	token: string;
}): PairLinks {
	const server = route.replace(/\/+$/, '');
	const query = new URLSearchParams({ server, id: serverId });
	return {
		browser: `${server}/pair#token=${encodeURIComponent(token)}`,
		app: `${PAIR_URL_SCHEME}://pair?${query}#token=${encodeURIComponent(token)}`
	};
}
