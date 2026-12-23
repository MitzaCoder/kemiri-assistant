import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Map tiles for the pages' maps: OpenStreetMap's tiles, fetched by the
 * server with the app's own User-Agent and cached on disk (tiles change
 * rarely). The page asks `/api/apps/artifacts/tiles/<z>/<x>/<y>.png`; it
 * never reaches OpenStreetMap itself (`connect-src 'none'`).
 */

const TILE_SERVER = 'https://tile.openstreetmap.org';
const USER_AGENT = 'KemiriAssistant/1.0 (personal assistant; contact: the box owner)';
const MAX_ZOOM = 19;
const FRESH_MS = 30 * 24 * 3600_000;

export interface TileDeps {
	dir?: string;
	fetchImpl?: typeof fetch;
	now?: () => number;
}

export interface Tile {
	body: Buffer;
	contentType: string;
}

/** Parses a tile path: z 0–19, x and y within the zoom's grid. */
export function parseTile(
	z: string,
	x: string,
	y: string
): { z: number; x: number; y: number } | undefined {
	if (!/^\d{1,2}$/.test(z) || !/^\d{1,9}$/.test(x) || !/^\d{1,9}$/.test(y)) return undefined;
	const zoom = Number(z);
	const tx = Number(x);
	const ty = Number(y);
	if (zoom < 0 || zoom > MAX_ZOOM) return undefined;
	const max = 2 ** zoom;
	if (tx < 0 || tx >= max || ty < 0 || ty >= max) return undefined;
	return { z: zoom, x: tx, y: ty };
}

function tileFile(dir: string | undefined, z: number, x: number, y: number): string | undefined {
	return dir ? path.join(dir, String(z), String(x), `${y}.png`) : undefined;
}

async function readTile(file: string | undefined): Promise<Buffer | undefined> {
	if (!file || !existsSync(file)) return undefined;
	try {
		return readFileSync(file);
	} catch {
		return undefined;
	}
}

/** The tile, from the cache when it is fresh, from OpenStreetMap otherwise. */
export async function fetchTile(
	z: number,
	x: number,
	y: number,
	deps: TileDeps = {}
): Promise<Tile | undefined> {
	const doFetch = deps.fetchImpl ?? fetch;
	const now = deps.now ?? Date.now;
	const file = tileFile(deps.dir, z, x, y);
	if (file && existsSync(file)) {
		const info = await stat(file).catch(() => undefined);
		if (info && now() - info.mtimeMs < FRESH_MS) {
			const body = await readTile(file);
			if (body) return { body, contentType: 'image/png' };
		}
	}
	let response: Response;
	try {
		response = await doFetch(`${TILE_SERVER}/${z}/${x}/${y}.png`, {
			headers: { 'user-agent': USER_AGENT },
			signal: AbortSignal.timeout(15_000)
		});
	} catch {
		const stale = await readTile(file);
		return stale ? { body: stale, contentType: 'image/png' } : undefined;
	}
	if (!response.ok) {
		const stale = await readTile(file);
		return stale ? { body: stale, contentType: 'image/png' } : undefined;
	}
	const body = Buffer.from(await response.arrayBuffer());
	if (file) {
		try {
			mkdirSync(path.dirname(file), { recursive: true });
			await writeFile(file, body);
		} catch {
			// The cache is a convenience; failing to write it never fails the tile.
		}
	}
	return { body, contentType: response.headers.get('content-type') ?? 'image/png' };
}

/** The User-Agent the tiles are fetched with, so tests can assert it. */
export const TILE_USER_AGENT = USER_AGENT;
