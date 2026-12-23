import { getLocale } from '#lib/paraglide/runtime';

const POINTS: Record<string, string[]> = {
	en: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
	// Romanian: V is west (vest).
	ro: ['N', 'NE', 'E', 'SE', 'S', 'SV', 'V', 'NV']
};

/** Eight-point compass name for the direction the wind blows from. */
export function compass(deg: number): string {
	const points = POINTS[getLocale()] ?? POINTS.en;
	return points[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}
