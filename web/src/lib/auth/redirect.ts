/** A `redirect` parameter is a path in this app, never an address elsewhere. */
export function safeRedirect(target: string | null | undefined): string {
	return target?.startsWith('/') && !target.startsWith('//') ? target : '/';
}
