import { m } from '#lib/paraglide/messages.js';
import { CHECKIN_TAG, TASK_TAG } from './tags';

/** How a tag reads in the UI: the ones the assistant sets by name, the user's as typed. */
export function tagLabel(tag: string): string {
	if (tag === CHECKIN_TAG) return m.tag_check_in();
	if (tag === TASK_TAG) return m.tag_task();
	return tag;
}
