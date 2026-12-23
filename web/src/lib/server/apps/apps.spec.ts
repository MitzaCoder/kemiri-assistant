import path from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { appsDir } from '#lib/server/pi/box';
import { describe, expect, it } from 'vitest';
import { needsConfirmation, READ_ONLY_TOOLS, sourceLabel } from '#lib/server/pi/untrusted';
import { DATASETS } from '#lib/sync/types';
import { apps, checkins, notifications, reminders } from '.';
import { TRIAGE_TOOLS } from './notifications/triage';

/** The tools an app's extension registers, without running anything else of it. */
function toolsOf(app: (typeof apps)[number]): string[] {
	const names: string[] = [];
	app.extension?.({
		registerTool: (tool: { name: string }) => names.push(tool.name),
		on: () => () => {}
	} as unknown as ExtensionAPI);
	return names;
}

describe('the apps', () => {
	it('have distinct ids', () => {
		const ids = apps.map((app) => app.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it.each(apps.map((app) => [app.id, app] as const))(
		'%s tells the guard about each of its tools, and only those',
		(_id, app) => {
			// A tool the guard does not know about neither marks a chat untrusted nor counts as read-only.
			expect(Object.keys(app.tools ?? {}).sort()).toEqual(toolsOf(app).sort());
		}
	);

	it.each(apps.map((app) => [app.id, app] as const))(
		'%s keeps a dataset for devices to show it offline',
		(id, app) => {
			// Every app has screens, on the web and Android; offline, they show what the device kept.
			expect(app.offline).toBeDefined();
			expect(DATASETS).toContain(id);
		}
	);

	it.each(apps.map((app) => [app.id, app] as const))('%s uses valid source labels', (_id, app) => {
		const labels = [
			...Object.values(app.tools ?? {}).flatMap((trust) =>
				trust.untrusted ? [trust.untrusted] : []
			),
			...(app.untrustedDirs ?? []).map((dir) => dir.source)
		];
		expect(labels.map(sourceLabel)).toEqual(labels);
	});

	it('do not reuse the names of built-in or other apps’ tools', () => {
		const names = apps.flatMap(toolsOf);
		expect(new Set(names).size).toBe(names.length);
		for (const name of names) expect(READ_ONLY_TOOLS.has(name), name).toBe(false);
		for (const name of ['bash', 'read', 'write', 'edit', 'schedule_task'])
			expect(names).not.toContain(name);
	});
});

describe('the notifications app', () => {
	it('treats what it holds as untrusted: others wrote it', () => {
		expect(notifications.tools).toEqual({
			phone_notifications: { readOnly: true, untrusted: 'phone.notifications' }
		});
		expect(notifications.untrustedDirs).toEqual([
			{ path: path.join(appsDir, 'notifications'), source: 'phone.notifications' }
		]);
	});
});

describe('the reminders app', () => {
	it('treats its file as untrusted: it keeps copies of notifications', () => {
		expect(reminders.untrustedDirs).toEqual([
			{ path: path.join(appsDir, 'reminders'), source: 'phone.notifications' }
		]);
	});

	it('lists reminders without asking, but asks before setting or changing one in an untrusted chat', () => {
		expect(needsConfirmation('list_reminders', { tools: reminders.tools })).toBe(false);
		expect(needsConfirmation('set_reminder', { tools: reminders.tools })).toBe(true);
		expect(needsConfirmation('change_reminder', { tools: reminders.tools })).toBe(true);
	});
});

describe('the check-ins app', () => {
	it('keeps no text others wrote, and ends a check-in without asking', () => {
		expect(checkins.untrustedDirs ?? []).toEqual([]);
		expect(checkins.tools).toEqual({ checkin_finish: { contained: true } });
		expect(needsConfirmation('checkin_finish', { tools: checkins.tools })).toBe(false);
	});
});

describe('the triage run', () => {
	it('has only contained tools, which run without asking and mark nothing untrusted', () => {
		expect(Object.keys(TRIAGE_TOOLS)).not.toHaveLength(0);
		for (const [name, trust] of Object.entries(TRIAGE_TOOLS)) {
			expect(trust, name).toEqual({ contained: true });
			expect(needsConfirmation(name, { tools: TRIAGE_TOOLS }), name).toBe(false);
		}
	});

	it('does not reuse the names of chat tools', () => {
		for (const name of Object.keys(TRIAGE_TOOLS)) {
			expect(apps.flatMap(toolsOf)).not.toContain(name);
			expect(READ_ONLY_TOOLS.has(name)).toBe(false);
			// In a chat, where the triage tools are not declared, they would ask.
			expect(needsConfirmation(name, { tools: notifications.tools })).toBe(true);
		}
	});
});
