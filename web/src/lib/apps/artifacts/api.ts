import type { ArtifactDetail, ArtifactSummary, ArtifactVersion } from './types';

/** The artifacts app's HTTP API (`/api/apps/artifacts`, `docs/ARTIFACTS.md`). */

const BASE = '/api/apps/artifacts';

async function json<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, init);
	if (!res.ok) {
		let detail = '';
		try {
			detail = ((await res.json()) as { error?: string }).error ?? '';
		} catch {
			// Not JSON: the status line is the message.
		}
		throw new Error(detail || `${url}: HTTP ${res.status}`);
	}
	return (await res.json()) as T;
}

async function ok(url: string, init?: RequestInit): Promise<void> {
	const res = await fetch(url, init);
	if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
}

/** A change the app makes: a JSON body, so a production build does not refuse it as cross-site. */
function change(method: string, body?: unknown): RequestInit {
	return {
		method,
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body ?? {})
	};
}

export const artifactApi = {
	list: () => json<{ artifacts: ArtifactSummary[] }>(BASE),
	detail: (id: string) => json<{ artifact: ArtifactDetail }>(`${BASE}/${id}`),
	remove: (id: string) => ok(`${BASE}/${id}`, change('DELETE')),
	approve: (
		id: string,
		body: { connect?: { host: string; approved: boolean }[]; refresh?: boolean; link?: string }
	) => json<{ artifact: ArtifactDetail }>(`${BASE}/${id}/approvals`, change('POST', body)),
	refresh: (id: string) =>
		json<{ artifact: ArtifactDetail }>(`${BASE}/${id}/refresh`, change('POST')),
	versions: (id: string) => json<{ versions: ArtifactVersion[] }>(`${BASE}/${id}/versions`),
	restore: (id: string, version: string) =>
		json<{ commit: string; build: unknown }>(
			`${BASE}/${id}/versions/${version}/restore`,
			change('POST')
		),
	reportError: (id: string, body: { message: string; stack?: string; buildId?: string }) =>
		ok(`${BASE}/${id}/errors`, change('POST', body))
};

/** The built page, in a frame (`/frame/` is canonical). `build` busts the cache when a new build lands. */
export const frameSrc = (id: string, build?: string) =>
	`${BASE}/${id}/frame/${build ? `?build=${encodeURIComponent(build)}` : ''}`;

export const dataUrl = (id: string, name: string) =>
	`${BASE}/${id}/data/${encodeURIComponent(name)}`;

export const stateUrl = (id: string, key?: string) =>
	key ? `${BASE}/${id}/state/${encodeURIComponent(key)}` : `${BASE}/${id}/state`;

export const fetchUrl = (id: string) => `${BASE}/${id}/fetch`;

export const errorsUrl = (id: string) => `${BASE}/${id}/errors`;

export const exportUrl = (id: string) => `${BASE}/${id}/export`;

export const eventsUrl = (id: string) => `${BASE}/${id}/events`;
