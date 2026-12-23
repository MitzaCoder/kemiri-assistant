import type { PhoneNotification } from './types';

/**
 * Neighbouring notifications from the same app, shown as one row that
 * opens on a tap (`NotificationsView.svelte`, `PhoneNotificationsScreen.kt`).
 * With the list narrowed to one app, where every neighbour is from it,
 * they are grouped by conversation instead.
 */
export type GroupBy = 'app' | 'conversation';

export interface NotificationGroup {
	/** Its oldest notification's id, which stays as newer ones join. */
	id: number;
	/** What its notifications share: the app, or who when grouped by conversation. */
	title: string;
	/** In the order given (newest first); one for a notification with no neighbour like it. */
	items: PhoneNotification[];
}

function keyOf(n: PhoneNotification, by: GroupBy) {
	return by === 'app' ? n.package : `${n.package}\n${n.conversation ?? n.title ?? ''}`;
}

/** Runs of neighbours alike, in the order given. */
export function groupsOf(items: readonly PhoneNotification[], by: GroupBy): NotificationGroup[] {
	const groups: NotificationGroup[] = [];
	let last: string | undefined;
	for (const item of items) {
		const key = keyOf(item, by);
		const group = groups.at(-1);
		if (group && key === last) {
			group.items.push(item);
			group.id = item.id;
		} else {
			const title = by === 'app' ? item.app : (item.conversation ?? item.title ?? item.app);
			groups.push({ id: item.id, title, items: [item] });
		}
		last = key;
	}
	return groups;
}
