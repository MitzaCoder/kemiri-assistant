/**
 * The server's configuration for pairing (AUTH.md): the URLs it is reachable
 * at, which every origin check follows, and the name it answers with. Kept
 * apart from the rest of pairing so `#lib/server/auth` and the public
 * `/.well-known/kemiri-assistant` route read the same list without importing each other.
 */
import { KEMIRI_ASSISTANT_PUBLIC_URLS, KEMIRI_ASSISTANT_SERVER_NAME } from '$app/env/private';
import { parsePublicUrls, type ServerRoute } from './routes';

/** The URLs this server answers on, as `GET /.well-known/kemiri-assistant` reports them. */
export const PUBLIC_ROUTES: ServerRoute[] = parsePublicUrls(KEMIRI_ASSISTANT_PUBLIC_URLS);

/** The server's display name; the assistant's own name is a separate setting. */
export const SERVER_NAME = KEMIRI_ASSISTANT_SERVER_NAME?.trim() || 'Kemiri Assistant';
