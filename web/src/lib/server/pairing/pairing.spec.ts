import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { PAIR_TOKEN_TTL_SECONDS } from './constants';
import { pairLinks, PAIR_URL_SCHEME } from './links';
import { describePairing } from './print';
import { parsePublicUrls, primaryRoute } from './routes';
import { migratePairingTables, serverIdentity } from './store';
import { terminalQr } from './terminal';
import { consumePairingToken, hashToken, mintPairingToken } from './tokens';

function open() {
	const client = new Database(':memory:');
	migratePairingTables(client);
	return client;
}

describe('the public routes', () => {
	it('reads the list in order, without repeats or trailing slashes', () => {
		expect(
			parsePublicUrls('https://host.ts.net/, https://host.ts.net,http://192.168.1.10:3000')
		).toEqual([
			{ url: 'https://host.ts.net', kind: 'tailscale' },
			{ url: 'http://192.168.1.10:3000', kind: 'lan' }
		]);
	});

	it('knows a tailnet, a domain, the LAN and loopback apart', () => {
		expect(
			parsePublicUrls(
				'https://box.tailnet.ts.net,https://kemiri-assistant.example.com,http://10.0.0.5,http://localhost:5173'
			).map((route) => route.kind)
		).toEqual(['tailscale', 'custom', 'lan', 'loopback']);
	});

	it('falls back to the dev server when unset, and refuses nonsense', () => {
		expect(parsePublicUrls(undefined)).toEqual([
			{ url: 'http://localhost:5173', kind: 'loopback' }
		]);
		expect(() => parsePublicUrls('not a url')).toThrow(/not a URL/);
	});

	it('picks the tailnet first, then a domain, then the LAN, then loopback', () => {
		const routes = parsePublicUrls('http://localhost:5173,http://10.0.0.5,https://host.ts.net');
		expect(primaryRoute(routes)?.url).toBe('https://host.ts.net');
	});
});

describe('the pairing links', () => {
	it('keeps the token in the fragment, and encodes the server in the app link', () => {
		const links = pairLinks({
			route: 'https://host.ts.net',
			serverId: 'server-id',
			token: 'a token'
		});
		expect(links.browser).toBe('https://host.ts.net/pair#token=a%20token');
		expect(links.app).toBe(
			`${PAIR_URL_SCHEME}://pair?server=https%3A%2F%2Fhost.ts.net&id=server-id#token=a%20token`
		);
	});

	it('prints both, and the app link has a QR code', () => {
		const text = describePairing({
			browser: ['https://host.ts.net/pair#token=x'],
			app: 'kemiri-assistant://pair?server=https%3A%2F%2Fhost.ts.net&id=i#token=x',
			expiresAt: new Date()
		});
		expect(text).toContain('https://host.ts.net/pair#token=x');
		expect(text).toContain('kemiri-assistant://pair?');
		expect(terminalQr('kemiri-assistant://pair').split('\n').length).toBeGreaterThan(10);
	});
});

describe('a pairing token', () => {
	it('is spent once and expires', () => {
		const client = open();
		try {
			const now = new Date('2026-01-01T00:00:00Z');
			const { token, expiresAt } = mintPairingToken(client, { now });
			expect(expiresAt.getTime() - now.getTime()).toBe(PAIR_TOKEN_TTL_SECONDS * 1000);
			expect(consumePairingToken(client, token, { now })).toBe(true);
			expect(consumePairingToken(client, token, { now })).toBe(false);

			const later = mintPairingToken(client, { now });
			const after = new Date(now.getTime() + (PAIR_TOKEN_TTL_SECONDS + 1) * 1000);
			expect(consumePairingToken(client, later.token, { now: after })).toBe(false);
		} finally {
			client.close();
		}
	});

	it('is stored hashed, never as given', () => {
		const client = open();
		try {
			const { token } = mintPairingToken(client);
			const row = client.prepare('SELECT hash FROM pairing_token').get() as
				{ hash: string } | undefined;
			expect(row?.hash).toBe(hashToken(token));
			expect(row?.hash).not.toBe(token);
		} finally {
			client.close();
		}
	});

	it('refuses a token that is not there', () => {
		const client = open();
		try {
			expect(consumePairingToken(client, 'never minted')).toBe(false);
		} finally {
			client.close();
		}
	});
});

describe("the server's identity", () => {
	it('is random once and the same after', () => {
		const client = open();
		try {
			const first = serverIdentity(client);
			expect(first).toMatch(/^[A-Za-z0-9_-]{20,}$/);
			expect(serverIdentity(client)).toBe(first);
		} finally {
			client.close();
		}
	});
});
