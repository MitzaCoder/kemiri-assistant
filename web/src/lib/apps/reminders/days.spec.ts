import { describe, expect, it } from 'vitest';
import { fromLocalTime } from '#lib/tasks/schedule';
import { byDay, byDayOf } from './days';

const at = (text: string) => fromLocalTime(text)!;
const NOW = at('2026-10-01T12:00');

describe('byDay', () => {
	it('groups upcoming reminders by their day, soonest first, folding past times into today', () => {
		const items = [
			{ id: 'yesterday-late', at: at('2026-09-30T09:00') },
			{ id: 'today-a', at: at('2026-10-01T09:00') },
			{ id: 'today-b', at: at('2026-10-01T18:00') },
			{ id: 'tomorrow', at: at('2026-10-02T08:00') },
			{ id: 'later', at: at('2026-10-05T08:00') }
		];
		const days = byDay(items, NOW);
		expect(days.map((day) => day.day)).toEqual(['2026-10-01', '2026-10-02', '2026-10-05']);
		expect(days.map((day) => day.kind)).toEqual(['today', 'tomorrow', 'other']);
		expect(days[0].items.map((item) => item.id)).toEqual(['yesterday-late', 'today-a', 'today-b']);
	});

	it('is empty for no reminders', () => {
		expect(byDay([], NOW)).toEqual([]);
	});
});

describe('byDayOf', () => {
	it('keeps the day it closed, in the order given, newest first', () => {
		const items = [
			{ id: 3, closedAt: at('2026-10-01T09:00') },
			{ id: 2, closedAt: at('2026-10-01T07:00') },
			{ id: 1, closedAt: at('2026-09-29T20:00') }
		];
		const days = byDayOf(items, (item) => item.closedAt, NOW);
		expect(days.map((day) => day.day)).toEqual(['2026-10-01', '2026-09-29']);
		expect(days.map((day) => day.kind)).toEqual(['today', 'other']);
		expect(days[0].items.map((item) => item.id)).toEqual([3, 2]);
	});

	it('is empty for no items', () => {
		expect(byDayOf([], () => 0, NOW)).toEqual([]);
	});
});
