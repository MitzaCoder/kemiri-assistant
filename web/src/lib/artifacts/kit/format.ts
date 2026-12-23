/**
 * Small formatting helpers the kit's components use. All of them take a
 * locale where one matters; without it they use the browser's language.
 */

function locale(): string | undefined {
	if (typeof navigator === 'undefined') return undefined;
	return navigator.language || undefined;
}

/** `1 234,50 RON` in the user's locale. */
export function money(value: number, currency: string, digits?: number): string {
	try {
		return new Intl.NumberFormat(locale(), {
			style: 'currency',
			currency,
			maximumFractionDigits: digits ?? (Number.isInteger(value) ? 0 : 2)
		}).format(value);
	} catch {
		return `${value} ${currency}`;
	}
}

/** A plain number with a fixed number of digits, grouped. */
export function number(value: number, digits = 0): string {
	return new Intl.NumberFormat(locale(), {
		minimumFractionDigits: digits,
		maximumFractionDigits: digits
	}).format(value);
}

/** `1,2 km` or `850 m`. */
export function distance(meters: number): string {
	if (meters < 1000) return `${Math.round(meters)} m`;
	return `${number(meters / 1000, meters < 10_000 ? 1 : 0)} km`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `just now`, `5 min ago`, `3 h ago`, `2 d ago`. */
export function timeAgo(at: number, now = Date.now()): string {
	const delta = Math.max(0, now - at);
	if (delta < MINUTE) return 'just now';
	if (delta < HOUR) return `${Math.round(delta / MINUTE)} min ago`;
	if (delta < DAY) return `${Math.round(delta / HOUR)} h ago`;
	return `${Math.round(delta / DAY)} d ago`;
}

function asDate(value: string | number | Date): Date {
	return value instanceof Date ? value : new Date(value);
}

/** `Mon 12 Oct` (or `12 Oct` without the weekday). */
export function dayLabel(value: string | number | Date, withWeekday = true): string {
	return new Intl.DateTimeFormat(locale(), {
		weekday: withWeekday ? 'short' : undefined,
		day: 'numeric',
		month: 'short'
	}).format(asDate(value));
}

/** `18:30`. */
export function timeLabel(value: string | number | Date): string {
	return new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(
		asDate(value)
	);
}

/** Today's date, `2026-10-12`, for comparing with a data file's dates. */
export function isoDate(value: string | number | Date = new Date()): string {
	const date = asDate(value);
	const pad = (part: number) => String(part).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Keeps a number inside a range. */
export function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/** WMO weather codes (Open-Meteo) as a short label. */
export const WEATHER_CODES: Record<number, string> = {
	0: 'Clear',
	1: 'Mostly clear',
	2: 'Partly cloudy',
	3: 'Overcast',
	45: 'Fog',
	48: 'Rime fog',
	51: 'Light drizzle',
	53: 'Drizzle',
	55: 'Heavy drizzle',
	61: 'Light rain',
	63: 'Rain',
	65: 'Heavy rain',
	66: 'Freezing rain',
	67: 'Freezing rain',
	71: 'Light snow',
	73: 'Snow',
	75: 'Heavy snow',
	77: 'Snow grains',
	80: 'Light showers',
	81: 'Showers',
	82: 'Heavy showers',
	85: 'Snow showers',
	86: 'Snow showers',
	95: 'Thunderstorm',
	96: 'Thunderstorm, hail',
	99: 'Thunderstorm, hail'
};

/** WMO weather codes (Open-Meteo) as one character. */
export const WEATHER_ICONS: Record<number, string> = {
	0: '☀️',
	1: '🌤️',
	2: '⛅',
	3: '☁️',
	45: '🌫️',
	48: '🌫️',
	51: '🌦️',
	53: '🌦️',
	55: '🌦️',
	61: '🌧️',
	63: '🌧️',
	65: '🌧️',
	66: '🌧️',
	67: '🌧️',
	71: '🌨️',
	73: '🌨️',
	75: '🌨️',
	77: '🌨️',
	80: '🌦️',
	81: '🌧️',
	82: '🌧️',
	85: '🌨️',
	86: '🌨️',
	95: '⛈️',
	96: '⛈️',
	99: '⛈️'
};

export function weatherLabel(code: number): string {
	return WEATHER_CODES[code] ?? 'Weather';
}

export function weatherIcon(code: number): string {
	return WEATHER_ICONS[code] ?? '🌡️';
}
