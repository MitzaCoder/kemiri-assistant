import { describe, expect, test } from 'bun:test';
import { enabled, flagNumber, parseArgs } from './args';
import { CliError } from './errors';

describe('parseArgs', () => {
	test('reads booleans, values with = and with a space, and positionals', () => {
		const parsed = parseArgs(['--tailscale', '--port', '8080', '--https-port=8443', 'extra'], {
			boolean: ['tailscale'],
			value: ['port', 'https-port']
		});
		expect(parsed.flags).toEqual({ tailscale: true, port: '8080', 'https-port': '8443' });
		expect(parsed.positional).toEqual(['extra']);
	});

	test('passes everything after -- on untouched', () => {
		const parsed = parseArgs(['--tailscale', '--', '--pair-with-me', 'x'], {
			boolean: ['tailscale']
		});
		expect(parsed.rest).toEqual(['--pair-with-me', 'x']);
	});

	test('rejects an unknown option, with a next step', () => {
		expect(() => parseArgs(['--bogus'], {})).toThrow(CliError);
		try {
			parseArgs(['--bogus']);
		} catch (error) {
			expect((error as CliError).hint).toContain('kemiri-assistant --help');
		}
	});

	test('rejects a boolean with an odd value', () => {
		expect(() => parseArgs(['--tailscale=maybe'], { boolean: ['tailscale'] })).toThrow(CliError);
	});

	test('knows enabled flags apart from missing ones', () => {
		const { flags } = parseArgs(['--tailscale=false'], { boolean: ['tailscale'] });
		expect(enabled(flags, 'tailscale')).toBe(false);
	});
});

describe('flagNumber', () => {
	test('reads a port', () => {
		expect(flagNumber({ port: '8080' }, 'port')).toBe(8080);
	});

	test('refuses a non-port', () => {
		expect(() => flagNumber({ port: 'eighty' }, 'port')).toThrow(CliError);
		expect(() => flagNumber({ port: '70000' }, 'port')).toThrow(CliError);
	});
});
