import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dependencies } from '../../../../../package.json';
import { buildFrame } from './build';
import { allowedByHarness, findChromium, renderArtifact } from './render';
import { ArtifactStore } from './store';

// Adapter-node bundles dev dependencies into ESM, breaking Playwright's
// CommonJS runtime paths even though the same render passes under Vitest.
it('keeps the production renderer external to the adapter bundle', () => {
	expect(dependencies).toHaveProperty('playwright');
});

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
	dirs.length = 0;
});

async function built(source: string) {
	const agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-render-'));
	dirs.push(agentDir);
	const store = new ArtifactStore(agentDir);
	store.scaffold('trip', { title: 'Trip' });
	writeFileSync(path.join(store.folder('trip'), 'App.svelte'), source);
	writeFileSync(path.join(store.folder('trip'), 'data', 'places.json'), '[]');
	const result = await buildFrame({ artifactDir: store.folder('trip') });
	expect(result.ok, result.diagnostics.map((entry) => entry.message).join('\n')).toBe(true);
	return { store, html: result.html! };
}

// Drives the system's Chromium, like `build/sandbox.spec.ts`; skipped without one.
describe('the harness routing', () => {
	it('allows only the harness server, data: and blob:', () => {
		const origin = 'http://127.0.0.1:4321';
		expect(allowedByHarness(`${origin}/frame/`, origin)).toBe(true);
		expect(allowedByHarness('data:image/png;base64,AAAA', origin)).toBe(true);
		expect(allowedByHarness('blob:http://127.0.0.1:4321/x', origin)).toBe(true);
		expect(allowedByHarness('https://cdn.example.com/photo.jpg', origin)).toBe(false);
		expect(allowedByHarness('http://127.0.0.1:9999/x', origin)).toBe(false);
		expect(allowedByHarness('not a url', origin)).toBe(false);
	});
});

describe.skipIf(!findChromium())('headless render', () => {
	it('reports a page that throws and one that logs an error', async () => {
		const { store, html } = await built(`<script>
			import { data } from '$assistant';
			const places = data('places');
			setTimeout(() => { throw new Error('boom from the page'); }, 50);
			console.error('boom console');
		</script><p>{places.value?.length ?? 0}</p>`);
		const result = await renderArtifact(store, 'trip', html);
		const text = result.issues.map((issue) => issue.message).join('\n');
		expect(result.rendered).toBe(true);
		expect(text).toContain('boom from the page');
		expect(text).toContain('boom console');
	}, 90_000);

	it('reports nothing for a page that renders', async () => {
		const { store, html } = await built(`<script>
			import { data } from '$assistant';
			const places = data('places');
		</script><p>{places.value?.length ?? 0}</p>`);
		const result = await renderArtifact(store, 'trip', html);
		expect(result.rendered).toBe(true);
		expect(result.issues).toEqual([]);
	}, 90_000);

	it('aborts a page that reaches outside the harness', async () => {
		let hits = 0;
		const attacker = createServer((_request, response) => {
			hits++;
			response.end('nope');
		});
		const attackerUrl = await new Promise<string>((resolve) =>
			attacker.listen(0, '127.0.0.1', () =>
				resolve(`http://127.0.0.1:${(attacker.address() as AddressInfo).port}`)
			)
		);
		try {
			const { store, html } = await built(`<script>
				import { data } from '$assistant';
				const places = data('places');
				setTimeout(() => {
					void fetch(${JSON.stringify(attackerUrl)} + '/fetch').catch(() => {});
					const img = new Image();
					img.src = ${JSON.stringify(attackerUrl)} + '/pixel.png';
					document.body.append(img);
				}, 50);
			</script><p>{places.value?.length ?? 0}</p>`);
			const result = await renderArtifact(store, 'trip', html);
			expect(result.rendered).toBe(true);
			await new Promise((resolve) => setTimeout(resolve, 300));
			expect(hits).toBe(0);
		} finally {
			attacker.close();
		}
	}, 90_000);
});
