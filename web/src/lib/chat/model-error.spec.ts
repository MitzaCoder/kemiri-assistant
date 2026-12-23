import { expect, it } from 'vitest';
import { modelUnavailable } from './model-error';

it('recognizes a stopped model server without blaming connectivity for other failures', () => {
	expect(modelUnavailable('Connection error.')).toBe(true);
	expect(modelUnavailable('{"cause":{"code":"ECONNREFUSED"}}')).toBe(true);
	expect(modelUnavailable('401 Invalid credentials')).toBe(false);
});
