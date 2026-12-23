/** A short name for a user agent, for the signed-in devices list. */
export function deviceName(userAgent: string | null | undefined): string | undefined {
	if (!userAgent) return undefined;
	if (/iPhone/i.test(userAgent)) return 'iPhone';
	if (/iPad/i.test(userAgent)) return 'iPad';
	if (/Android/i.test(userAgent)) return 'Android';
	if (/Windows/i.test(userAgent)) return 'Windows';
	if (/Macintosh|Mac OS X/i.test(userAgent)) return 'Mac';
	if (/CrOS/i.test(userAgent)) return 'ChromeOS';
	if (/Linux/i.test(userAgent)) return 'Linux';
	return undefined;
}
