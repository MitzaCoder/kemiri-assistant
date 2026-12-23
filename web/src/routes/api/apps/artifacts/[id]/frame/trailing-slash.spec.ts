import { describe, expect, it } from 'vitest';
import { trailingSlash } from './+server';

describe('the frame route', () => {
	it('is canonical with its trailing slash, so public/ resolves under /frame/public/', () => {
		// SvelteKit 308-redirects `/frame` to `/frame/`; without it the built
		// page's relative `public/<x>` would resolve to `/public/<x>` and 404.
		expect(trailingSlash).toBe('always');
	});
});
