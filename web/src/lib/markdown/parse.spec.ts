import { describe, expect, it } from 'vitest';
import { completeStreamingTable, normalizeMath, toBlocks } from './parse';

describe('normalizeMath', () => {
	it('rewrites LaTeX delimiters to dollar forms', () => {
		expect(normalizeMath('see \\(a^2\\) here')).toBe('see $a^2$ here');
		expect(normalizeMath('\\[\nx = 1\n\\]')).toBe('\n$$\nx = 1\n$$\n');
	});

	it('leaves code spans and fences alone', () => {
		const source = '`\\(x\\)` and\n```\n\\[y\\]\n```\nthen \\(z\\)';
		expect(normalizeMath(source)).toBe('`\\(x\\)` and\n```\n\\[y\\]\n```\nthen $z$');
	});
});

// Code-only inputs: HTML blocks need DOMPurify, which requires a DOM.
describe('toBlocks code fences', () => {
	it('marks an unterminated fence as open while streaming', () => {
		const [block] = toBlocks('```ts\nconst a = 1;', true);
		expect(block).toMatchObject({ kind: 'code', lang: 'ts', code: 'const a = 1;', closed: false });
	});

	it('marks a terminated fence as closed while streaming', () => {
		const [block] = toBlocks('```ts\nconst a = 1;\n```', true);
		expect(block).toMatchObject({ kind: 'code', closed: true });
	});

	it('treats every fence as closed once streaming ends', () => {
		const [block] = toBlocks('```py\nprint(1)', false);
		expect(block).toMatchObject({ kind: 'code', lang: 'py', closed: true });
	});

	it('keeps block keys stable by position', () => {
		const blocks = toBlocks('```a\n1\n```\n\n```b\n2\n```', false);
		expect(blocks.map((b) => b.key)).toEqual(['0', '1']);
	});
});

describe('completeStreamingTable', () => {
	it('adds a delimiter row under a lone header row', () => {
		expect(completeStreamingTable('Intro\n\n| A | B |')).toBe('Intro\n\n| A | B |\n| --- | --- |');
	});

	it('closes a partial header and completes a partial delimiter', () => {
		expect(completeStreamingTable('| A | B | C\n|---|:-')).toBe(
			'| A | B | C |\n| --- | --- | --- |'
		);
	});

	it('leaves complete tables, body rows and code alone', () => {
		const table = '| A | B |\n| - | - |\n| 1 | 2 |';
		expect(completeStreamingTable(table)).toBe(table);
		expect(completeStreamingTable('```\n| A | B |')).toBe('```\n| A | B |');
		expect(completeStreamingTable('a | b')).toBe('a | b');
		expect(completeStreamingTable('| A | B |\n| :-: | -: |')).toBe('| A | B |\n| :-: | -: |');
	});
});
