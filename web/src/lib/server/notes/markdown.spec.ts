import { describe, expect, it } from 'vitest';
import { noteHref } from '#lib/notes/paths';
import { linkedPaths, resolveLink, rewriteWikilinks, splitFrontmatter } from './markdown';

const paths = ['Facts/Car', 'Facts/Home (old)', 'Journal/2026-09-25', 'Knowledge/Car', 'Car'];

describe('splitFrontmatter', () => {
	it('reads scalars, inline lists and dash lists', () => {
		const { properties, body } = splitFrontmatter(
			'---\ncreated: 2026-09-24\ntags: [fact, car]\naliases:\n  - "Masina"\n  - Smart\nempty:\n---\n\n- body\n'
		);
		expect(properties).toEqual([
			{ key: 'created', values: ['2026-09-24'] },
			{ key: 'tags', values: ['fact', 'car'] },
			{ key: 'aliases', values: ['Masina', 'Smart'] },
			{ key: 'empty', values: [] }
		]);
		expect(body).toBe('\n- body\n');
	});

	it('leaves notes without frontmatter alone', () => {
		expect(splitFrontmatter('# Title\n---\n')).toEqual({ properties: [], body: '# Title\n---\n' });
	});

	it('takes an empty block', () => {
		expect(splitFrontmatter('---\n---\ntext')).toEqual({ properties: [], body: 'text' });
	});
});

describe('resolveLink', () => {
	it('matches the file name, case-insensitively, preferring the same folder', () => {
		expect(resolveLink('2026-09-25', 'Car', paths)).toBe('Journal/2026-09-25');
		expect(resolveLink('car', 'Knowledge/Other', paths)).toBe('Knowledge/Car');
		expect(resolveLink('Car', 'Journal/2026-09-25', paths)).toBe('Car');
	});

	it('matches a path suffix and ignores .md', () => {
		expect(resolveLink('Facts/Car.md', 'Car', paths)).toBe('Facts/Car');
		expect(resolveLink('Missing', 'Car', paths)).toBeUndefined();
	});
});

describe('rewriteWikilinks', () => {
	it('turns wikilinks into note links', () => {
		expect(
			rewriteWikilinks(
				'See [[Home (old)]], [[Car|my car]] and [[2026-09-25#Fuel]].',
				'Facts/Car',
				paths
			)
		).toBe(
			'See [Home (old)](/notes/Facts/Home%20%28old%29), my car and [2026-09-25 > Fuel](/notes/Journal/2026-09-25).'
		);
	});

	it('leaves missing notes, embeds of them and code as text', () => {
		expect(rewriteWikilinks('[[Nope]] ![[pic.png]] `[[Car]]`', 'Journal/2026-09-25', paths)).toBe(
			'Nope pic.png `[[Car]]`'
		);
	});
});

describe('linkedPaths', () => {
	it('collects resolved targets', () => {
		expect([
			...linkedPaths('[[Car]] [[Facts/Car#x]] [[Nope]]', 'Journal/2026-09-25', paths)
		]).toEqual(['Car', 'Facts/Car']);
	});
});

describe('noteHref', () => {
	it('encodes each segment', () => {
		expect(noteHref('Facts/Smart ForTwo 450')).toBe('/notes/Facts/Smart%20ForTwo%20450');
	});
});
