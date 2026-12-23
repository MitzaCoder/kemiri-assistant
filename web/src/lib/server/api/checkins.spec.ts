import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import * as v from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import {
	checkInNow,
	checkinOverview,
	CheckinSettingsPatch,
	updateCheckinSettings
} from './checkins';

// The app in a scratch dir, never the box's own data, starting no real chats.
vi.mock('#lib/server/apps', async () => {
	const { checkinsApp } = await import('#lib/server/apps/checkins');
	const root = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-api-'));
	const app = checkinsApp(root, {
		vault: path.join(root, 'Notes'),
		cwd: root,
		now: () => Date.UTC(2026, 8, 28, 9, 0),
		startChat: async ({ created }) => (created('chat-1'), 'chat-1')
	});
	return { checkins: app, apps: [app] };
});

async function status(fn: () => unknown) {
	try {
		await fn();
	} catch (err) {
		if (isHttpError(err)) return err.status;
		throw err;
	}
	return 200;
}

describe('the check-ins API', () => {
	it('changes the settings a patch names, and returns the overview', () => {
		const patch = v.parse(CheckinSettingsPatch, { enabled: true, times: ['18:00', '13:00'] }); // It is 12:00 there.
		const overview = updateCheckinSettings(patch);
		expect(overview.settings).toMatchObject({ enabled: true, times: ['13:00', '18:00'] });
		expect(overview.upcoming.map((w) => w.slot)).toEqual(['13:00', '18:00', '21:30']);
		expect(checkinOverview().settings.times).toEqual(['13:00', '18:00']);
	});

	it('takes only settings as patches', () => {
		for (const patch of [
			{ times: ['7:00'] },
			{ window: -1 },
			{ quiet: { from: '22:00' } },
			{ language: 'de' }
		])
			expect(v.safeParse(CheckinSettingsPatch, patch).success, JSON.stringify(patch)).toBe(false);
	});

	it('checks in by hand once a minute, and says so after', async () => {
		expect(await checkInNow()).toEqual({ sessionId: 'chat-1' });
		expect(await status(() => checkInNow())).toBe(409);
		expect(checkinOverview().today).toMatchObject([{ kind: 'manual', sessionId: 'chat-1' }]);
	});
});
