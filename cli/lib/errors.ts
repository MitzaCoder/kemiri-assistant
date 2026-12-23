/** An error the CLI shows as one line, with an optional next step. */
export class CliError extends Error {
	readonly hint?: string;

	constructor(message: string, hint?: string) {
		super(message);
		this.name = 'CliError';
		this.hint = hint;
	}
}

/** A message worth showing from anything thrown, causes included. */
export function errorMessage(error: unknown): string {
	if (error instanceof Error) {
		const cause = error.cause instanceof Error ? error.cause.message : undefined;
		return cause ? `${error.message}: ${cause}` : error.message;
	}
	return String(error);
}
