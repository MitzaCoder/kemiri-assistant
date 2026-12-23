import type { PairLinks } from './links';

/**
 * What a pairing link prints as, on the server's console and by `bun run pair`:
 * the browser link for every route the server answers on, then the app link
 * whose QR code a phone scans.
 */

export interface PairingOffer {
	/** One per route: the device may reach a different one than the server would pick. */
	browser: string[];
	/** The Android app's link, on the first route that is not loopback if there is one. */
	app: string;
	expiresAt: Date;
}

export function describePairing({ browser, app, expiresAt }: PairingOffer): string {
	return [
		'Pair a device with this server:',
		'',
		...browser.map((link) => `  browser: ${link}`),
		`  app:     ${app}`,
		'',
		`Each link works once, by ${clock(expiresAt)}. Scan the code below with the Kemiri Assistant app:`
	].join('\n');
}

/** The links as Settings shows them: one browser link per route, and the app's. */
export function offerLinks(links: PairLinks[], expiresAt: Date): PairingOffer {
	return {
		browser: links.map((link) => link.browser),
		app: links[0].app,
		expiresAt
	};
}

function clock(date: Date): string {
	return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
