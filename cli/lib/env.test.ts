import { describe, expect, test } from 'bun:test';
import {
	addUrl,
	composeEnv,
	envNumber,
	isLoopbackUrl,
	isSecureRoute,
	normalizeUrl,
	parseDotenv,
	splitUrls
} from './env';

describe('parseDotenv', () => {
	test('reads keys, export, quotes and comments', () => {
		const env = parseDotenv(`# comment
DATABASE_URL=local.db
export KEMIRI_ASSISTANT_PUBLIC_URLS="https://kemiri-assistant.example.com"
BETTER_AUTH_SECRET='a b c'
KEMIRI_ASSISTANT_NOTES=/home/me/Notes # my vault
EMPTY=
`);
		expect(env).toEqual({
			DATABASE_URL: 'local.db',
			KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://kemiri-assistant.example.com',
			BETTER_AUTH_SECRET: 'a b c',
			KEMIRI_ASSISTANT_NOTES: '/home/me/Notes',
			EMPTY: ''
		});
	});

	test('ignores lines that are not assignments', () => {
		expect(parseDotenv('not a line\nX=1\n')).toEqual({ X: '1' });
	});
});

describe('composeEnv', () => {
	test('lets the process environment win over the file', () => {
		expect(composeEnv({ PORT: '3000', HOME: '/file' }, { PORT: '5000', PATH: '/bin' })).toEqual({
			PORT: '5000',
			HOME: '/file',
			PATH: '/bin'
		});
	});
});

describe('public URLs', () => {
	test('normalizes and dedupes', () => {
		expect(normalizeUrl(' https://a.example/ ')).toBe('https://a.example');
		expect(addUrl('https://a.example/, https://b.example', 'https://a.example')).toBe(
			'https://a.example,https://b.example'
		);
		expect(splitUrls(' , ')).toEqual([]);
	});

	test('reads the port from the environment only when it is one', () => {
		expect(envNumber({ PORT: '3000' }, 'PORT')).toBe(3000);
		expect(envNumber({ PORT: 'nope' }, 'PORT')).toBeUndefined();
		expect(envNumber({}, 'PORT')).toBeUndefined();
	});

	test('tells loopback and secure routes apart', () => {
		expect(isLoopbackUrl('http://127.0.0.1:3000')).toBe(true);
		expect(isLoopbackUrl('http://localhost:5173')).toBe(true);
		expect(isLoopbackUrl('http://[::1]:3000')).toBe(true);
		expect(isLoopbackUrl('http://192.168.1.10:3000')).toBe(false);
		expect(isSecureRoute('https://kemiri-assistant.example.com')).toBe(true);
		expect(isSecureRoute('http://localhost:5173')).toBe(true);
		expect(isSecureRoute('http://kemiri-assistant.example.com')).toBe(false);
		expect(isSecureRoute('not a url')).toBe(false);
	});
});
