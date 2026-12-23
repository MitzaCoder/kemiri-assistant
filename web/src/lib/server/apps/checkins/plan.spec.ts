import { describe, expect, it } from 'vitest';
import { DEFAULT_CHECKIN_SETTINGS, type CheckinSettings } from '#lib/apps/checkins/types';
import {
	at,
	clockOf,
	coversFrom,
	dayOf,
	decide,
	delaysOf,
	EVENING_EARLIER,
	LATE_MS,
	MAX_SHIFT,
	MIN_GAP_MS,
	nextDay,
	previousDay,
	shiftOf,
	startOfDay,
	windowsOf,
	type DecideInput,
	type PlannedWindow
} from './plan';
import type { StoredCheckin } from './store';

const MIN = 60_000;
const DAY = '2026-09-28';

const settings = (patch: Partial<CheckinSettings> = {}): CheckinSettings => ({
	...DEFAULT_CHECKIN_SETTINGS,
	enabled: true,
	...patch
});

function checkin(patch: Partial<StoredCheckin>): StoredCheckin {
	return {
		id: 1,
		day: DAY,
		kind: 'time',
		slot: '13:00',
		status: 'pending',
		reason: 'window',
		plannedAt: at(DAY, '13:00'),
		coversFrom: at(DAY, '08:00'),
		sentAt: at(DAY, '13:00'),
		sessionId: 's',
		answeredAt: null,
		lastMessageAt: null,
		finishedAt: null,
		writes: [],
		error: null,
		...patch
	};
}

describe('local days and times', () => {
	it('reads and writes times in the workspace time zone', () => {
		expect(clockOf(at(DAY, '13:05'))).toBe('13:05');
		expect(dayOf(at(DAY, '23:59'))).toBe(DAY);
		expect(dayOf(at(DAY, '23:59') + MIN)).toBe('2026-09-29');
	});

	it('steps over month ends', () => {
		expect(nextDay('2026-09-30')).toBe('2026-10-01');
		expect(previousDay('2026-03-01')).toBe('2026-02-28');
	});

	it('puts a time a DST change skips at the hour after', () => {
		// Europe/Bucharest springs forward at 03:00 on 2026-03-29.
		expect(clockOf(at('2026-03-29', '03:30'))).toBe('04:30');
	});
});

describe('shiftOf', () => {
	it('moves nothing until there are enough answers', () => {
		expect(shiftOf([])).toBe(0);
		expect(shiftOf([40 * MIN, 40 * MIN])).toBe(0);
	});

	it('moves by the median delay, to 5 minutes', () => {
		expect(shiftOf([38 * MIN, 42 * MIN, 5 * 60 * MIN])).toBe(40);
		expect(shiftOf([-21 * MIN, -19 * MIN, -30 * MIN, 0])).toBe(-20);
	});

	it('moves at most MAX_SHIFT', () => {
		expect(shiftOf([5 * 60 * MIN, 6 * 60 * MIN, 7 * 60 * MIN])).toBe(MAX_SHIFT);
		expect(shiftOf([-5 * 60 * MIN, -6 * 60 * MIN, -7 * 60 * MIN])).toBe(-MAX_SHIFT);
	});

	it('reads delays from answered check-ins only, from their planned time', () => {
		const history = [
			checkin({ answeredAt: at(DAY, '13:40') }),
			checkin({ answeredAt: null, status: 'ignored' }),
			checkin({ sentAt: null, status: 'skipped' })
		];
		expect(delaysOf(history)).toEqual([40 * MIN]);
	});
});

describe('windowsOf', () => {
	it('puts a window around each time, and one around the evening', () => {
		const windows = windowsOf(settings(), DAY, {}, []);
		expect(windows.map((w) => [w.kind, w.slot, clockOf(w.from), clockOf(w.to)])).toEqual([
			['time', '13:00', '12:15', '13:45'],
			['time', '18:00', '17:15', '18:45'],
			['evening', '21:30', '21:00', '22:00']
		]);
	});

	it('moves a time by its shift, only with adaptive timing', () => {
		const [moved] = windowsOf(settings(), DAY, { '13:00': 40 }, []);
		expect([clockOf(moved.from), clockOf(moved.to), moved.shift]).toEqual(['12:55', '14:25', 40]);
		expect(moved.plannedAt).toBe(at(DAY, '13:00'));
		const [fixed] = windowsOf(settings({ adaptive: false }), DAY, { '13:00': 40 }, []);
		expect([clockOf(fixed.from), fixed.shift]).toEqual(['12:15', 0]);
	});

	it('never plans in the night, and cuts windows at its edges', () => {
		const windows = windowsOf(
			settings({ times: ['07:00', '08:10', '22:15'], evening: { enabled: true, at: '23:00' } }),
			DAY,
			{},
			[]
		);
		// 07:00 and the 23:00 evening are in the night; 08:10 starts when it ends, 22:15 stops at 22:30.
		expect(windows.map((w) => [w.slot, clockOf(w.from), clockOf(w.to)])).toEqual([
			['08:10', '08:00', '08:55'],
			['22:15', '21:30', '22:29']
		]);
	});

	it('has no night when its ends are the same', () => {
		const windows = windowsOf(
			settings({ times: ['03:00'], quiet: { from: '00:00', to: '00:00' } }),
			DAY,
			{},
			[]
		);
		expect(windows[0].slot).toBe('03:00');
	});

	it('brings the evening forward after a day of unanswered check-ins', () => {
		const ignored = [checkin({ status: 'ignored' })];
		const evening = windowsOf(settings(), DAY, {}, ignored).find((w) => w.kind === 'evening')!;
		expect(evening.shift).toBe(-EVENING_EARLIER);
		expect(clockOf(evening.from)).toBe('20:00');

		const answered = [checkin({ status: 'answered', answeredAt: at(DAY, '13:10') })];
		expect(windowsOf(settings(), DAY, {}, answered).find((w) => w.kind === 'evening')!.shift).toBe(
			0
		);
		// Nothing sent yet is not a day of no answers.
		expect(windowsOf(settings(), DAY, {}, []).find((w) => w.kind === 'evening')!.shift).toBe(0);
	});

	it('leaves the evening out when it is off', () => {
		const windows = windowsOf(settings({ evening: { enabled: false, at: '21:30' } }), DAY, {}, []);
		expect(windows.map((w) => w.kind)).toEqual(['time', 'time']);
	});
});

