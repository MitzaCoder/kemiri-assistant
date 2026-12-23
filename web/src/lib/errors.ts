/** The message of a failed remote function call (`error(400, …)` on the server), or any error. */
export function errorText(err: unknown): string {
	if (err && typeof err === 'object' && 'body' in err) {
		const body = (err as { body?: { message?: string } }).body;
		if (body?.message) return body.message;
	}
	return err instanceof Error ? err.message : String(err);
}
