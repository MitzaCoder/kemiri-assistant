import { getLocale } from '#lib/paraglide/runtime';
import { m } from '#lib/paraglide/messages.js';

/** The card the carburanti CLI prints (`result` in its search.go). */

export interface FuelStation {
	id: string;
	network: string;
	brand: string;
	name: string;
	product: string;
	octane?: number;
	price: number;
	lat: number;
	lon: number;
	address: string;
	distanceKm: number;
	bearing: number;
	/** On a route: how far along it, and how far off it. */
	alongKm?: number;
	offKm?: number;
	updated: string;
	services?: string[];
}

export interface FuelCard {
	type: 'fuel.stations';
	mode: 'near' | 'route';
	fuel: { category: string; label: string; minOctane?: number };
	origin: {
		lat: number;
		lon: number;
		label: string;
		source: 'gps' | 'place' | 'coords';
		/** gps: where the fix is, when the server could name it. */
		place?: string;
		accuracy?: number;
		ageMin?: number;
		/** Set while driving: only stations ahead are listed. */
		heading?: number;
	};
	destination?: { name: string; lat: number; lon: number };
	route?: {
		distanceKm: number;
		durationMin: number;
		corridorKm: number;
		maxKm?: number;
		via?: string[];
	};
	radiusKm?: number;
	/** Cheapest first, at most 10. */
	stations: FuelStation[];
	total: number;
	behind?: number;
	nearest?: FuelStation;
	at: string;
}

/** Closer to the route than this: by the road (`onRoadKm` in search.go). */
export const ON_ROAD_KM = 0.3;

const CATEGORY: Record<string, () => string> = {
	'11': m.f_petrol,
	'12': m.f_petrol_premium,
	'21': m.f_diesel,
	'22': m.f_diesel_premium,
	'31': m.f_lpg
};

export function fuelName(fuel: FuelCard['fuel']): string {
	const name = CATEGORY[fuel.category]?.() ?? fuel.label;
	return fuel.minOctane ? `${name} ${fuel.minOctane}+` : name;
}

/** Network colours, for the dot beside a brand. */
const BRAND: Record<string, string> = {
	PETROM: '#2a4a9b',
	OMV: '#0a7cc2',
	MOL: '#0f9d58',
	LUKOIL: '#e3262f',
	ROMPETROL: '#f28c1b',
	SOCAR: '#18a5d6',
	GAZPROM: '#1c6fb8'
};

export const brandColor = (network: string) => BRAND[network] ?? 'var(--fg-subtle)';

export function fmtPrice(value: number): string {
	return new Intl.NumberFormat(getLocale(), {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	}).format(value);
}

export function fmtKm(km: number): string {
	return new Intl.NumberFormat(getLocale(), {
		maximumFractionDigits: km < 10 ? 1 : 0
	}).format(km);
}

export function fmtDuration(min: number): string {
	const h = Math.floor(min / 60);
	const rest = Math.round(min % 60);
	return h ? `${h} h ${String(rest).padStart(2, '0')}` : `${rest} min`;
}

export function compass(bearing: number): string {
	return m.f_compass().split(',')[Math.round(bearing / 45) % 8];
}

/** When a network reported the price: the time today, else the day too. */
export function fmtReported(iso: string): string {
	const date = new Date(iso);
	const today = new Date().toDateString() === date.toDateString();
	return new Intl.DateTimeFormat(getLocale(), {
		day: today ? undefined : 'numeric',
		month: today ? undefined : 'short',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23'
	}).format(date);
}

/** Where the station is: along the route and off it, or how far and which way. */
export function where(card: FuelCard, s: FuelStation): string {
	if (card.mode === 'route' && s.alongKm !== undefined) {
		const along = m.f_along({ km: Math.round(s.alongKm) });
		return (s.offKm ?? 0) < ON_ROAD_KM
			? `${along} · ${m.f_on_road()}`
			: `${along} · ${m.f_off_road({ km: fmtKm(s.offKm ?? 0) })}`;
	}
	return `${fmtKm(s.distanceKm)} km ${compass(s.bearing)}`;
}

/** Directions in Google Maps (the app on a phone): to the station, or through it on a route. */
export function directions(card: FuelCard, s: FuelStation): string {
	const url = new URL('https://www.google.com/maps/dir/');
	url.searchParams.set('api', '1');
	url.searchParams.set('travelmode', 'driving');
	if (card.mode === 'route' && card.destination) {
		url.searchParams.set('origin', `${card.origin.lat},${card.origin.lon}`);
		url.searchParams.set('waypoints', `${s.lat},${s.lon}`);
		url.searchParams.set('destination', `${card.destination.lat},${card.destination.lon}`);
	} else {
		url.searchParams.set('destination', `${s.lat},${s.lon}`);
	}
	return url.toString();
}

/** Where the search started, in the reader's words. */
export function originName(card: FuelCard): string {
	return card.origin.source === 'gps' ? (card.origin.place ?? m.f_here()) : card.origin.label;
}
