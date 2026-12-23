import { describe, expect, it } from 'vitest';
import { beginForeground, whenForegroundIdle } from './foreground';

/*
 * The gate subagents wait on: while a command check or a spoken reply is in
 * flight, a new child must not start.
 */
describe('foreground work', () => {
	it('waits until every wait is over', async () => {
		const releaseA = beginForeground();
		let done = false;
		const waiting = whenForegroundIdle().then(() => (done = true));
		await Promise.resolve();
		expect(done).toBe(false);

		const releaseB = beginForeground();
		releaseA();
		await Promise.resolve();
		expect(done).toBe(false);

		releaseB();
		await waiting;
		expect(done).toBe(true);
	});

	it('releases twice without unbalancing, and is idle right away', async () => {
		const release = beginForeground();
		release();
		release();
		let done = false;
		await whenForegroundIdle().then(() => (done = true));
		expect(done).toBe(true);
	});

	it('starts anyway after the cap when a wait leaks', async () => {
		const release = beginForeground();
		let done = false;
		await whenForegroundIdle(10).then(() => (done = true));
		expect(done).toBe(true);
		release();
	});
});
