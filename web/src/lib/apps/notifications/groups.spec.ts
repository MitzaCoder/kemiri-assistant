import { describe, expect, it } from 'vitest';
import { groupsOf } from './groups';
import type { PhoneNotification } from './types';

let next = 100;
const n = (app: string, fields: Partial<PhoneNotification> = {}): PhoneNotification => ({
	id: next--,
	app,
	package: `com.${app.toLowerCase()}`,
	conversation: null,
	sender: null,
	title: null,
	text: 'x',
	postedAt: 0,
	removedAt: null,
	removal: null,
	...fields
});

describe('groupsOf', () => {
	it('puts neighbours from the same app together, keeping the order', () => {
		const items = [n('WhatsApp'), n('WhatsApp'), n('Gmail'), n('WhatsApp'), n('WhatsApp')];
		const groups = groupsOf(items, 'app');
		expect(groups.map((g) => [g.title, g.items.length])).toEqual([
			['WhatsApp', 2],
			['Gmail', 1],
			['WhatsApp', 2]
		]);
		expect(groups.flatMap((g) => g.items)).toEqual(items);
	});

	it('names a group by its oldest notification, which stays as newer ones come', () => {
		const older = [n('WhatsApp'), n('WhatsApp')];
		const [group] = groupsOf(older, 'app');
		expect(group.id).toBe(older[1].id);
		expect(groupsOf([n('WhatsApp'), ...older], 'app')[0].id).toBe(group.id);
	});

	it('tells apps apart by package, not by the name shown', () => {
		const groups = groupsOf(
			[n('Mail', { package: 'com.a' }), n('Mail', { package: 'com.b' })],
			'app'
		);
		expect(groups).toHaveLength(2);
	});

	it('groups by conversation, named by who, when asked', () => {
		const items = [
			n('WhatsApp', { conversation: 'Mama', sender: 'Mama' }),
			n('WhatsApp', { conversation: 'Mama', sender: 'Mama' }),
			n('WhatsApp', { conversation: 'Echipa', sender: 'Radu' }),
			n('Gmail', { title: 'Factura' }),
			n('Gmail', { title: 'Factura' }),
			n('Gmail')
		];
		expect(groupsOf(items, 'conversation').map((g) => [g.title, g.items.length])).toEqual([
			['Mama', 2],
			['Echipa', 1],
			['Factura', 2],
			['Gmail', 1]
		]);
	});

	it('is empty for no notifications', () => {
		expect(groupsOf([], 'app')).toEqual([]);
	});
});
