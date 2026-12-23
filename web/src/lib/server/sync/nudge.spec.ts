import { describe, expect, it } from 'vitest';
import { NUDGE_GAP_MS, nudger } from './nudge';
import { SyncStore } from './store';

/** A nudger over versions the test changes, with the nudges it sent. */
function setup() {
	const versions: Record<string, string> = { chats: 'c1', reminders: 'r1', notes: 'n1' };
	const sent: { datasets: string[]; urgent: boolean }[] = [];
	let now = 0;
	const check = nudger({
		versions: async () => ({ ...versions }),
		send: async (datasets, urgent) => void sent.push({ datasets, urgent }),
		now: () => now
	});
	return { versions, sent, check, later: (ms: number) => (now += ms) };
}

describe('nudging the phones', () => {
	it('learns the versions first, and nudges only about what changed after', async () => {
		const { versions, sent, check } = setup();
		await check();
		await check();
		expect(sent).toEqual([]);
		versions.chats = 'c2';
		await check();
		expect(sent).toEqual([{ datasets: ['chats'], urgent: false }]);
	});

	it('gathers changes into one nudge at most every gap', async () => {
		const { versions, sent, check, later } = setup();
		await check();
		versions.chats = 'c2';
		await check();
		later(15_000);
		versions.notes = 'n2';
		await check();
		versions.chats = 'c3';
		later(15_000);
		await check();
		expect(sent).toHaveLength(1);
		later(NUDGE_GAP_MS);
		await check();
		expect(sent).toEqual([
			{ datasets: ['chats'], urgent: false },
			{ datasets: ['chats', 'notes'], urgent: false }
		]);
	});

	it('nudges at once, waking the phone, when a reminder changed', async () => {
		const { versions, sent, check, later } = setup();
		await check();
		versions.chats = 'c2';
		await check();
		later(1000);
		versions.notes = 'n2';
		versions.reminders = 'r2';
		await check();
		expect(sent).toEqual([
			{ datasets: ['chats'], urgent: false },
			{ datasets: ['notes', 'reminders'], urgent: true }
		]);
	});

	it('keeps what changed when a nudge fails, and sends it on the next check', async () => {
		const versions: Record<string, string> = { reminders: 'r1' };
		const sent: string[][] = [];
		let fail = true;
		const check = nudger({
			versions: async () => ({ ...versions }),
			send: async (datasets) => {
				if (fail) throw new Error('push failed');
				sent.push(datasets);
			}
		});
		await check();
		versions.reminders = 'r2';
		await expect(check()).rejects.toThrow('push failed');
		fail = false;
		await check();
		expect(sent).toEqual([['reminders']]);
	});
});

describe('the sync store', () => {
	it('keeps each token once, until it goes', () => {
		const store = new SyncStore(':memory:');
		store.add('b');
		store.add('a');
		store.add('b');
		expect(store.tokens()).toEqual(['a', 'b']);
		store.remove('b');
		expect(store.tokens()).toEqual(['a']);
	});
});

describe('changes sent again', () => {
	it('are known by their id and kind, with what they made', () => {
		const store = new SyncStore(':memory:');
		expect(store.applied('c1', 'chat')).toBeUndefined();
		store.record('c1', 'chat', 'session-1', 1000);
		expect(store.applied('c1', 'chat')).toBe('session-1');
		expect(store.applied('c1', 'reminder')).toBeUndefined();
	});
});
