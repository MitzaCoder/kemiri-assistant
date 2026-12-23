import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractUntrusted } from '#lib/server/pi/untrusted';
import { fromLocalTime } from '#lib/tasks/schedule';
import { ReminderStore } from './store';
import {
	CHANGE_REMINDER,
	LIST_REMINDERS,
	REMINDER_TOOLS,
	remindersExtension,
	SET_REMINDER
} from './tools';

// Monday 28 September 2026, 09:00 in Bucharest.
const NOW = fromLocalTime('2026-09-28T09:00')!;

let store: ReminderStore;
afterEach(() => {
	store?.close();
	vi.useRealTimers();
});

/** The tools as a chat named "Sănătate" (`c1`) would call them; each returns its text. */
function tools() {
	vi.useFakeTimers({ now: NOW });
	store = new ReminderStore(
		path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-rem-t-')), 'r.db')
	);
	const registered = new Map<string, ToolDefinition>();
	remindersExtension(() => store)({
		registerTool: (t: ToolDefinition) => registered.set(t.name, t),
		on: () => () => {}
	} as unknown as ExtensionAPI);
	const ctx = {
		sessionManager: { getSessionId: () => 'c1', getSessionName: () => 'Sănătate' }
	};
	return async (name: string, args: Record<string, unknown>) => {
		const result = await registered
			.get(name)!
			.execute('call', args as never, undefined, undefined, ctx as never);
		return (result.content[0] as { text: string }).text;
	};
}

const mama = {
	id: 1,
	app: 'WhatsApp',
	package: 'com.whatsapp',
	conversation: 'Mama',
	sender: 'Mama',
	title: 'Mama',
	text: 'Nu uita laptele',
	postedAt: NOW
};

describe('the reminder tools', () => {
	it('are the ones the guard is told about: listing reads, the others ask when untrusted', () => {
		expect(REMINDER_TOOLS).toEqual({
			[SET_REMINDER]: {},
			[LIST_REMINDERS]: { readOnly: true },
			[CHANGE_REMINDER]: {}
		});
	});

	it('set a reminder in the chat, linked to it', async () => {
		const call = tools();
		expect(await call(SET_REMINDER, { text: 'Ia pastilele', at: 'today 21:00' })).toBe(
			'Set.\n- [id 1] 2026-09-28 21:00, set: Ia pastilele (set in this chat)'
		);
		expect(store.get(1)).toMatchObject({
			by: 'chat',
			at: fromLocalTime('2026-09-28T21:00'),
			chat: { id: 'c1', title: 'Sănătate' }
		});
		await expect(call(SET_REMINDER, { text: 'x', at: 'curând' })).rejects.toThrow(/Can't read/);
		await expect(call(SET_REMINDER, { text: 'x', at: 'today 08:00' })).rejects.toThrow(/passed/);
	});

	it('list them, saying where each came from, and the past only when asked', async () => {
		const call = tools();
		store.create({ text: 'Sună-o pe Ana', at: NOW + 3_600_000, by: 'user' });
		store.create({
			text: 'Ia pastilele',
			at: NOW + 7_200_000,
			by: 'chat',
			chat: { id: 'c2', title: 'Sănătate' }
		});
		const gone = store.create({ text: 'Plătește chiria', at: NOW + 60_000, by: 'user' });
		store.fired(gone.id, NOW + 60_000);
		expect(await call(LIST_REMINDERS, {})).toBe(
			'Now: 2026-09-28 09:00 (Europe/Bucharest).\n' +
				'- [id 1] 2026-09-28 10:00, set: Sună-o pe Ana (set by the user)\n' +
				'- [id 2] 2026-09-28 11:00, set: Ia pastilele (set in chat "Sănătate")'
		);
		expect(await call(LIST_REMINDERS, { past: true })).toContain(
			'- [id 3] 2026-09-28 09:01, went off: Plătește chiria'
		);
		expect(await call(LIST_REMINDERS, { search: 'chirie' })).toContain('No reminders match.');
	});

	it('mark the chat untrusted only when a reminder in the list came from notifications', async () => {
		const call = tools();
		store.create({ text: 'Sună-o pe Ana', at: NOW + 3_600_000, by: 'user' });
		expect(extractUntrusted(await call(LIST_REMINDERS, {})).sources).toEqual([]);
		store.suggest({ text: 'Cumpără lapte', at: NOW + 3_600_000, notifications: [mama] });
		const listed = extractUntrusted(await call(LIST_REMINDERS, {}));
		expect(listed.sources).toEqual(['phone.notifications']);
		expect(listed.text).toContain(
			'suggested, not accepted yet: Cumpără lapte (suggested from WhatsApp · Mama)'
		);
	});

	it('change, mark done or cancel one', async () => {
		const call = tools();
		const r = store.create({ text: 'Lapte', at: NOW + 3_600_000, by: 'user' });
		expect(
			await call(CHANGE_REMINDER, { id: r.id, at: 'tomorrow 08:00', text: 'Lapte și pâine' })
		).toContain('2026-09-29 08:00, set: Lapte și pâine');
		expect(await call(CHANGE_REMINDER, { id: r.id, action: 'done' })).toContain('marked done');
		expect(await call(CHANGE_REMINDER, { id: r.id, at: '+2h' })).toContain('11:00, set');
		expect(await call(CHANGE_REMINDER, { id: r.id, action: 'cancel' })).toContain('cancelled');
		await expect(call(CHANGE_REMINDER, { id: r.id })).rejects.toThrow(/Give a text/);
		await expect(call(CHANGE_REMINDER, { id: 99, action: 'done' })).rejects.toThrow(/No reminder/);
	});
});
