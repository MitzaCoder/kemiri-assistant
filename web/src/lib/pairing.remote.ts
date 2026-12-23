import { command, getRequestEvent } from '$app/server';
import { newPairingOffer } from '#lib/server/pairing';

/**
 * A one-time link for another device, from a device that is already paired
 * (AUTH.md). Settings shows the app link as a QR code and the browser links as
 * text; each works once and expires.
 */
export const createPairing = command(async () => {
	const { locals } = getRequestEvent();
	if (!locals.user) throw new Error('Not signed in');
	const { browser, app, expiresAt } = newPairingOffer();
	return { browser, app, expiresAt: expiresAt.getTime() };
});
