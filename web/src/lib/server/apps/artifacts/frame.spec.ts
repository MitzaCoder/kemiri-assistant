import { describe, expect, it } from 'vitest';
import { ARTIFACT_FRAME_CSP } from '#lib/artifacts/protocol';
import { frameErrorPage } from './frame';

describe('the frame CSP', () => {
	it('sandboxes the page even when its URL is opened directly', () => {
		// The header carries sandbox, not only the iframe's attribute.
		expect(ARTIFACT_FRAME_CSP).toContain('sandbox allow-scripts allow-forms');
		// The page reaches nothing itself: data, fetch, ask and open go over the bridge.
		expect(ARTIFACT_FRAME_CSP).toContain("connect-src 'none'");
		// The app may frame it, nobody else; no real form submits.
		expect(ARTIFACT_FRAME_CSP).toContain("frame-ancestors 'self'");
		expect(ARTIFACT_FRAME_CSP).toContain("form-action 'none'");
		expect(ARTIFACT_FRAME_CSP).toContain("object-src 'none'");
	});

	it('shows what failed when the artifact did not build', () => {
		const page = frameErrorPage('trip', ['App.svelte:1:2 Unexpected token <script>']);
		expect(page).toContain('trip');
		expect(page).toContain('&lt;script&gt;');
		expect(page).not.toContain('<script>');
	});
});
