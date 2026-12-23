/**
 * The note the model gets with a message that brought the device's position
 * (see `location.ts`), and the place name it names. Pure, for tests.
 */

/** Where a fix is, in words (Nominatim's reverse geocoding). */
export interface Place {
	/** "Stejari, Plaiul Nou", "Sector 1, București", "Sinaia". */
	name: string;
	/** The town or city alone, for skills that look places up by name. */
	locality?: string;
	county?: string;
	road?: string;
}

export interface Fix {
	lat: number;
	lon: number;
	accuracy?: number;
	heading?: number;
	speed?: number;
	/** ISO time the fix was taken. */
	at: string;
	place?: Place;
}

interface NominatimAddress {
	road?: string;
	neighbourhood?: string;
	quarter?: string;
	suburb?: string;
	city_district?: string;
	city?: string;
	town?: string;
	village?: string;
	municipality?: string;
	hamlet?: string;
	county?: string;
	state?: string;
}

/** Reads Nominatim's `/reverse` answer; undefined when it names no place. */
export function placeFromNominatim(json: unknown): Place | undefined {
	const address = (json as { address?: NominatimAddress } | null)?.address;
	if (!address) return undefined;
	const locality =
		address.city ?? address.town ?? address.village ?? address.municipality ?? address.hamlet;
	const area = address.suburb ?? address.neighbourhood ?? address.quarter ?? address.city_district;
	const parts = [area, locality].filter((p, i, all): p is string => !!p && all.indexOf(p) === i);
	if (parts.length === 0) return undefined;
	// București has no county; its "state" is the city itself.
	const county = address.county ?? (address.state !== locality ? address.state : undefined);
	return { name: parts.join(', '), locality, county, road: address.road };
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** Faster than this (18 km/h), the device is moving and its heading means something. */
const MOVING_MS = 5;

function age(ms: number) {
	const min = Math.round(ms / 60_000);
	return min < 1 ? 'just now' : min < 60 ? `${min} min old` : `${Math.round(min / 60)} h old`;
}

/**
 * One line, short for small local models: where, how precise, how old,
 * whether moving, and what to do with it.
 */
export function locationNote(fix: Fix, now = Date.now()): string {
	const where: string[] = [];
	if (fix.place) {
		const county = fix.place.county ? ` (${fix.place.county})` : '';
		where.push(`${fix.place.name}${county}`);
	}
	const moving = fix.speed !== undefined && fix.speed >= MOVING_MS && fix.heading !== undefined;
	if (moving && fix.place?.road) where.push(`on ${fix.place.road}`);
	const precision = fix.accuracy !== undefined ? ` ±${Math.round(fix.accuracy)} m` : '';
	const coords = `${fix.lat.toFixed(4)}, ${fix.lon.toFixed(4)}${precision}`;
	const parts = [
		[...where, coords].join(', '),
		age(now - Date.parse(fix.at)),
		...(moving
			? [
					`moving ${COMPASS[Math.round(fix.heading! / 45) % 8]} at ${Math.round(fix.speed! * 3.6)} km/h`
				]
			: [])
	];
	return (
		`[The user's device is at ${parts.join('; ')}. ` +
		'Use it for "here" and "near me" instead of asking; carburanti and vremea read it themselves.]'
	);
}
