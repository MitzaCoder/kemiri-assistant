/**
 * The pairing contract with the Android app (AUTH.md): one path better-auth
 * mounts and one lifetime. The path is relative to better-auth's base path,
 * so the exchange is `POST /api/auth/pair`.
 */

export const PAIR_ENDPOINT = '/pair';

/** Five minutes: long enough to scan a code or copy a link, short enough to forget. */
export const PAIR_TOKEN_TTL_SECONDS = 5 * 60;
