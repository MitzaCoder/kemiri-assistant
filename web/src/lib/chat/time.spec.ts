import { describe, expect, it } from 'vitest';
import { duration } from './time';

describe('duration', () => {
	it('formats seconds, minutes and hours', () => {
		expect(duration(840)).toBe('0.8s');
		expect(duration(12_400)).toBe('12s');
		expect(duration(185_000)).toBe('3m 05s');
		expect(duration(3_725_000)).toBe('1h 02m');
	});
});
