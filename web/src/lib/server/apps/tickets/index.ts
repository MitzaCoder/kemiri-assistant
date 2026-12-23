import path from 'node:path';
import type { WidgetData } from '#lib/widgets/protocol';
import type { MediaStore } from '#lib/server/media';
import { versionOf } from '#lib/server/sync/version';
import { current } from '../sqlite';
import type { AssistantApp } from '../types';
import { TicketStore } from './store';

const EXPIRE_EVERY_MS = 3600_000;

export interface TicketsDeps {
	/** The box's media store, which keeps each ticket's PDF for as long as the ticket. */
	media?: () => MediaStore;
}

export type TicketsApp = AssistantApp & { store: () => TicketStore };

/**
 * Tickets: the train tickets the user bought, from the `train.ticket` cards
 * chats show (`irc orders` after paying), on a page of their own on the web
 * and on the phone, which keeps them offline and reminds before departure.
 * No agent tools: the skill's own commands list orders.
 */
export function ticketsApp(appsDir: string, deps: TicketsDeps = {}): TicketsApp {
	const file = path.join(appsDir, 'tickets', 'tickets.db');

	// Survive Vite HMR in dev: module state is re-created, globalThis is not.
	const global = globalThis as typeof globalThis & {
		__kemiriAssistantTickets?: Record<string, { store?: TicketStore }>;
	};
	const state = ((global.__kemiriAssistantTickets ??= {})[file] ??= {});
	const store = () => (state.store = current(state.store, TicketStore, file));

	const owner = (orderId: number) => `tickets:${orderId}`;

	function expire() {
		const media = deps.media?.();
		for (const gone of store().expire()) void media?.release(owner(gone.orderId));
	}

	return {
		id: 'tickets',
		store,
		tools: {},
		offline: {
			read: () => ({ tickets: store().upcoming() }),
			version: () => versionOf(store().upcoming())
		},
		onCards(cards: WidgetData[], sessionId: string) {
			const media = deps.media?.();
			for (const card of cards) {
				if (card.type !== 'train.ticket') continue;
				const { claim, release } = store().take(card, sessionId);
				const orderId = card.order_id as number;
				for (const id of claim) media?.claim(id, owner(orderId));
				if (release.length) void media?.release(owner(orderId), release);
			}
		},
		onChatDeleted(sessionId: string) {
			store().forgetChat(sessionId);
		},
		start() {
			const run = () => {
				try {
					expire();
				} catch (err) {
					console.error('Failed to let go of old tickets', err);
				}
			};
			run();
			const timer = setInterval(run, EXPIRE_EVERY_MS);
			timer.unref?.();
			return () => clearInterval(timer);
		}
	};
}
