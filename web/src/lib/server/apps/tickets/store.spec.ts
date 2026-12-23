import { describe, expect, it } from 'vitest';
import { fromLocalTime, toLocalTime } from '#lib/tasks/schedule';
import { codesOf, KEPT_AFTER_MS, TicketStore } from './store';

const HOUR = 3600_000;
const now = fromLocalTime('2026-09-30T12:00')!;
const at = (hours: number) => toLocalTime(now + hours * HOUR);

function card(
	order: number,
	opts: { stage?: string; qr?: boolean; dep?: number; arr?: number; pdf?: string } = {}
) {
	return {
		type: 'train.ticket',
		order_id: order,
		stage: opts.stage ?? 'paid',
		from: 'București Nord',
		to: 'Sinaia',
		legs: [{ train: '16595', dep: at(opts.dep ?? 24), arr: at(opts.arr ?? 26) }],
		passengers: [{ name: 'Ana Pop', ...(opts.qr === false ? {} : { qr: `9T${order}#IRC#16595` }) }],
		...(opts.pdf
			? {
					pdf: { media: opts.pdf.padEnd(32, '0'), mime: 'application/pdf', size: 9, name: 'c.pdf' }
				}
			: {})
	};
}

const open = () => new TicketStore(':memory:');

describe('the tickets store', () => {
	it('keeps paid orders to travel on, the next first, with the chat they were shown in', () => {
		const store = open();
		store.take(card(2, { dep: 48, arr: 50 }), 'chat-b', now);
		store.take(card(1), 'chat-a', now);
		expect(store.upcoming(now).map((t) => [t.orderId, t.chat])).toEqual([
			[1, 'chat-a'],
			[2, 'chat-b']
		]);
		expect(store.get(1)?.departs).toBe(now + 24 * HOUR);
		expect(store.get(1)?.until).toBe(now + 26 * HOUR);
	});

	it('takes nothing but paid tickets', () => {
		const store = open();
		for (const stage of ['draft', 'held', 'paying', 'released'])
			store.take(card(1, { stage }), 'chat', now);
		store.take({ type: 'train.journeys', order_id: 1 }, 'chat', now);
		store.take({ ...card(1), order_id: undefined }, 'chat', now);
		expect(store.upcoming(now)).toEqual([]);
	});

	it('does not let a card without codes replace one with them, but the other way', () => {
		const store = open();
		store.take(card(1, { qr: false }), 'cart', now);
		expect(codesOf(store.get(1)!.card)).toEqual([]);
		store.take(card(1), 'orders', now);
		expect(codesOf(store.get(1)!.card)).toEqual(['9T1#IRC#16595']);
		store.take(card(1, { qr: false }), 'cart again', now);
		expect(store.get(1)?.chat).toBe('orders');
	});

	it('lets a canceled order go, with its PDF', () => {
		const store = open();
		expect(store.take(card(1, { pdf: 'a' }), 'chat', now).claim).toEqual(['a'.padEnd(32, '0')]);
		expect(store.take(card(1, { stage: 'canceled' }), 'chat', now)).toEqual({
			claim: [],
			release: ['a'.padEnd(32, '0')]
		});
		expect(store.get(1)).toBeUndefined();
	});

	it('hands back an old PDF when a card brings another', () => {
		const store = open();
		store.take(card(1, { pdf: 'a' }), 'chat', now);
		expect(store.take(card(1, { pdf: 'b' }), 'chat', now)).toEqual({
			claim: ['b'.padEnd(32, '0')],
			release: ['a'.padEnd(32, '0')]
		});
	});

	it('keeps a ticket until a day after its last train arrives', () => {
		const store = open();
		store.take(card(1, { dep: -5, arr: -3 }), 'chat', now);
		store.take(card(2, { dep: -22, arr: -20, pdf: 'c' }), 'chat', now);
		// Too old to take at all.
		store.take(card(3, { dep: -40, arr: -38 }), 'chat', now);
		expect(store.upcoming(now).map((t) => t.orderId)).toEqual([2, 1]);
		const later = now + 26 * HOUR;
		expect(store.upcoming(later).map((t) => t.orderId)).toEqual([]);
		expect(store.expire(later)).toEqual([
			{ orderId: 2, pdf: 'c'.padEnd(32, '0') },
			{ orderId: 1, pdf: undefined }
		]);
		expect(store.get(1)).toBeUndefined();
		expect(KEPT_AFTER_MS).toBe(24 * HOUR);
	});

	it('forgets a deleted chat but keeps its tickets', () => {
		const store = open();
		store.take(card(1), 'chat', now);
		store.forgetChat('chat');
		expect(store.get(1)?.chat).toBeNull();
	});
});
