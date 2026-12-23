import { describe, expect, it } from 'vitest';
import type { NotificationActivity } from '../notifications/store';
import { BURST_COUNT, BURST_QUIET_MS, BURST_STALE_MS, IN_HAND_MS, momentOf } from './moments';

const MIN = 60_000;
const NOW = Date.UTC(2026, 8, 28, 10, 0);

const posted = (
	minutesAgo: number,
	pkg = 'com.whatsapp',
	app = 'WhatsApp'
): NotificationActivity => ({
	app,
	package: pkg,
	postedAt: NOW - minutesAgo * MIN,
	removedAt: null,
	removal: null
});

const removed = (
	minutesAgo: number,
	removal: NotificationActivity['removal']
): NotificationActivity => ({
	...posted(minutesAgo + 30),
	removedAt: NOW - minutesAgo * MIN,
	removal
});

describe('momentOf', () => {
	it('sees the phone in hand when the user just opened or dismissed a notification', () => {
		expect(momentOf([removed(1, 'opened')], NOW)).toBe('phone');
		expect(momentOf([removed(2, 'dismissed')], NOW)).toBe('phone');
	});

	it('does not take an app withdrawing its notification, or an old dismissal, for the user', () => {
		expect(momentOf([removed(1, 'app')], NOW)).toBeUndefined();
		expect(momentOf([removed(1, 'other')], NOW)).toBeUndefined();
		expect(momentOf([removed(IN_HAND_MS / MIN + 1, 'opened')], NOW)).toBeUndefined();
	});

	it('sees a burst of one app that just ended', () => {
		const burst = [8, 7, 6, 5].map((m) => posted(m));
		expect(burst).toHaveLength(BURST_COUNT);
		expect(momentOf(burst, NOW)).toBe('burst');
	});

	it('waits for a burst to end, and forgets it after a while', () => {
		const going = [4, 3, 2, 1].map((m) => posted(m + BURST_QUIET_MS / MIN - 2));
		expect(momentOf(going, NOW)).toBeUndefined();
		const old = [3, 2, 1, 0].map((m) => posted(m + BURST_STALE_MS / MIN + 1));
		expect(momentOf(old, NOW)).toBeUndefined();
	});

	it('needs the burst close together and from one app', () => {
		expect(
			momentOf(
				[30, 22, 14, 6].map((m) => posted(m)),
				NOW
			)
		).toBeUndefined();
		const mixed = [
			posted(8, 'com.whatsapp'),
			posted(7, 'com.google.android.gm', 'Gmail'),
			posted(6, 'com.whatsapp'),
			posted(5, 'com.google.android.gm', 'Gmail')
		];
		expect(momentOf(mixed, NOW)).toBeUndefined();
	});

	it('counts only the run that ends with the last notification', () => {
		const split = [40, 39, 38, 37, 6].map((m) => posted(m));
		expect(momentOf(split, NOW)).toBeUndefined();
	});

	it('ignores what is posted after now', () => {
		expect(momentOf([...[8, 7, 6, 5].map((m) => posted(m)), posted(-1)], NOW)).toBe('burst');
	});
});
