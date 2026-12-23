import { getLocale } from '#lib/paraglide/runtime';

/** "14:32" today, "23 Sep, 14:32" otherwise (with the year if it differs). */
export function clockTime(ms: number, now = Date.now()): string {
	const date = new Date(ms);
	const today = new Date(now);
	const sameDay = date.toDateString() === today.toDateString();
	const locale = getLocale();
	// "4:03 PM" but "04:03" in 24-hour locales.
	const hour12 = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12;
	return new Intl.DateTimeFormat(locale, {
		hour: hour12 ? 'numeric' : '2-digit',
		minute: '2-digit',
		...(sameDay ? {} : { day: 'numeric', month: 'short' }),
		...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' })
	}).format(date);
}

/** Full date and time, for tooltips. */
export function fullTime(ms: number): string {
	return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'full', timeStyle: 'medium' }).format(
		ms
	);
}

/** "0.8s", "12s", "3m 05s", "1h 02m". */
export function duration(ms: number): string {
	if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
	const s = Math.round(ms / 1000);
	if (s < 60) return `${s}s`;
	const pad = (n: number) => String(n).padStart(2, '0');
	if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
	return `${Math.floor(s / 3600)}h ${pad(Math.floor(s / 60) % 60)}m`;
}
