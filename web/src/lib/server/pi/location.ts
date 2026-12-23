import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import * as v from 'valibot';
import { locationDir } from './box';
import { locationNote, placeFromNominatim, type Fix, type Place } from './location-note';

/**
 * The user's position. The apps send the device's GPS fix with a message and
 * skill CLIs read it from files in `KEMIRI_ASSISTANT_LOCATION_DIR`: `<session id>.json`
 * for the device that asked (pi gives every command its `PI_SESSION_ID`), and
 * `latest.json` from whichever device sent one last, for scheduled tasks. The
 * fix carries its place name, and the model gets a one-line note with both
 * (`locationExtension`); see `../agent/skills/carburanti/location.go`.
 */

export const Location = v.object({
	lat: v.pipe(v.number(), v.minValue(-90), v.maxValue(90)),
	lon: v.pipe(v.number(), v.minValue(-180), v.maxValue(180)),
	/** Metres. */
	accuracy: v.optional(v.pipe(v.number(), v.minValue(0))),
	/** Degrees from north, while moving. */
	heading: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(360))),
	/** Metres per second. */
	speed: v.optional(v.pipe(v.number(), v.minValue(0))),
	/** When the fix was taken, in milliseconds since the epoch. */
	at: v.pipe(v.number(), v.integer(), v.minValue(0))
});

export type Location = v.InferOutput<typeof Location>;

/** What the files hold: the fix, its place, and when the server got it. */
interface StoredFix extends Fix {
	received: string;
}

const fileOf = (sessionId: string) => path.join(locationDir, `${sessionId}.json`);

async function writeAtomic(file: string, body: string) {
	const tmp = path.join(locationDir, `.${randomUUID()}.tmp`);
	await writeFile(tmp, body);
	await rename(tmp, file);
}

// Place names. Nominatim (OpenStreetMap) asks for at most a request a second
// and an identifying User-Agent; names are kept per ~100 m, which a parked
// or walking user rarely leaves, and across reloads.
const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse';
const PLACE_WAIT_MS = 2500;
const MAX_PLACES = 2000;

interface PlaceCache {
	places: Map<string, Place | null>;
	loaded?: Promise<void>;
	last: number;
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const store = globalThis as typeof globalThis & { __kemiriAssistantPlaces?: PlaceCache };
const cache: PlaceCache = (store.__kemiriAssistantPlaces ??= { places: new Map(), last: 0 });
const placesFile = path.join(locationDir, 'places.json');

const cellOf = (lat: number, lon: number) => `${lat.toFixed(3)},${lon.toFixed(3)}`;

function loadPlaces() {
	cache.loaded ??= readFile(placesFile, 'utf8')
		.then((text) => {
			for (const [k, p] of Object.entries(JSON.parse(text) as Record<string, Place | null>))
				cache.places.set(k, p);
		})
		.catch(() => {});
	return cache.loaded;
}

/** The place at a point, from the cache or Nominatim; undefined when it cannot say in time. */
export async function placeOf(lat: number, lon: number): Promise<Place | undefined> {
	await loadPlaces();
	const key = cellOf(lat, lon);
	if (cache.places.has(key)) return cache.places.get(key) ?? undefined;
	const wait = cache.last + 1000 - Date.now();
	if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
	cache.last = Date.now();
	try {
		const url = `${NOMINATIM}?format=jsonv2&zoom=16&addressdetails=1&accept-language=ro&lat=${lat}&lon=${lon}`;
		const res = await fetch(url, {
			headers: {
				'User-Agent': 'KemiriAssistant/1.0 (personal assistant; place names for GPS fixes)'
			},
			signal: AbortSignal.timeout(PLACE_WAIT_MS)
		});
		if (!res.ok) return undefined;
		const place = placeFromNominatim(await res.json());
		cache.places.set(key, place ?? null);
		// The oldest go first; Map keeps insertion order.
		for (const k of cache.places.keys()) {
			if (cache.places.size <= MAX_PLACES) break;
			cache.places.delete(k);
		}
		void writeAtomic(placesFile, JSON.stringify(Object.fromEntries(cache.places))).catch(() => {});
		return place;
	} catch {
		return undefined;
	}
}

export async function saveLocation(sessionId: string, location: Location) {
	// A device clock ahead of the server's must not make a fix look newer than it is.
	const at = new Date(Math.min(location.at, Date.now())).toISOString();
	await mkdir(locationDir, { recursive: true });
	const place = await placeOf(location.lat, location.lon);
	const fix: StoredFix = { ...location, at, place, received: new Date().toISOString() };
	const body = JSON.stringify(fix);
	await Promise.all([
		writeAtomic(fileOf(sessionId), body),
		writeAtomic(path.join(locationDir, 'latest.json'), body)
	]);
}

export async function forgetLocation(sessionId: string) {
	await rm(fileOf(sessionId), { force: true });
}

/** A fix counts as this message's when the server got it this recently. */
const WITH_MESSAGE_MS = 60_000;

/**
 * Tells the model where the device is, with the message that brought the
 * fix: a hidden custom message after the user's, so the cached prompt before
 * it stays valid (a system prompt that changed with every move would not).
 */
export function locationExtension(pi: ExtensionAPI) {
	pi.on('before_agent_start', async (_event, ctx) => {
		const fix = await readFile(fileOf(ctx.sessionManager.getSessionId()), 'utf8')
			.then((text) => JSON.parse(text) as StoredFix)
			.catch(() => undefined);
		if (!fix || Date.now() - Date.parse(fix.received) > WITH_MESSAGE_MS) return;
		return {
			message: {
				customType: 'kemiri-assistant-location',
				content: locationNote(fix),
				display: false
			}
		};
	});
}
