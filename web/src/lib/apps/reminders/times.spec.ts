import { describe, expect, it } from 'vitest';
import { fromLocalTime } from '#lib/tasks/schedule';
import { defaultReminderTime, FALLBACK_LENGTH, fallbackText, timePresets } from './times';
import type { PhoneNotification } from '#lib/apps/notifications/types';

const at = (text: string) => fromLocalTime(text)!;

const notification = (fields: Partial<PhoneNotification>): PhoneNotification => ({
	id: 1,
	app: 'WhatsApp',
	package: 'com.whatsapp',
	conversation: null,
	sender: null,
	title: null,
	text: null,
	postedAt: 0,
	removedAt: null,
	removal: null,
	...fields
});

describe('timePresets', () => {
	it('offers in an hour, this evening and tomorrow morning, in Bucharest', () => {
		expect(timePresets(at('2026-09-28T09:02'))).toEqual([
			{ id: 'hour', at: at('2026-09-28T10:05') },
			{ id: 'evening', at: at('2026-09-28T19:00') },
			{ id: 'tomorrow', at: at('2026-09-29T09:00') }
		]);
	});

	it('leaves this evening out once it is near', () => {
		expect(timePresets(at('2026-09-28T17:30')).map((p) => p.id)).toEqual(['hour', 'tomorrow']);
		expect(timePresets(at('2026-09-28T23:50'))).toEqual([
			{ id: 'hour', at: at('2026-09-29T00:50') },
			{ id: 'tomorrow', at: at('2026-09-29T09:00') }
		]);
	});

	it('finds tomorrow across a month and a DST change', () => {
		expect(timePresets(at('2026-10-24T20:00')).at(-1)).toEqual({
			id: 'tomorrow',
			at: at('2026-10-25T09:00')
		});
		expect(timePresets(at('2026-12-31T12:00')).at(-1)!.at).toBe(at('2027-01-01T09:00'));
	});
});

describe('defaultReminderTime', () => {
	it('is this evening, or tomorrow morning once the evening is near', () => {
		expect(defaultReminderTime(at('2026-09-28T09:00'))).toBe(at('2026-09-28T19:00'));
		expect(defaultReminderTime(at('2026-09-28T18:00'))).toBe(at('2026-09-29T09:00'));
	});
});

describe('fallbackText', () => {
	it('says who, then what, on one line', () => {
		expect(fallbackText(notification({ sender: 'Mama', text: 'Nu uita\n laptele' }))).toBe(
			'Mama: Nu uita laptele'
		);
		expect(
			fallbackText(notification({ sender: 'Radu', conversation: 'Echipa', text: 'PR-ul e gata' }))
		).toBe('Radu · Echipa: PR-ul e gata');
		expect(fallbackText(notification({ title: 'Factura Enel', app: 'Gmail' }))).toBe(
			'Factura Enel'
		);
	});

	it('cuts a long one at a word', () => {
		const text = fallbackText(notification({ title: 'Ana', text: 'cuvânt '.repeat(40) }));
		expect(text.length).toBeLessThanOrEqual(FALLBACK_LENGTH);
		expect(text).toMatch(/cuvânt…$/);
	});
});
