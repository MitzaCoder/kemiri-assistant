/** What the server pushes and the service worker shows (`src/service-worker`). */
export interface PushMessage {
	title: string;
	body: string;
	/** Opened when the notification is clicked; relative to the app's root, e.g. `c/<id>`. */
	url: string;
	/** A notification replaces the shown one with the same tag. */
	tag: string;
	/**
	 * The chat the notification answers into: a reply typed into it (a
	 * finished reply has one), or the answer to its `question`.
	 */
	chat?: string;
	/** The guard's question waiting in `chat`, by id, which the notification can allow or refuse. */
	question?: string;
	/** The reminder going off, by id, which the notification can snooze or mark done. */
	reminder?: string;
	/**
	 * When that reminder was set to go off (ms, as a string): the phone,
	 * which also rings reminders itself (`docs/OFFLINE.md`), shows each time once.
	 */
	at?: string;
	/**
	 * Buttons a browser shows on it, labelled in the subscriber's language;
	 * the Android app labels its own and FCM leaves these out.
	 */
	actions?: { action: ReminderPushAction | QuestionPushAction; title: string }[];
}

/** What a reminder's notification can do without opening the assistant. */
export type ReminderPushAction = 'snooze' | 'done';

/** How a question's notification answers it without opening the assistant. */
export type QuestionPushAction = 'allow' | 'deny';

/** A reply's notification: one per chat, replaced by the next and cleared when the chat is opened. */
export const chatTag = (sessionId: string) => `chat:${sessionId}`;

/**
 * A question's notification: one per pending question, so several in a chat do
 * not replace each other and each keeps its own Allow and Don't allow.
 */
export const questionTag = (sessionId: string, requestId: string) =>
	`chat:${sessionId}:q:${requestId}`;

/** The tags of a chat's question notifications, given the prefix the chat's tags share. */
export const questionTagPrefix = (sessionId: string) => `${chatTag(sessionId)}:q:`;
