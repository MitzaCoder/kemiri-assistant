import { createHash, randomBytes } from 'node:crypto';
import { PAIR_TOKEN_TTL_SECONDS } from './constants';
import type { SqliteStore } from './store';

/**
 * Pairing tokens (AUTH.md): 256 random bits, base64url, one use and five
 * minutes. Only the SHA-256 of a token is stored, so a copy of the database
 * cannot pair a device.
 */

/** Longer than any token we make: refuse it before hashing rather than work on it. */
const MAX_TOKEN_LENGTH = 512;

export interface IssuedPairingToken {
	token: string;
	expiresAt: Date;
}

export function mintPairingToken(
	store: SqliteStore,
	{
		now = new Date(),
		ttlSeconds = PAIR_TOKEN_TTL_SECONDS
	}: { now?: Date; ttlSeconds?: number } = {}
): IssuedPairingToken {
	const token = randomBytes(32).toString('base64url');
	const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
	// Dead links are no use to anyone, and they are what a table of hashes collects.
	store
		.prepare('DELETE FROM pairing_token WHERE used_at IS NOT NULL OR expires_at <= ?')
		.run(now.getTime());
	store
		.prepare('INSERT INTO pairing_token (hash, created_at, expires_at) VALUES (?, ?, ?)')
		.run(hashToken(token), now.getTime(), expiresAt.getTime());
	return { token, expiresAt };
}

/** Spends a token: true the first time it is presented before it expires, false after. */
export function consumePairingToken(
	store: SqliteStore,
	token: string,
	{ now = new Date() }: { now?: Date } = {}
): boolean {
	if (!token || token.length > MAX_TOKEN_LENGTH) return false;
	const result = store
		.prepare(
			'UPDATE pairing_token SET used_at = ? WHERE hash = ? AND used_at IS NULL AND expires_at > ?'
		)
		.run(now.getTime(), hashToken(token), now.getTime());
	const changes = (result as { changes?: number }).changes;
	return Number(changes ?? 0) > 0;
}

export function hashToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}
