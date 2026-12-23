/**
 * The frame route's fallback page. The CSP itself is the one constant the
 * build and the host share (`ARTIFACT_FRAME_CSP` in `#lib/artifacts/protocol`):
 * `sandbox allow-scripts allow-forms`, `connect-src 'none'` and
 * `frame-ancestors 'self'`.
 */

/** A page shown in the frame when the artifact has not built (or failed to). */
export function frameErrorPage(id: string, errors: string[]): string {
	const list = errors.length
		? `<ul>${errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`
		: '<p>This artifact has not been built yet.</p>';
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Artifact ${escapeHtml(id)}</title>
<style>body{font:14px system-ui;margin:2rem;max-width:42rem;opacity:.85}pre{white-space:pre-wrap}</style>
</head><body><h1>${escapeHtml(id)}</h1><p>Kemiri Assistant could not show this page.</p>${list}</body></html>`;
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}
