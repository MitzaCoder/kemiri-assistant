import { describe, expect, it } from 'vitest';
import { excerpt, titleOf } from './text';

describe('titleOf', () => {
	it('keeps one line of at most 80 characters', () => {
		expect(titleOf('  What is\nthe weather  ')).toBe('What is the weather');
		expect(titleOf('a'.repeat(100))).toBe(`${'a'.repeat(79)}…`);
	});
});

describe('excerpt', () => {
	it('drops markdown syntax', () => {
		expect(
			excerpt(
				'## Sinaia today\n\n- **12 °C**, light rain\n- see [ANM](https://anm.ro)\n\n> `vremea` said so'
			)
		).toBe('Sinaia today 12 °C, light rain see ANM vremea said so');
	});

	it('drops code blocks, including an unterminated one', () => {
		expect(excerpt('Run this:\n```sh\nbun run dev\n```\nDone.')).toBe('Run this: Done.');
		expect(excerpt('Start:\n```ts\nconst a = 1')).toBe('Start:');
	});

	it('keeps underscores in names', () => {
		expect(excerpt('Set `ASR_BASE_URL` first')).toBe('Set ASR_BASE_URL first');
	});

	it('truncates long text', () => {
		expect(excerpt('word '.repeat(100), 20)).toBe('word word word word…');
	});
});
