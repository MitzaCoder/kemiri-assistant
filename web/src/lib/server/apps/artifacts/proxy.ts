import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import path from 'node:path';
import { isHost } from './paths';

/**
 * The fetch proxy: a page never reaches a host itself (`connect-src 'none'`),
 * it asks the server over the bridge and the server makes the request. Only
 * hosts the user approved for that artifact are reached, exactly; https
 * only, GET and POST; no redirect to another host, no private or loopback
 * addresses, no cookies; 15 s, 5 MB. The user's secrets for an approved host
 * (`secrets.json`) are added here, so neither the page nor the model sees
 * them.
 *
 * `proxyImage` is the same, for an `<img>`: GET only, an image by its bytes
 * (not its `content-type`), up to 10 MB, cached on disk and served with long
 * cache headers.
 */

export const PROXY_TIMEOUT_MS = 15_000;
export const PROXY_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;

/** Headers the page cannot set: the proxy owns them or they leak credentials. */
const STRIPPED = new Set(['cookie', 'host', 'content-length', 'connection', 'transfer-encoding']);

export interface ProxyRequest {
	url: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string;
}

export interface ProxyResult {
	status: number;
	/** Response headers, with `set-cookie` never passed on. */
	headers: Record<string, string>;
	body: string;
	at: number;
	cached: boolean;
}

export interface ImageResult {
	body: Uint8Array;
	mime: string;
	/** The cache key, also the response's ETag. */
	key: string;
	at: number;
	cached: boolean;
}

export type ProxyErrorCode =
	| 'not-approved'
	| 'bad-url'
	| 'insecure'
	| 'private-address'
	| 'redirect'
	| 'offline'
	| 'too-large'
	| 'not-image'
	| 'upstream';

export class ProxyError extends Error {
	constructor(
		readonly code: ProxyErrorCode,
		message: string,
		readonly host?: string
	) {
		super(message);
	}
}

export interface Secret {
	headers?: Record<string, string>;
	query?: Record<string, string>;
}
export type Secrets = Record<string, Secret>;

export interface ProxyDeps {
	/** `agent/apps/artifacts/secrets.json`'s directory, or a reader for tests. */
	secrets?: () => Secrets;
	/** `fetch`, for tests. */
	fetchImpl?: typeof fetch;
	/** Resolves a host to all its addresses; throws when it cannot. */
	lookupImpl?: (host: string) => Promise<string[]>;
	cacheDir?: string;
	now?: () => number;
}

/** Reads `secrets.json`; a file that is absent or broken means no secrets. */
export function readSecrets(file: string): Secrets {
	try {
		const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
		if (typeof parsed !== 'object' || parsed === null) return {};
		const out: Secrets = {};
		for (const [host, value] of Object.entries(parsed as Record<string, unknown>)) {
			if (!isHost(host) || typeof value !== 'object' || value === null) continue;
			const record = value as { headers?: unknown; query?: unknown };
			const headers = stringMap(record.headers);
			const query = stringMap(record.query);
			if (headers || query)
				out[host] = { ...(headers ? { headers } : {}), ...(query ? { query } : {}) };
		}
		return out;
	} catch {
		return {};
	}
}

function stringMap(value: unknown): Record<string, string> | undefined {
	if (typeof value !== 'object' || value === null) return undefined;
	const out: Record<string, string> = {};
	for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
		if (typeof v === 'string') out[key] = v;
	}
	return Object.keys(out).length ? out : undefined;
}

