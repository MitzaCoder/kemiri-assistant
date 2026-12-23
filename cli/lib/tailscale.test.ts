import { describe, expect, test } from 'bun:test';
import { CliError } from './errors';
import {
	clearServe,
	httpsUrl,
	mayServe,
	parseServeStatus,
	parseTailscalePrefs,
	parseTailscaleStatus,
	readServeMappings,
	readTailscaleStatus,
	setServe
} from './tailscale';
import { createFakeRunner } from '../testing';

describe('parseTailscaleStatus', () => {
	test('drops the trailing dot and sees the https capability', () => {
		const node = parseTailscaleStatus({
			Self: { DNSName: 'box.tail1234.ts.net.', CapMap: { https: true } }
		});
		expect(node).toEqual({ dnsName: 'box.tail1234.ts.net', httpsServeEnabled: true });
	});

	test('reports missing certificates and missing names', () => {
		expect(parseTailscaleStatus({ Self: { DNSName: '', CapMap: {} } })).toEqual({
			dnsName: null,
			httpsServeEnabled: false
		});
		expect(parseTailscaleStatus({ Self: {} })).toEqual({
			dnsName: null,
			httpsServeEnabled: null
		});
	});
});

describe('parseTailscalePrefs', () => {
	test('reads the operator and whether the node is up', () => {
		expect(parseTailscalePrefs({ OperatorUser: 'me', WantRunning: true })).toEqual({
			operatorUser: 'me',
			wantRunning: true
		});
		expect(parseTailscalePrefs({ OperatorUser: '' })).toEqual({
			operatorUser: null,
			wantRunning: null
		});
	});
});

describe('parseServeStatus', () => {
	test('reads the proxy for each HTTPS port', () => {
		const mappings = parseServeStatus({
			TCP: { '443': { HTTPS: true } },
			Web: {
				'box.tail1234.ts.net:443': {
					Handlers: { '/': { Proxy: 'http://127.0.0.1:3000/' } }
				},
				'box.tail1234.ts.net:8443': { Handlers: { '/files': { Path: '/tmp' } } }
			}
		});
		expect(mappings).toEqual([
			{ host: 'box.tail1234.ts.net', httpsPort: 443, target: 'http://127.0.0.1:3000' },
			{ host: 'box.tail1234.ts.net', httpsPort: 8443, target: null }
		]);
	});

	test('is empty for a bare or unreadable configuration', () => {
		expect(parseServeStatus({})).toEqual([]);
		expect(parseServeStatus(null)).toEqual([]);
	});
});

describe('httpsUrl', () => {
	test('hides 443 and shows other ports', () => {
		expect(httpsUrl('box.tail1234.ts.net', 443)).toBe('https://box.tail1234.ts.net');
		expect(httpsUrl('box.tail1234.ts.net.', 8443)).toBe('https://box.tail1234.ts.net:8443');
	});
});

describe('mayServe', () => {
	test('root always may, otherwise the operator matches', () => {
		expect(mayServe(null, { user: 'me', uid: 0 })).toBe(true);
		expect(mayServe({ operatorUser: 'me', wantRunning: true }, { user: 'me', uid: 501 })).toBe(true);
		expect(mayServe({ operatorUser: null, wantRunning: true }, { user: 'me', uid: 501 })).toBe(false);
		expect(mayServe(null, { user: 'me', uid: 501 })).toBeNull();
	});
});

describe('tailscale commands', () => {
	test('reads status, and explains a logged-out tailnet', async () => {
		const runner = createFakeRunner({
			run: () => ({ stdout: JSON.stringify({ Self: { DNSName: 'b.t.ts.net.' } }) })
		});
		expect(await readTailscaleStatus(runner)).toEqual({
			dnsName: 'b.t.ts.net',
			httpsServeEnabled: null
		});

		const loggedOut = createFakeRunner({
			run: () => ({ code: 1, stderr: 'Logged out.' })
		});
		await expect(readTailscaleStatus(loggedOut)).rejects.toThrow(CliError);
		try {
			await readTailscaleStatus(loggedOut);
		} catch (error) {
			expect((error as CliError).hint).toContain('tailscale up');
		}
	});

	test('publishes the loopback port over HTTPS at the requested port', async () => {
		const runner = createFakeRunner();
		await setServe(runner, { localPort: 3000, httpsPort: 8443 });
		expect(runner.commands()).toEqual([
			'tailscale serve --bg --https=8443 http://127.0.0.1:3000'
		]);
	});

	test('a failed publish keeps the manual command in the hint', async () => {
		const runner = createFakeRunner({ run: () => ({ code: 1, stderr: 'something' }) });
		try {
			await setServe(runner, { localPort: 3000, httpsPort: 443 });
			throw new Error('expected a failure');
		} catch (error) {
			expect((error as CliError).hint).toContain('tailscale serve --bg --https=443');
		}
	});

	test('removing a mapping is fine when there was none', async () => {
		const runner = createFakeRunner({
			run: () => ({ code: 1, stderr: 'error: handler does not exist' })
		});
		await clearServe(runner, { httpsPort: 443 });
		expect(runner.commands()).toEqual(['tailscale serve --https=443 off']);
	});

	test('removing a mapping reports a real failure', async () => {
		const runner = createFakeRunner({ run: () => ({ code: 1, stderr: 'permission denied' }) });
		await expect(clearServe(runner, { httpsPort: 443 })).rejects.toThrow(CliError);
	});

	test('an unreadable serve status is no mappings, not a crash', async () => {
		const runner = createFakeRunner({ run: () => ({ stdout: 'not json' }) });
		expect(await readServeMappings(runner)).toEqual([]);
	});
});
