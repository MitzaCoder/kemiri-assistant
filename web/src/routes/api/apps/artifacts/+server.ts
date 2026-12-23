import { json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import type { RequestHandler } from './$types';

/**
 * The artifacts the user keeps, newest first: `{ artifacts: ArtifactSummary[] }`.
 * The page content itself is not here; a device fetches each artifact's
 * frame by its build id (megabytes stay out of the sync dataset).
 */
export const GET: RequestHandler = async () => json({ artifacts: artifacts.store().list() });