/** Whether an address is loopback, private, link-local, multicast or otherwise not public. */
export function isPrivateAddress(address: string): boolean {
	const version = isIP(address);
	if (version === 4) {
		const parts = address.split('.').map(Number);
		const [a, b] = parts;
		if (a === 0 || a === 10 || a === 127) return true;
		if (a === 100 && b >= 64 && b <= 127) return true;
		if (a === 169 && b === 254) return true;
		if (a === 172 && b >= 16 && b <= 31) return true;
		if (a === 192 && b === 168) return true;
		if (a === 192 && b === 0 && parts[2] === 0) return true;
		if (a === 192 && b === 0 && parts[2] === 2) return true;
		if (a === 198 && (b === 18 || b === 19)) return true;
		if (a === 198 && b === 51 && parts[2] === 100) return true;
		if (a === 203 && b === 0 && parts[2] === 113) return true;
		if (a >= 224) return true;
		return false;
	}
	if (version === 6) {
		const lower = address.toLowerCase();
		if (lower === '::' || lower === '::1') return true;
		if (
			lower.startsWith('fe8') ||
			lower.startsWith('fe9') ||
			lower.startsWith('fea') ||
			lower.startsWith('feb')
		)
			return true; // fe80::/10
		if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // fc00::/7
		if (lower.startsWith('ff')) return true; // ff00::/8
		if (lower.startsWith('2001:db8')) return true; // documentation
		const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
		if (mapped) return isPrivateAddress(mapped[1]);
		return false;
	}
	return true; // not an address we understand: refuse
}

async function defaultLookup(host: string): Promise<string[]> {
	if (isIP(host)) return [host];
	const records = await lookup(host, { all: true });
	return records.map((record) => record.address);
}

/** An https URL to a host approved for the artifact; the proxy's one gate. */
function approvedTarget(url: string, approved: ReadonlySet<string>): { url: URL; host: string } {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new ProxyError('bad-url', 'That is not a valid URL.');
	}
	if (parsed.protocol !== 'https:') throw new ProxyError('insecure', 'Only https is reached.');
	if (parsed.username || parsed.password)
		throw new ProxyError('bad-url', 'Credentials in the URL are not allowed.');
	const host = parsed.hostname.toLowerCase();
	if (!approved.has(host))
		throw new ProxyError('not-approved', `The host ${host} was not approved.`, host);
	return { url: parsed, host };
}

/**
 * Every address the name resolves to must be public, so DNS cannot point the
 * proxy at the box's own network. (The name is resolved again by the fetch,
 * so a DNS server that answers differently between the two could still
 * rebind; pinning the address would need a custom dispatcher.)
 */
async function checkAddresses(
	host: string,
	resolve: (host: string) => Promise<string[]>
): Promise<void> {
	let addresses: string[];
	try {
		addresses = await resolve(host);
	} catch {
		throw new ProxyError('upstream', `Could not resolve ${host}.`);
	}
	if (addresses.length === 0 || addresses.some(isPrivateAddress))
		throw new ProxyError('private-address', `${host} resolves to a private address.`, host);
}

function secretHeaders(
	headers: Headers,
	secret: Secret | undefined,
	requestHeaders?: Record<string, string>
) {
	for (const [key, value] of Object.entries(requestHeaders ?? {})) {
		if (!STRIPPED.has(key.toLowerCase())) headers.set(key, value);
	}
	if (secret?.headers)
		for (const [key, value] of Object.entries(secret.headers)) headers.set(key, value);
}

function secretQuery(url: URL, secret: Secret | undefined) {
	if (secret?.query)
		for (const [key, value] of Object.entries(secret.query)) url.searchParams.set(key, value);
}

/**
 * Fetches `current`, following same-host https redirects only. Every hop's
 * host is the approved one, so a redirect cannot leave it.
 */
async function fetchFollowing(
	current: URL,
	host: string,
	doFetch: typeof fetch,
	init: RequestInit
): Promise<Response> {
	let response: Response | undefined;
	for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
		let signal: AbortSignal;
		try {
			signal = AbortSignal.timeout(PROXY_TIMEOUT_MS);
		} catch {
			signal = new AbortController().signal;
		}
		response = await doFetch(current, { ...init, redirect: 'manual', signal });
		if (response.status < 300 || response.status >= 400) return response;
		const location = response.headers.get('location');
		if (!location) return response;
		const next = new URL(location, current);
		if (next.hostname.toLowerCase() !== host)
			throw new ProxyError(
				'redirect',
				`A redirect to ${next.hostname} was refused.`,
				next.hostname
			);
		if (next.protocol !== 'https:')
			throw new ProxyError(
				'redirect',
				'A redirect to a plain-HTTP address was refused.',
				next.hostname
			);
		current = next;
	}
	if (!response) throw new ProxyError('upstream', 'The request failed.');
	return response;
}

