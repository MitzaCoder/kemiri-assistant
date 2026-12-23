import { error, json } from '@sveltejs/kit';
import * as v from 'valibot';
import { Conflict } from '#lib/server/sync/conflict';

/** The JSON body of an API request, validated; a 400 with the first problem otherwise. */
export async function body<S extends v.GenericSchema>(
	request: Request,
	schema: S
): Promise<v.InferOutput<S>> {
	const result = v.safeParse(schema, await request.json().catch(() => undefined));
	if (!result.success) {
		const issue = result.issues[0];
		const path = v.getDotPath(issue);
		error(400, path ? `${path}: ${issue.message}` : issue.message);
	}
	return result.output;
}

/** A route parameter checked against a schema, e.g. a UUID; a 404 otherwise. */
export function param<S extends v.GenericSchema>(value: string | undefined, schema: S) {
	const result = v.safeParse(schema, value);
	if (!result.success) error(404, 'Not found');
	return result.output as v.InferOutput<S>;
}

export const noContent = () => new Response(null, { status: 204 });

/**
 * Runs a change, answering a conflict with a change made elsewhere
 * (`Conflict`) with a 409 carrying the item as it is now: `{ message,
 * conflict: { current, fields } }`.
 */
export async function orConflict(run: () => Promise<Response> | Response): Promise<Response> {
	try {
		return await run();
	} catch (err) {
		if (!(err instanceof Conflict)) throw err;
		return json(
			{ message: err.message, conflict: { current: err.current, fields: err.fields } },
			{ status: 409 }
		);
	}
}