describe('decide', () => {
	const windows = windowsOf(settings(), DAY, {}, []);
	const input = (patch: Partial<DecideInput>): DecideInput => ({
		windows,
		todays: [],
		now: at(DAY, '12:30'),
		busy: false,
		nothingNew: () => false,
		...patch
	});
	const noon: PlannedWindow = windows[0];

	it('waits for a good moment within the window', () => {
		expect(decide(input({ now: at(DAY, '12:00') }))).toBeUndefined();
		expect(decide(input({}))).toBeUndefined();
		expect(decide(input({ moment: 'phone' }))).toEqual({
			action: 'send',
			window: noon,
			reason: 'phone'
		});
		expect(decide(input({ moment: 'burst' }))?.reason).toBe('burst');
	});

	it('does not send before the window, even at a good moment', () => {
		expect(decide(input({ now: at(DAY, '12:14'), moment: 'phone' }))).toBeUndefined();
	});

	it('sends at the end of the window without one', () => {
		expect(decide(input({ now: noon.to }))).toMatchObject({ action: 'send', reason: 'window' });
	});

	it('holds while the user chats, and skips once it is too late', () => {
		expect(decide(input({ busy: true, moment: 'phone' }))).toBeUndefined();
		expect(decide(input({ busy: true, now: noon.to + LATE_MS }))).toBeUndefined();
		expect(decide(input({ busy: true, now: noon.to + LATE_MS + MIN }))).toMatchObject({
			action: 'skip',
			reason: 'busy'
		});
		// Chatting ended within the grace: it goes out then.
		expect(decide(input({ now: noon.to + 10 * MIN }))).toMatchObject({ action: 'send' });
	});

	it('skips what the server was not running for', () => {
		expect(decide(input({ now: noon.to + LATE_MS + MIN }))).toMatchObject({
			action: 'skip',
			window: noon,
			reason: 'missed'
		});
	});

	it('sends nothing twice', () => {
		const sent = checkin({ slot: '13:00' });
		expect(decide(input({ todays: [sent], moment: 'phone' }))).toBeUndefined();
		// Yesterday's 13:00 is another check-in.
		const yesterday = checkin({ day: previousDay(DAY) });
		expect(decide(input({ todays: [yesterday], moment: 'phone' }))?.action).toBe('send');
	});

	it('keeps a gap after the check-in before', () => {
		const lastSentAt = at(DAY, '12:10');
		expect(decide(input({ lastSentAt, moment: 'phone' }))).toBeUndefined();
		expect(decide(input({ lastSentAt: noon.to - 30 * MIN, now: noon.to }))).toMatchObject({
			action: 'skip',
			reason: 'close'
		});
		expect(
			decide(input({ lastSentAt: at(DAY, '12:30') - MIN_GAP_MS, moment: 'phone' }))?.action
		).toBe('send');
	});

	it('skips the evening when nothing happened since the last answer, asked when it would go out', () => {
		const evening = windows.find((w) => w.kind === 'evening')!;
		const todays = [checkin({ slot: '13:00' }), checkin({ slot: '18:00', id: 2 })];
		let asked = 0;
		const nothingNew = () => (asked++, true);
		expect(decide(input({ todays, now: evening.from, nothingNew }))).toBeUndefined();
		expect(asked).toBe(0);
		expect(
			decide(input({ todays, now: evening.from, moment: 'phone', nothingNew }))
		).toBeUndefined();
		expect(decide(input({ todays, now: evening.to, nothingNew }))).toMatchObject({
			action: 'skip',
			window: evening,
			reason: 'nothing-new'
		});
		expect(decide(input({ todays, now: evening.to }))).toMatchObject({
			action: 'send',
			window: evening
		});
	});

	it('takes the windows in order, one decision at a time', () => {
		const late = at(DAY, '18:50');
		// 13:00 is long past (skipped silently by the caller's filter); here it is still first.
		expect(decide(input({ now: late }))?.window.slot).toBe('13:00');
		const todays = [checkin({ slot: '13:00', status: 'skipped', sentAt: null })];
		expect(decide(input({ now: late, todays }))).toMatchObject({
			action: 'send',
			window: windows[1],
			reason: 'window'
		});
	});
});

describe('coversFrom', () => {
	it('starts at the end of the night without an answer', () => {
		expect(coversFrom([checkin({ status: 'ignored' })], DAY, settings())).toBe(at(DAY, '08:00'));
		expect(startOfDay(DAY, settings({ quiet: { from: '01:00', to: '01:00' } }))).toBe(
			at(DAY, '00:00')
		);
	});

	it('starts at the last answer, or when the user said they were done', () => {
		const todays = [
			checkin({ lastMessageAt: at(DAY, '13:20') }),
			checkin({ id: 2, lastMessageAt: at(DAY, '15:00'), finishedAt: at(DAY, '15:05') })
		];
		expect(coversFrom(todays, DAY, settings())).toBe(at(DAY, '15:05'));
	});
});