/**
 * Makes one approved request. `approved` is the set of hosts exact-approved
 * for the artifact; the caller resolves it before calling.
 */
export async function proxyFetch(
	request: ProxyRequest,
	approved: ReadonlySet<string>,
	deps: ProxyDeps = {}
): Promise<ProxyResult> {
	const doFetch = deps.fetchImpl ?? fetch;
	const resolve = deps.lookupImpl ?? defaultLookup;
	const now = deps.now ?? Date.now;
	const secrets = deps.secrets?.() ?? {};

	const { url, host } = approvedTarget(request.url, approved);
	const method = (request.method ?? 'GET').toUpperCase();
	if (method !== 'GET' && method !== 'POST')
		throw new ProxyError('bad-url', 'Only GET and POST are reached.');
	await checkAddresses(host, resolve);

	const secret = secrets[host];
	secretQuery(url, secret);
	const headers = new Headers();
	secretHeaders(headers, secret, request.headers);

	let response: Response;
	try {
		response = await fetchFollowing(url, host, doFetch, {
			method,
			headers,
			body: method === 'POST' ? (request.body ?? '') : undefined
		});
	} catch (err) {
		if (err instanceof ProxyError) throw err;
		const cached = readTextCache(deps.cacheDir, url, method);
		if (cached) return { ...cached, cached: true };
		throw new ProxyError('offline', `Could not reach ${host}.`, host);
	}

	const at = now();
	const body = decodeText(await readBytes(response, PROXY_MAX_BYTES, '5 MB'));
	const outHeaders: Record<string, string> = {};
	response.headers.forEach((value, key) => {
		if (key.toLowerCase() !== 'set-cookie') outHeaders[key] = value;
	});
	const result: ProxyResult = {
		status: response.status,
		headers: outHeaders,
		body,
		at,
		cached: false
	};
	if (response.ok) writeTextCache(deps.cacheDir, url, method, result);
	return result;
}

