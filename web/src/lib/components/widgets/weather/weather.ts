import { getLocale } from '#lib/paraglide/runtime';

/** Sky codes printed by the vremea CLI (see widget.go). */
export type Sky =
	| 'clear'
	| 'partly'
	| 'cloudy'
	| 'overcast'
	| 'fog'
	| 'drizzle'
	| 'rain'
	| 'showers'
	| 'sleet'
	| 'snow'
	| 'storm'
	| '';

export interface HourPoint {
	t: string;
	temp: number | null;
	pop?: number;
	sky?: Sky;
	day: boolean;
}

export interface NowCard {
	type: 'weather.now';
	place: string;
	station?: string;
	source: 'anm' | 'open-meteo';
	elevation_m?: number;
	observed?: string;
	temp: number | null;
	feels?: number;
	humidity?: number;
	wind_kmh?: number;
	gust_kmh?: number;
	wind_from_deg?: number;
	pressure_hpa?: number;
	pressure_trend?: 'up' | 'down' | 'steady';
	condition?: string;
	sky: Sky;
	is_day: boolean;
	snow?: string;
	today?: {
		min: number | null;
		max: number | null;
		sunrise?: string;
		sunset?: string;
		uv_max?: number;
	};
	hourly?: HourPoint[];
	note?: string;
}

export interface ForecastCard {
	type: 'weather.forecast';
	place: string;
	source: 'anm' | 'open-meteo';
	emitted?: string;
	days: {
		date: string;
		min: number | null;
		max: number | null;
		sky: Sky;
		text?: string;
		pop?: number;
	}[];
	note?: string;
}

export interface AlertItem {
	level: 'info' | 'yellow' | 'orange' | 'red';
	kind: string;
	color?: string;
	phenomena?: string;
	zone?: string;
	interval?: string;
	from?: string;
	until?: string;
	body?: string[];
}

export interface AlertsCard {
	type: 'weather.alerts';
	general: AlertItem[];
	nowcasting: AlertItem[];
	errors?: string[];
	meteoalarm?: {
		yellow: number;
		orange: number;
		red: number;
		entries: { level: number; severity: string; areas: string[]; onset: string; expires: string }[];
		error?: string;
	};
}

export interface UvCard {
	type: 'weather.uv';
	place: string;
	elevation_m: number;
	time: string;
	is_day: boolean;
	uv: number;
	uv_max: number;
	uv_max_time?: string;
	hourly: { t: string; uv: number }[];
}

export interface ComfortCard {
	type: 'weather.comfort';
	place: string;
	elevation_m: number;
	time: string;
	is_day: boolean;
	temp: number;
	feels: number;
	sun_feel: number;
	sun_boost: number;
	humidity: number;
	wind_kmh: number;
	radiation_global: number;
	radiation_direct: number;
	condition?: string;
	sky: Sky;
}

// ------------------------------------------------------------------ colors

const TEMP_STOPS: [number, [number, number, number]][] = [
	[-20, [129, 140, 248]],
	[-8, [96, 165, 250]],
	[2, [34, 211, 238]],
	[10, [52, 211, 153]],
	[17, [163, 230, 53]],
	[23, [250, 204, 21]],
	[29, [251, 146, 60]],
	[36, [239, 68, 68]],
	[42, [190, 18, 60]]
];

/** A color for a temperature, from indigo (cold) through green to red (hot). */
export function tempColor(t: number): string {
	const stops = TEMP_STOPS;
	if (t <= stops[0][0]) return `rgb(${stops[0][1].join(' ')})`;
	for (let i = 1; i < stops.length; i++) {
		const [t1, c1] = stops[i];
		if (t <= t1) {
			const [t0, c0] = stops[i - 1];
			const k = (t - t0) / (t1 - t0);
			const c = c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
			return `rgb(${c.join(' ')})`;
		}
	}
	return `rgb(${stops.at(-1)![1].join(' ')})`;
}

/** A CSS gradient through the temperature colors between two values. */
export function tempGradient(lo: number, hi: number, direction = '90deg'): string {
	const steps = 5;
	const colors = Array.from({ length: steps }, (_, i) =>
		tempColor(lo + ((hi - lo) * i) / (steps - 1))
	);
	return `linear-gradient(${direction}, ${colors.join(', ')})`;
}

export const UV_COLORS = ['#4ade80', '#facc15', '#fb923c', '#ef4444', '#a855f7'];

/** WHO UV category, 0 (low) … 4 (extreme). */
export function uvLevel(uv: number): number {
	if (uv < 3) return 0;
	if (uv < 6) return 1;
	if (uv < 8) return 2;
	if (uv < 11) return 3;
	return 4;
}

