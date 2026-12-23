import type { MediaFile } from '#lib/media';
import { getLocale } from '#lib/paraglide/runtime';

/** Card shapes printed by the cfr and interregional CLIs (see their widget.go). */

export interface JourneyLeg {
	rank: string;
	number: string;
	operator?: string;
	from?: string;
	to?: string;
	dep?: string;
	arr?: string;
	delay_min?: number;
	seat_choice?: boolean;
}

export interface Journey {
	dep: string;
	arr: string;
	from: string;
	to: string;
	duration_min: number;
	changes: number;
	price_lei?: number;
	legs: JourneyLeg[];
}

export interface JourneysCard {
	type: 'train.journeys';
	source: 'cfr' | 'interregional';
	from: string;
	to: string;
	date: string;
	journeys: Journey[];
}

export interface BoardRow {
	time: string;
	rank: string;
	train: string;
	station: string;
	operator?: string;
	platform?: string;
	on_time?: boolean;
	delay_min?: number;
}

export interface BoardCard {
	type: 'train.board';
	station: string;
	date: string;
	departures: BoardRow[];
	arrivals: BoardRow[];
	more_departures?: number;
	more_arrivals?: number;
}

export interface TimetableStop {
	station: string;
	arr?: string;
	dep?: string;
	km?: number;
	platform?: string;
	delay_min?: number;
	note?: string;
}

export interface TimetableCard {
	type: 'train.timetable';
	rank: string;
	number: string;
	operator?: string;
	date: string;
	origin?: string;
	destination?: string;
	name?: string;
	live?: {
		tracking: boolean;
		delay_min?: number;
		report_time?: string;
		between?: [string, string];
		passing?: string;
		text?: string;
	};
	stops: TimetableStop[];
}

/** [number, row, col, flags, cabin] */
export type SeatTuple = [string, number, number, number, string];

export const SEAT_FREE = 1;
export const SEAT_WINDOW = 2;
export const SEAT_TABLE = 4;
export const SEAT_FACES_FRONT = 8;
export const SEAT_FIRST_CLASS = 16;

export interface SeatsCard {
	type: 'train.seats';
	train: string;
	rank: string;
	from: string;
	to: string;
	departs: string;
	class?: number;
	arrangement?: string;
	cars: { car: string; classes: number[]; free: number; total: number; seats: SeatTuple[] }[];
	candidates?: {
		rank: number;
		score: number;
		seats: string[];
		car: string;
		arrangement: string;
		unmet?: string[];
	}[];
}

export type TicketStage = 'draft' | 'held' | 'released' | 'paying' | 'paid' | 'canceled';

export interface TicketLeg {
	rank?: string;
	train: string;
	from: string;
	to: string;
	dep: string;
	arr?: string;
	class?: string;
	seats?: string[];
}

export interface TicketCard {
	type: 'train.ticket';
	stage: TicketStage;
	status: string;
	order_id?: number;
	from: string;
	to: string;
	date: string;
	legs: TicketLeg[];
	passengers: {
		name: string;
		discount?: string;
		seat?: string;
		serial?: string;
		/** The train of this ticket, when the order has more than one. */
		train?: string;
		/** The code the conductor scans; paid orders only. */
		qr?: string;
	}[];
	fare_total_lei?: number;
	amount_lei?: number;
	hold_until?: string;
	paid_at?: string;
	/** Bikes, pets and the like, and seats bought on their own, each with its code. */
	extras?: { train: string; dep?: string; description?: string; qr: string }[];
	reservations?: { train: string; dep?: string; qr: string }[];
	/** The operator's PDF of the order, kept with the chat. */
	pdf?: MediaFile;
}

/**
 * The operator's payment page, handed to the user to tap (`cart pay`). The
 * CLI holds no card: the page takes the card the browser saved, and the
 * bank's 3-D Secure, outside the chat.
 */
export interface PaymentCard {
	type: 'train.payment';
	order_id: number;
	from: string;
	to: string;
	date: string;
	legs: TicketLeg[];
	amount_lei: number;
	/** The seats are only kept until then. */
	hold_until?: string;
	url: string;
}

/** One code to scan, and what it is for. */
export interface TicketCode {
	qr: string;
	/** Who or what it is for: a passenger, a bike, a seat. */
	title: string;
	/** The train, seat and time. */
	detail: string;
}

/** Every code on a ticket card: the passengers', then the extras' and the reservations'. */
export function ticketCodes(
	card: TicketCard,
	labels: { extra: string; reservation: string }
): TicketCode[] {
	const train = (number?: string) =>
		number ? `${card.legs.find((l) => l.train === number)?.rank ?? ''} ${number}`.trim() : '';
	const only = card.legs.length === 1 ? card.legs[0] : undefined;
	return [
		...card.passengers.flatMap((p) =>
			p.qr
				? [
						{
							qr: p.qr,
							title: p.name,
							detail: [train(p.train ?? only?.train), p.seat, hm(only?.dep)]
								.filter(Boolean)
								.join(' · ')
						}
					]
				: []
		),
		...(card.extras ?? []).map((e) => ({
			qr: e.qr,
			title: e.description || labels.extra,
			detail: [train(e.train), hm(e.dep)].filter(Boolean).join(' · ')
		})),
		...(card.reservations ?? []).map((r) => ({
			qr: r.qr,
			title: labels.reservation,
			detail: [train(r.train), hm(r.dep)].filter(Boolean).join(' · ')
		}))
	];
}

// ------------------------------------------------------------------ ranks

const RANK_COLORS: Record<string, string> = {
	IC: '#2563eb',
	ICN: '#1d4ed8',
	IR: '#dc2626',
	IRN: '#7c3aed',
	IRC: '#ea580c',
	'R-E': '#059669',
	R: '#64748b',
	'R-M': '#0d9488'
};

/** Badge color for a train category (IR, IC, R-E, …). */
export function rankColor(rank: string | undefined): string {
	return RANK_COLORS[(rank ?? '').toUpperCase()] ?? '#6366f1';
}

// ------------------------------------------------------------- formatting

/** "08:05" from "2026-09-24T08:05" (or an "8:05" time). */
export function hm(value: string | undefined): string {
	if (!value) return '';
	if (value.length >= 16 && value[10] === 'T') return value.slice(11, 16);
	return value.length === 4 && value[1] === ':' ? `0${value}` : value;
}

export function fmtDuration(minutes: number): string {
	if (!minutes || minutes < 0) return '–';
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
}

function toDate(iso: string): Date {
	const [y, mo, d] = iso.slice(0, 10).split('-').map(Number);
	const [h, mi, sec = 0] = iso.length >= 16 ? iso.slice(11, 19).split(':').map(Number) : [0, 0];
	return new Date(y, mo - 1, d, h, mi, sec);
}

/** Minutes from a to b (local ISO date-times). */
export function minutesBetween(a: string, b: string): number {
	return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 60_000);
}

/** Whole days b is after a (for "+1" next-day arrivals). */
export function dayOffset(a: string, b: string): number {
	return Math.round(
		(toDate(b.slice(0, 10)).getTime() - toDate(a.slice(0, 10)).getTime()) / 86_400_000
	);
}

export function fmtDate(iso: string, withWeekday = true): string {
	return new Intl.DateTimeFormat(getLocale(), {
		weekday: withWeekday ? 'short' : undefined,
		day: 'numeric',
		month: 'short'
	}).format(toDate(iso));
}

export function fmtLei(value: number): string {
	return new Intl.NumberFormat(getLocale(), {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	}).format(value);
}

export function localMillis(iso: string): number {
	return toDate(iso).getTime();
}

export function todayIso(): string {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
