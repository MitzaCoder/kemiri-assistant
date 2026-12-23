import type Database from 'better-sqlite3';
import type { Ticket } from '#lib/apps/tickets/types';
import { isMediaFile } from '#lib/media';
import { fromLocalTime } from '#lib/tasks/schedule';
import { openAppDatabase } from '../sqlite';

/**
 * Paid train tickets, one row per order, from the `train.ticket` cards
 * chats show: the latest card of each order, preferring one with the codes
 * the conductor scans over one without (a cart's, from before `irc orders`).
 * A canceled order goes. Kept until a day after the last train arrives.
 */

export const MIGRATIONS = [
	`CREATE TABLE ticket (
		order_id INTEGER PRIMARY KEY,
		-- The card as JSON.
		card TEXT NOT NULL,
		-- Its first departure and last arrival, ms.
		departs INTEGER NOT NULL,
		until INTEGER NOT NULL,
		-- The card has codes to scan.
		codes INTEGER NOT NULL,
		chat TEXT,
		updated_at INTEGER NOT NULL
	);
	CREATE INDEX ticket_until ON ticket (until);`
];

/** How long after its last arrival a ticket is kept. */
export const KEPT_AFTER_MS = 24 * 3600_000;

type Leg = { dep?: unknown; arr?: unknown };
type Row = { order_id: number; card: string; departs: number; until: number; chat: string | null };

/** The codes a card has: the passengers', the extras' and the reservations'. */
export function codesOf(card: Record<string, unknown>): string[] {
	const qr = (list: unknown) =>
		Array.isArray(list)
			? list.flatMap((item) => {
					const code = (item as { qr?: unknown } | null)?.qr;
					return typeof code === 'string' && code ? [code] : [];
				})
			: [];
	return [...qr(card.passengers), ...qr(card.extras), ...qr(card.reservations)];
}

/** The PDF a card carries, kept in the media store. */
export function pdfOf(card: Record<string, unknown>): string | undefined {
	return isMediaFile(card.pdf) ? card.pdf.media : undefined;
}

function timesOf(card: Record<string, unknown>): { departs: number; until: number } | undefined {
	const legs = Array.isArray(card.legs) ? (card.legs as Leg[]) : [];
	const time = (value: unknown) => (typeof value === 'string' ? fromLocalTime(value) : undefined);
	const departs = time(legs[0]?.dep);
	if (departs === undefined) return undefined;
	const last = legs.at(-1);
	return { departs, until: time(last?.arr) ?? time(last?.dep) ?? departs };
}

const ticketOf = (row: Row): Ticket => ({
	orderId: row.order_id,
	card: JSON.parse(row.card) as Record<string, unknown>,
	departs: row.departs,
	until: row.until,
	chat: row.chat
});

export class TicketStore {
	private readonly db: Database.Database;

	constructor(file: string) {
		this.db = openAppDatabase(file, MIGRATIONS);
	}

	/**
	 * Keeps what a `train.ticket` card says about its order. Returns the
	 * PDFs to claim for it and those to let go of, for the media store.
	 */
	take(
		card: Record<string, unknown>,
		chat: string | null,
		now = Date.now()
	): { claim: string[]; release: string[] } {
		const none = { claim: [], release: [] };
		const orderId = card.order_id;
		if (card.type !== 'train.ticket' || typeof orderId !== 'number') return none;
		const before = this.db.prepare('SELECT * FROM ticket WHERE order_id = ?').get(orderId) as
			(Row & { codes: number }) | undefined;
		const oldPdf = before ? pdfOf(JSON.parse(before.card) as Record<string, unknown>) : undefined;
		if (card.stage === 'canceled') {
			if (!before) return none;
			this.db.prepare('DELETE FROM ticket WHERE order_id = ?').run(orderId);
			return { claim: [], release: oldPdf ? [oldPdf] : [] };
		}
		if (card.stage !== 'paid') return none;
		const codes = codesOf(card).length > 0;
		// A card without codes does not replace one with them.
		if (before?.codes && !codes) return none;
		const times = timesOf(card);
		if (!times || times.until + KEPT_AFTER_MS < now) return none;
		this.db
			.prepare(
				`INSERT INTO ticket (order_id, card, departs, until, codes, chat, updated_at)
				VALUES (@orderId, @card, @departs, @until, @codes, @chat, @now)
				ON CONFLICT (order_id) DO UPDATE SET card = @card, departs = @departs, until = @until,
					codes = @codes, chat = @chat, updated_at = @now`
			)
			.run({ orderId, card: JSON.stringify(card), ...times, codes: codes ? 1 : 0, chat, now });
		const pdf = pdfOf(card);
		return {
			claim: pdf ? [pdf] : [],
			release: oldPdf && oldPdf !== pdf ? [oldPdf] : []
		};
	}

	/** Tickets whose last train has not long arrived, the next first. */
	upcoming(now = Date.now()): Ticket[] {
		return (
			this.db
				.prepare('SELECT * FROM ticket WHERE until >= ? ORDER BY departs')
				.all(now - KEPT_AFTER_MS) as Row[]
		).map(ticketOf);
	}

	get(orderId: number): Ticket | undefined {
		const row = this.db.prepare('SELECT * FROM ticket WHERE order_id = ?').get(orderId) as
			Row | undefined;
		return row && ticketOf(row);
	}

	/** Forgets the chat a ticket was shown in, when the chat is deleted. */
	forgetChat(chat: string) {
		this.db.prepare('UPDATE ticket SET chat = NULL WHERE chat = ?').run(chat);
	}

	/** Deletes tickets past keeping; returns their PDFs, to let go of. */
	expire(now = Date.now()): { orderId: number; pdf?: string }[] {
		const gone = this.db
			.prepare('SELECT * FROM ticket WHERE until < ? ORDER BY departs')
			.all(now - KEPT_AFTER_MS) as Row[];
		this.db.prepare('DELETE FROM ticket WHERE until < ?').run(now - KEPT_AFTER_MS);
		return gone.map((row) => ({
			orderId: row.order_id,
			pdf: pdfOf(JSON.parse(row.card) as Record<string, unknown>)
		}));
	}

	close() {
		this.db.close();
	}
}