// -------------------------------------------------------------- formatting

export function fmtTemp(t: number | null | undefined, digits = 0): string {
	if (t === null || t === undefined || Number.isNaN(t)) return '–';
	const v = digits ? t.toFixed(digits).replace(/\.0$/, '') : String(Math.round(t));
	// A real minus sign: the hyphen is too short and sits too low next to digits.
	return `${v === '-0' ? '0' : v.replace('-', '−')}°`;
}

export function fmtNumber(v: number, digits = 0): string {
	return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: digits }).format(v);
}

/** "03:00" from a local ISO time ("2026-09-24T03:00"). */
export function hourOf(iso: string | undefined): string {
	return iso && iso.length >= 16 ? iso.slice(11, 16) : '';
}

function localDate(iso: string): Date {
	// Local wall-clock times from the CLI (the place's own zone); no zone conversion.
	const [y, mo, d] = iso.slice(0, 10).split('-').map(Number);
	const [h, mi] = iso.length >= 16 ? iso.slice(11, 16).split(':').map(Number) : [12, 0];
	return new Date(y, mo - 1, d, h, mi);
}

export function weekday(iso: string, style: 'long' | 'short' = 'long'): string {
	return new Intl.DateTimeFormat(getLocale(), { weekday: style }).format(localDate(iso));
}

export function dayMonth(iso: string): string {
	return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short' }).format(
		localDate(iso)
	);
}

/** Whole days between two local dates (ISO), ignoring the time of day. */
export function daysBetween(fromIso: string, toIso: string): number {
	const a = localDate(fromIso.slice(0, 10));
	const b = localDate(toIso.slice(0, 10));
	return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** "in 5 hours" / "peste 5 ore" for a local ISO time, relative to now. */
export function relativeTime(iso: string, now = Date.now()): string {
	const diff = localDate(iso).getTime() - now;
	const rtf = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' });
	const minutes = Math.round(diff / 60_000);
	if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute');
	const hours = Math.round(minutes / 60);
	if (Math.abs(hours) < 48) return rtf.format(hours, 'hour');
	return rtf.format(Math.round(hours / 24), 'day');
}

export function localTime(iso: string): number {
	return localDate(iso).getTime();
}

/** "CLUJ-NAPOCA" → "Cluj-Napoca"; leaves mixed-case names alone. */
export function prettyPlace(name: string): string {
	if (name !== name.toUpperCase()) return name;
	return name.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (s) => s.toUpperCase());
}

// ------------------------------------------------------------------ curves

/** A smooth SVG path through points (Catmull-Rom as cubic Béziers). */
export function smoothPath(points: [number, number][]): string {
	if (points.length === 0) return '';
	if (points.length === 1) return `M${points[0][0]},${points[0][1]}`;
	let d = `M${points[0][0]},${points[0][1]}`;
	for (let i = 0; i < points.length - 1; i++) {
		const p0 = points[i - 1] ?? points[i];
		const p1 = points[i];
		const p2 = points[i + 1];
		const p3 = points[i + 2] ?? p2;
		const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
		const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
		d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0]},${p2[1]}`;
	}
	return d;
}

// ------------------------------------------------------------------ scenes

/** Background of the current-conditions card for a sky and time of day. */
export function sceneGradient(sky: Sky, day: boolean): string {
	const g = (a: string, b: string, c: string) =>
		`linear-gradient(165deg, ${a} 0%, ${b} 52%, ${c} 100%)`;
	switch (sky) {
		case 'clear':
			return day ? g('#1766d1', '#3a8ff0', '#7fc2ff') : g('#060a1d', '#111a3f', '#2a2f6e');
		case 'partly':
			return day ? g('#2465bd', '#5594dc', '#9dc3ec') : g('#0a1230', '#1d2853', '#3a4479');
		case 'cloudy':
		case 'overcast':
			return day ? g('#4d6684', '#6f86a2', '#9aabc0') : g('#131926', '#222c3d', '#384356');
		case 'fog':
			return day ? g('#6b7784', '#8b96a2', '#aab3bd') : g('#1b2027', '#2b323b', '#414953');
		case 'drizzle':
		case 'rain':
		case 'showers':
		case 'sleet':
			return day ? g('#34475d', '#4f6378', '#76889b') : g('#0d141c', '#19232e', '#2a3744');
		case 'snow':
			return day ? g('#557595', '#7c99b6', '#a9bfd4') : g('#18202e', '#2a3649', '#43526b');
		case 'storm':
			return g('#17152a', '#2a2641', '#453d62');
		default:
			return day ? g('#3d5f8a', '#6388b5', '#96b4d8') : g('#10152a', '#1f2745', '#353f66');
	}
}
