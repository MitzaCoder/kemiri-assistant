import { describe, expect, it } from 'vitest';
import { merge3, mergeSet, same } from './merge';

describe('changes made offline meeting the server', () => {
	const base = { title: 'Știri', prompt: 'Ce e nou?', enabled: true };

	it('take what they changed and keep what changed elsewhere', () => {
		const theirs = { ...base, prompt: 'Ce e nou azi?' };
		expect(merge3(base, { ...base, title: 'Știri tech' }, theirs)).toEqual({
			merged: { title: 'Știri tech', prompt: 'Ce e nou azi?', enabled: true },
			conflicts: []
		});
	});

	it('conflict only where both changed the same field, differently', () => {
		const theirs = { ...base, title: 'Noutăți', enabled: false };
		expect(merge3(base, { title: 'Știri tech', enabled: false }, theirs).conflicts).toEqual([
			'title'
		]);
	});

	it('leave the fields the change does not name', () => {
		const theirs = { ...base, enabled: false };
		expect(merge3({ title: 'Știri' }, { title: 'Știri tech' }, theirs).merged).toEqual({
			...base,
			title: 'Știri tech',
			enabled: false
		});
	});

	it('compare records whatever their keys’ order, and missing as null', () => {
		expect(same({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(true);
		expect(same({ a: undefined }, { a: null })).toBe(true);
		expect(same([1, 2], [2, 1])).toBe(false);
	});

	it('merge sets as what each side added and removed', () => {
		expect(mergeSet(['a', 'b'], ['a', 'c'], ['a', 'b', 'd'])).toEqual(['a', 'd', 'c']);
		expect(mergeSet([], ['x'], ['x'])).toEqual(['x']);
	});
});
