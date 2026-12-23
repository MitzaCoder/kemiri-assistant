import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '#lib/server/db/schema';
import { describe, expect, it } from 'vitest';
import { PAIR_ENDPOINT } from '#lib/server/pairing/constants';
import { authOptions, PAIR_RATE_LIMIT, SESSION_SECONDS, SESSION_UPDATE_SECONDS } from './options';

const db = drizzle(new Database(':memory:'), { schema });
const options = authOptions({
	db,
	publicUrls: ['https://kemiri-assistant.example.ts.net', 'http://localhost:5173'],
	secret: 'x'.repeat(32)
});

describe('the auth settings', () => {
	it('follows every public URL, not one origin', () => {
		expect(options.baseURL).toEqual({
			allowedHosts: ['kemiri-assistant.example.ts.net', 'localhost:5173'],
			fallback: 'https://kemiri-assistant.example.ts.net'
		});
		expect(options.trustedOrigins).toEqual([
			'https://kemiri-assistant.example.ts.net',
			'http://localhost:5173'
		]);
	});

	it('has no email and password sign-in: pairing is the only way in', () => {
		expect(options).not.toHaveProperty('emailAndPassword');
	});

	it('forces the secure defaults and rate limits pairing', () => {
		expect(options.rateLimit).toMatchObject({
			enabled: true,
			storage: 'memory',
			customRules: { [PAIR_ENDPOINT]: PAIR_RATE_LIMIT }
		});
		expect(options.advanced).toMatchObject({ useSecureCookies: true });
	});

	it('keeps sessions for a year, sliding at most once a day', () => {
		expect(options.session).toMatchObject({
			expiresIn: SESSION_SECONDS,
			updateAge: SESSION_UPDATE_SECONDS
		});
		expect(SESSION_SECONDS).toBe(60 * 60 * 24 * 365);
	});

	it('loads the bearer plugin for the Android app', () => {
		expect(options.plugins.map((plugin) => plugin.id)).toContain('bearer');
	});
});
