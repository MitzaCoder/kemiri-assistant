/**
 * The server's public description (`docs/AUTH.md`, "Pairing"): a client
 * checks `id` before it sends a token to a route, and `kemiri-assistant serve
 * --tailscale` checks it before it trusts the route Tailscale Serve made.
 */
import { errorMessage } from './errors';

export const KEMIRI_ASSISTANT_DESCRIPTION_PATH = '/.well-known/kemiri-assistant';

export interface AssistantRoute {
	url: string;
	kind: string;
}

export interface AssistantDescription {
	id: string;
	name?: string;
	version?: string;
	routes?: AssistantRoute[];
}

export interface ProbeResult {
	ok: boolean;
	status?: number;
	description?: AssistantDescription;
	/** Why it did not answer as a Kemiri Assistant server, for the person reading it. */
	problem?: string;
}

export async function probeDescription(
	baseUrl: string,
	options: { host?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<ProbeResult> {
	const fetchImpl = options.fetchImpl ?? fetch;
	const url = new URL(KEMIRI_ASSISTANT_DESCRIPTION_PATH, baseUrl).toString();
	try {
		const response = await fetchImpl(url, {
			headers: { accept: 'application/json', ...(options.host ? { host: options.host } : {}) },
			signal: AbortSignal.timeout(options.timeoutMs ?? 4000)
		});
		if (!response.ok) {
			return { ok: false, status: response.status, problem: `answered ${response.status} at ${url}` };
		}
		let body: unknown;
		try {
			body = await response.json();
		} catch {
			return { ok: false, status: response.status, problem: `answered without a JSON body at ${url}` };
		}
		const description = asDescription(body);
		if (!description) {
			return { ok: false, status: response.status, problem: `answered without a server id at ${url}` };
		}
		return { ok: true, status: response.status, description };
	} catch (error) {
		return { ok: false, problem: `${url} did not answer (${errorMessage(error)})` };
	}
}

export function asDescription(body: unknown): AssistantDescription | null {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
	const record = body as Record<string, unknown>;
	if (typeof record.id !== 'string' || record.id.trim().length === 0) return null;
	const description: AssistantDescription = { id: record.id };
	if (typeof record.name === 'string') description.name = record.name;
	if (typeof record.version === 'string') description.version = record.version;
	if (Array.isArray(record.routes)) {
		description.routes = record.routes
			.filter(
				(route): route is Record<string, unknown> =>
					typeof route === 'object' && route !== null && !Array.isArray(route)
			)
			.flatMap((route) =>
				typeof route.url === 'string' && typeof route.kind === 'string'
					? [{ url: route.url, kind: route.kind }]
					: []
			);
	}
	return description;
}

/** Probe until the server answers, or give up; a server that exits stops the wait. */
export async function waitForDescription(
	baseUrl: string,
	options: {
		timeoutMs: number;
		intervalMs?: number;
		fetchImpl?: typeof fetch;
		sleep?: (ms: number) => Promise<void>;
		isAlive?: () => boolean;
	}
): Promise<ProbeResult> {
	const sleep =
		options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	const interval = options.intervalMs ?? 250;
	const deadline = Date.now() + options.timeoutMs;
	let last: ProbeResult = { ok: false, problem: 'not tried' };
	for (;;) {
		if (options.isAlive && !options.isAlive()) {
			return { ok: false, problem: 'the process exited before it answered' };
		}
		last = await probeDescription(baseUrl, { fetchImpl: options.fetchImpl });
		if (last.ok || Date.now() >= deadline) return last;
		await sleep(interval);
	}
}
