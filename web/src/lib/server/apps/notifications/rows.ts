import type { PhoneNotification, Removal } from '#lib/apps/notifications/types';

export { fold } from '../sqlite';

export interface Row {
	id: number;
	app: string;
	package: string;
	conversation: string | null;
	sender: string | null;
	title: string | null;
	text: string | null;
	posted_at: number;
	removed_at: number | null;
	removal: Removal | null;
	/** 1 when the assistant itself pushed it (only the queries that ask for it select it). */
	own?: number;
}

export const toNotification = (row: Row): PhoneNotification => ({
	id: row.id,
	app: row.app,
	package: row.package,
	conversation: row.conversation,
	sender: row.sender,
	title: row.title,
	text: row.text,
	postedAt: row.posted_at,
	removedAt: row.removed_at,
	removal: row.removal,
	own: row.own === 1
});
