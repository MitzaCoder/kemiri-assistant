import type { NotificationActivity } from '../notifications/store';

/**
 * Good moments for a check-in, from what the phone's notifications show
 * without reading any of them (`NotificationStore.activity`): the app and
 * when each came and left. Location, the calendar and the like would say
 * more; see "Later" in `docs/CHECKINS.md`.
 */

const MIN = 60_000;

/** The user opened or dismissed a notification this recently: the phone is in their hand. */
export const IN_HAND_MS = 3 * MIN;
/** A burst: this many notifications of one app, each within `BURST_GAP_MS` of the one before. */
export const BURST_COUNT = 4;
export const BURST_GAP_MS = 5 * MIN;
/** A burst has ended once its app has been quiet this long, and is old news after `BURST_STALE_MS`. */
export const BURST_QUIET_MS = 3 * MIN;
export const BURST_STALE_MS = 20 * MIN;

/** How far back `momentOf` needs activity. */
export const MOMENT_LOOKBACK_MS = BURST_STALE_MS + BURST_COUNT * BURST_GAP_MS;

export type Moment = 'phone' | 'burst';

/** Whether now is a good moment, and why: the phone is in hand, or a burst of messages just ended. */
export function momentOf(activity: NotificationActivity[], now: number): Moment | undefined {
	const inHand = activity.some(
		(n) =>
			n.removedAt !== null &&
			(n.removal === 'opened' || n.removal === 'dismissed') &&
			n.removedAt <= now &&
			now - n.removedAt <= IN_HAND_MS
	);
	if (inHand) return 'phone';

	const byApp = new Map<string, number[]>();
	for (const n of activity) {
		if (n.postedAt > now) continue;
		byApp.set(n.package, [...(byApp.get(n.package) ?? []), n.postedAt]);
	}
	for (const times of byApp.values()) {
		times.sort((a, b) => a - b);
		const last = times.at(-1)!;
		const quiet = now - last;
		if (quiet < BURST_QUIET_MS || quiet > BURST_STALE_MS) continue;
		// The run of close notifications that ends with the last one.
		let run = 1;
		for (let i = times.length - 1; i > 0 && times[i] - times[i - 1] <= BURST_GAP_MS; i--) run++;
		if (run >= BURST_COUNT) return 'burst';
	}
	return undefined;
}
