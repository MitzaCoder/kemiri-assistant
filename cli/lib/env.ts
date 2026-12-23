/** The environment Kemiri Assistant runs with: `web/.env` under the process's own. */
import { readFile } from 'node:fs/promises';

export type Env = Record<string, string>;

/** Parse a `.env` file: `KEY=value`, optional `export`, quotes and `#` comments. */
export function parseDotenv(text: string): Env {
	const env: Env = {};
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.length === 0 || line.startsWith('#')) continue;
		const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
		if (!match) continue;
		const [, key, rest] = match;
		env[key!] = unquoteValue(rest!);
	}
	return env;
}

function unquoteValue(raw: string): string {
	const value = raw.trim();
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		return value.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"');
	}
	if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
		return value.slice(1, -1);
	}
	const comment = value.indexOf(' #');
	return (comment === -1 ? value : value.slice(0, comment)).trim();
}

export async function readDotenvFile(path: string): Promise<Env> {
	try {
		return parseDotenv(await readFile(path, 'utf8'));
	} catch {
		return {};
	}
}

/** The process environment wins over `.env`, so one-off overrides work. */
export function composeEnv(fileEnv: Env, processEnv: Record<string, string | undefined>): Env {
	const env: Env = { ...fileEnv };
	for (const [key, value] of Object.entries(processEnv)) {
		if (value !== undefined) env[key] = value;
	}
	return env;
}

export function normalizeUrl(url: string): string {
	return url.trim().replace(/\/+$/, '');
}

export function splitUrls(value: string | undefined): string[] {
	return (value ?? '')
		.split(',')
		.map((url) => normalizeUrl(url))
		.filter((url) => url.length > 0);
}

/** Append a route to `KEMIRI_ASSISTANT_PUBLIC_URLS`, once. */
export function addUrl(value: string | undefined, url: string): string {
	return [...new Set([...splitUrls(value), normalizeUrl(url)])].join(',');
}

export function envNumber(env: Env, name: string): number | undefined {
	const raw = env[name]?.trim();
	if (!raw) return undefined;
	const value = Number(raw);
	return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : undefined;
}

/** Whether a route stays on this machine (where a Secure cookie is not required). */
export function isLoopbackUrl(url: string): boolean {
	try {
		const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
		return (
			host === 'localhost' ||
			host.endsWith('.localhost') ||
			host === '::1' ||
			host.startsWith('127.')
		);
	} catch {
		return false;
	}
}

/** HTTPS, or loopback: anything else cannot keep a Secure session cookie. */
export function isSecureRoute(url: string): boolean {
	return url.startsWith('https://') || isLoopbackUrl(url);
}