/** The image kinds the browser can show, told by their first bytes, not their header. */
const IMAGE_KINDS: readonly { mime: string; test: (head: Uint8Array) => boolean }[] = [
	{
		mime: 'image/png',
		test: (h) =>
			h.length >= 8 &&
			h[0] === 0x89 &&
			h[1] === 0x50 &&
			h[2] === 0x4e &&
			h[3] === 0x47 &&
			h[4] === 0x0d &&
			h[5] === 0x0a &&
			h[6] === 0x1a &&
			h[7] === 0x0a
	},
	{ mime: 'image/jpeg', test: (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff },
	{
		mime: 'image/gif',
		test: (h) => h.length >= 6 && /^GIF8[79]a$/.test(latin1(h, 0, 6))
	},
	{
		mime: 'image/webp',
		test: (h) => h.length >= 12 && latin1(h, 0, 4) === 'RIFF' && latin1(h, 8, 12) === 'WEBP'
	},
	{ mime: 'image/avif', test: (h) => h.length >= 12 && latin1(h, 4, 12).startsWith('ftypavif') }
];

function latin1(bytes: Uint8Array, start: number, end: number): string {
	let out = '';
	for (let i = start; i < end && i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
	return out;
}

/** The image mime a byte sequence is, or undefined when it is not an image. */
export function sniffImage(bytes: Uint8Array): string | undefined {
	return IMAGE_KINDS.find((kind) => kind.test(bytes))?.mime;
}

/**
 * An approved remote image for the frame's `<img>`: GET, an image by its
 * bytes, up to 10 MB, cached on disk. Same host, address and redirect rules
 * as `proxyFetch`.
 */
export async function proxyImage(
	rawUrl: string,
	approved: ReadonlySet<string>,
	deps: ProxyDeps = {}
): Promise<ImageResult> {
	const doFetch = deps.fetchImpl ?? fetch;
	const resolve = deps.lookupImpl ?? defaultLookup;
	const now = deps.now ?? Date.now;
	const { url, host } = approvedTarget(rawUrl, approved);
	await checkAddresses(host, resolve);

	const key = cacheKey('GET', url);
	const cachedBytes = readImageCache(deps.cacheDir, key);
	const headers = new Headers();
	secretHeaders(headers, (deps.secrets?.() ?? {})[host]);
	let response: Response;
	try {
		response = await fetchFollowing(url, host, doFetch, { method: 'GET', headers });
	} catch (err) {
		if (err instanceof ProxyError) throw err;
		if (cachedBytes) return { ...cachedBytes, cached: true, key };
		throw new ProxyError('offline', `Could not reach ${host}.`, host);
	}
	if (!response.ok) {
		if (cachedBytes) return { ...cachedBytes, cached: true, key };
		throw new ProxyError('upstream', `${host} answered ${response.status}.`, host);
	}
	const body = await readBytes(response, IMAGE_MAX_BYTES, '10 MB');
	const mime = sniffImage(body);
	if (!mime) throw new ProxyError('not-image', 'That is not a PNG, JPEG, WebP, GIF or AVIF image.');
	const at = now();
	writeImageCache(deps.cacheDir, key, body, mime);
	return { body, mime, key, at, cached: false };
}

/** Reads at most `limit` bytes; throws `too-large` before buffering more than that. */
async function readBytes(response: Response, limit: number, size: string): Promise<Uint8Array> {
	const declared = Number(response.headers.get('content-length') ?? '0');
	if (declared > limit) throw new ProxyError('too-large', `The response is larger than ${size}.`);
	if (!response.body) return new Uint8Array();
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > limit) throw new ProxyError('too-large', `The response is larger than ${size}.`);
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const merged = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return merged;
}

const decodeText = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// --- the disk cache: text responses as JSON, images as their bytes ---

type CachedResult = Omit<ProxyResult, 'cached'>;

function cacheKey(method: string, url: URL): string {
	return createHash('sha1').update(`${method} ${url.toString()}`).digest('hex');
}

function cacheFile(dir: string | undefined, key: string, ext: string): string | undefined {
	return dir ? path.join(dir, `${key}.${ext}`) : undefined;
}

function readTextCache(
	dir: string | undefined,
	url: URL,
	method: string
): CachedResult | undefined {
	const file = cacheFile(dir, cacheKey(method, url), 'json');
	if (!file || !existsSync(file)) return undefined;
	try {
		return JSON.parse(readFileSync(file, 'utf8')) as CachedResult;
	} catch {
		return undefined;
	}
}

function writeTextCache(dir: string | undefined, url: URL, method: string, result: ProxyResult) {
	const file = cacheFile(dir, cacheKey(method, url), 'json');
	if (!file) return;
	try {
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, JSON.stringify({ ...result, cached: false }));
	} catch {
		// The cache is a convenience; failing to write it never fails a request.
	}
}

interface CachedImage {
	body: Uint8Array;
	mime: string;
	at: number;
}

function readImageCache(dir: string | undefined, key: string): CachedImage | undefined {
	const bodyFile = cacheFile(dir, key, 'img');
	const typeFile = cacheFile(dir, key, 'type');
	if (!bodyFile || !typeFile || !existsSync(bodyFile) || !existsSync(typeFile)) return undefined;
	try {
		return {
			body: new Uint8Array(readFileSync(bodyFile)),
			mime: readFileSync(typeFile, 'utf8').trim(),
			at: 0
		};
	} catch {
		return undefined;
	}
}

function writeImageCache(
	dir: string | undefined,
	key: string,
	body: Uint8Array,
	mime: string
): void {
	const bodyFile = cacheFile(dir, key, 'img');
	const typeFile = cacheFile(dir, key, 'type');
	if (!bodyFile || !typeFile) return;
	try {
		mkdirSync(path.dirname(bodyFile), { recursive: true });
		writeFileSync(bodyFile, body);
		writeFileSync(typeFile, mime);
	} catch {
		// The cache is a convenience; failing to write it never fails a request.
	}
}
