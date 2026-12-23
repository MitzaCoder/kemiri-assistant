import { describe, expect, it } from 'vitest';
import { fromLocalTime, nextCronRun, parseCron, parseRunTime, toLocalTime } from './schedule';

describe('fromLocalTime', () => {
	it('reads Bucharest summer and winter time', () => {
		expect(fromLocalTime('2026-09-25T08:00')).toBe(Date.parse('2026-09-25T05:00:00Z'));
		expect(fromLocalTime('2026-01-25 08:00')).toBe(Date.parse('2026-01-25T06:00:00Z'));
	});

	it('rejects times a DST change skips, and malformed text', () => {
		expect(fromLocalTime('2026-03-29T03:30')).toBeUndefined();
		expect(fromLocalTime('2026-02-30T08:00')).toBeUndefined();
		expect(fromLocalTime('tomorrow 8')).toBeUndefined();
	});

	it('round-trips with toLocalTime', () => {
		for (const text of ['2026-10-25T02:30', '2026-10-25T05:00', '2027-06-01T23:59'])
			expect(toLocalTime(fromLocalTime(text)!)).toBe(text);
	});
});

describe('parseRunTime', () => {
	// 23:30 in Bucharest on Thursday 24 September.
	const now = Date.parse('2026-09-24T20:30:00Z');

	it('reads today and tomorrow by the Bucharest date', () => {
		expect(parseRunTime('tomorrow 08:00', now)).toBe(Date.parse('2026-09-25T05:00:00Z'));
		expect(parseRunTime('Today 8:05', now)).toBe(Date.parse('2026-09-24T05:05:00Z'));
	});

	it('reads offsets and absolute times', () => {
		expect(parseRunTime('+90m', now)).toBe(now + 90 * 60_000);
		expect(parseRunTime('+2h', now)).toBe(now + 2 * 3_600_000);
		expect(parseRunTime('2026-12-31 23:00', now)).toBe(Date.parse('2026-12-31T21:00:00Z'));
		expect(parseRunTime('next week', now)).toBeUndefined();
	});
});

describe('nextCronRun', () => {
	it('fires in Bucharest time', () => {
		const after = Date.parse('2026-09-25T12:00:00Z'); // a Friday
		expect(nextCronRun('0 8 * * 1-5', after)).toBe(Date.parse('2026-09-28T05:00:00Z'));
	});

	it('explains a wrong pattern', () => {
		expect(() => parseCron('61 * * * *')).toThrow(/minute/);
	});
});
