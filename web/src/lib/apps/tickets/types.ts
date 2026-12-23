/**
 * A train ticket the user bought, kept by the tickets app from the cards
 * chats showed (`irc orders`), so the web and the phone have it at hand,
 * the phone offline too.
 */
export interface Ticket {
	orderId: number;
	/** The order's `train.ticket` card, with its codes and its PDF. */
	card: Record<string, unknown>;
	/** When its first train leaves and its last arrives, ms. */
	departs: number;
	until: number;
	/** The chat it was last shown in, if it is still there. */
	chat: string | null;
}
