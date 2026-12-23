import { createAuthClient } from 'better-auth/svelte';

/**
 * Sign-in, sign-out and the session from the browser. The endpoints live at
 * `/api/auth` on this origin and set the cookie through SvelteKit
 * (`sveltekitCookies` in `#lib/server/auth`). The Android app uses the same
 * endpoints with a bearer token instead (AUTH.md).
 */
export const authClient = createAuthClient();
