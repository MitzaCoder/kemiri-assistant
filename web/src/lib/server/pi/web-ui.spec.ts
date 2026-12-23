import { describe, expect, it } from 'vitest';
import type { WireEvent } from '#lib/pi/types';
import { WebUi } from './web-ui';

function harness() {
	const events: WireEvent[] = [];
	const ui = new WebUi((event) => events.push(event));
	const opened = () => {
		const last = events.findLast((e) => e.type === 'ui_request');
		if (last?.type !== 'ui_request') throw new Error('no dialog opened');
		return last.request.id;
	};
	return { ui, events, opened };
}

describe('WebUi.respond', () => {
	it('answers an open question once', async () => {
		const { ui, events, opened } = harness();
		const answer = ui.context.confirm('Run a command?', 'ls');
		const id = opened();

		expect(ui.respond(id, { confirmed: true })).toBe(true);
		expect(await answer).toBe(true);
		expect(events).toContainEqual({ type: 'ui_resolved', id });
		expect(ui.respond(id, { confirmed: false })).toBe(false);
	});

	it('refuses answers to unknown questions', () => {
		const { ui } = harness();
		expect(ui.respond('00000000-gone', { confirmed: true })).toBe(false);
	});

	it('refuses answers once the run that asked has stopped', async () => {
		const { ui, opened } = harness();
		const abort = new AbortController();
		const answer = ui.context.confirm('Run a command?', 'ls', { signal: abort.signal });
		const id = opened();

		abort.abort();
		expect(await answer).toBe(false);
		expect(ui.respond(id, { confirmed: true })).toBe(false);
		expect(ui.hasPending).toBe(false);
	});
});
