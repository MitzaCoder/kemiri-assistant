import { renderCommand } from '../../pi/tool-fence';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { findChromium } from '../../pi/chromium';
export { findChromium };
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { grantedBytes } from '#lib/server/granted-files';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import { ARTIFACT_FRAME_CSP } from '#lib/artifacts/protocol';
import { safeJoin } from './paths';
import type { ArtifactStore } from './store';

/**
 * Heading rendering for `artifact_check`: a good build is opened in a real
 * headless Chromium, framed sandboxed exactly as the app frames it, with a
 * fake host that answers the bridge from the artifact's folder (`data.get`,
 * `state.getAll`) and refuses `fetch` as offline. Uncaught errors, console
 * errors and unhandled rejections are reported back, so the model learns a
 * page crashes without anyone having to open it.
 *
 * Playwright's own browsers do not run on NixOS, so this drives the system's
 * Chromium (`CHROMIUM`, or `chromium` on the PATH), as `csp.spec.ts` does.
 * Without one, rendering is skipped, not failed. One at a time, bounded.
 */

const RENDER_WAIT_MS = 2_000;
const RENDER_TIMEOUT_MS = 20_000;

/** Only the local harness server, `data:` and `blob:`; everything else is refused. */
export function allowedByHarness(url: string, harnessOrigin: string): boolean {
	try {
		const parsed = new URL(url);
		if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') return true;
		return parsed.origin === harnessOrigin;
	} catch {
		return false;
	}
}

// Playwright expects a single executable, not an argv prefix. The wrapper is
// private to the server, removed immediately after launch, and contains only
// fixed launcher arguments (never page data or URLs).
export async function launchChromium(
	chromium: typeof import('playwright').chromium,
	executablePath: string
): Promise<Browser> {
	const job = renderCommand(executablePath);
	const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-render-'));
	try {
		const wrapper = path.join(dir, 'browser');
		const command = [job.command, ...job.args]
			.map((arg) => `'${arg.replaceAll("'", "'\\''")}'`)
			.join(' ');
		writeFileSync(wrapper, `#!/bin/sh\nexec ${command} "$@"\n`, { mode: 0o700 });
		return await chromium.launch({
			executablePath: wrapper,
			env: job.env as Record<string, string>
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

export interface RenderIssue {
	kind: 'uncaught' | 'unhandled' | 'console' | 'runtime' | 'timeout';
	message: string;
}

export interface RenderResult {
	/** False when the page could not be rendered (no Chromium, no build): not a failure. */
	rendered: boolean;
	issues: RenderIssue[];
}

const CONTENT_TYPES: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.avif': 'image/avif',
	'.css': 'text/css',
	'.js': 'text/javascript',
	'.woff2': 'font/woff2'
};

// One render at a time: a crash check is bounded and must not pile up browsers.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Renders the artifact's built page and returns what went wrong. `html` is
 * the build output; read from disk when not given. Returns `rendered: false`
 * when there is no Chromium or no page, which is not an error.
 */
export async function renderArtifact(
	store: ArtifactStore,
	id: string,
	html?: string
): Promise<RenderResult> {
	const page = html ?? (await store.page(id));
	if (!page) return { rendered: false, issues: [] };
	const executablePath = findChromium();
	if (!executablePath) return { rendered: false, issues: [] };
	const run = () => renderOnce(store, id, page, executablePath);
	const current = queue.then(run, run);
	queue = current.then(
		() => undefined,
		() => undefined
	);
	return current;
}

async function renderOnce(
	store: ArtifactStore,
	id: string,
	html: string,
	executablePath: string
): Promise<RenderResult> {
	const issues: RenderIssue[] = [];
	const { manifest } = store.manifest(id);
	const data: Record<string, unknown> = {};
	for (const name of store.dataNames(id)) {
		const file = await store.readData(id, name);
		data[name] = file?.value;
	}
	const state = store.readState(id).values;
	const publicFiles = new Set(store.publicFiles(id).map((file) => file.path));
	const hostPage = hostDocument(id, manifest?.title ?? id, data, state);

	let browser: Browser | undefined;
	let page: Page | undefined;
	let server: Server | undefined;
	try {
		server = createServer((req, res) =>
			serve(req, res, { html, hostPage, publicFiles, folder: store.folder(id) })
		);
		const url = await listen(server);
		const { chromium } = await import('playwright');
		browser = await launchChromium(chromium, executablePath);
		const harnessOrigin = new URL(url).origin;
		const context = await browser.newContext();
		// Belt and braces: whatever the CSP says, the browser reaches only the harness.
		await context.route('**/*', (route) =>
			allowedByHarness(route.request().url(), harnessOrigin) ? route.continue() : route.abort()
		);
		page = await context.newPage();
		page.on('pageerror', (err) =>
			issues.push({
				kind: /unhandled/i.test(err.name) ? 'unhandled' : 'uncaught',
				message: err.message
			})
		);
		page.on('console', (message) => {
			if (message.type() !== 'error') return;
			const text = message.text();
			// Browser noise, not the page: `sandbox` and `frame-ancestors` only work as headers,
			// and the build's meta CSP repeats them.
			if (/Content Security Policy directive .* is ignored/.test(text)) return;
			issues.push({ kind: 'console', message: text });
		});
		await page.goto(url, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });
		await page.waitForTimeout(RENDER_WAIT_MS);
		const reported = (await page.evaluate(
			() => (globalThis as unknown as { __issues?: RenderIssue[] }).__issues ?? []
		)) as RenderIssue[];
		issues.push(...reported);
	} catch (err) {
		issues.push({ kind: 'timeout', message: err instanceof Error ? err.message : String(err) });
	} finally {
		await page?.close().catch(() => undefined);
		await browser?.close().catch(() => undefined);
		await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
	}
	return { rendered: true, issues: dedupe(issues) };
}

function dedupe(issues: RenderIssue[]): RenderIssue[] {
	const seen = new Set<string>();
	return issues.filter((issue) => {
		const key = `${issue.kind}\u0000${issue.message}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function listen(server: Server): Promise<string> {
	return new Promise((resolve) =>
		server.listen(0, '127.0.0.1', () =>
			resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
		)
	);
}

interface Served {
	html: string;
	hostPage: string;
	publicFiles: ReadonlySet<string>;
	folder: string;
}

async function serve(
	request: IncomingMessage,
	response: ServerResponse,
	served: Served
): Promise<void> {
	const url = new URL(request.url ?? '/', 'http://127.0.0.1');
	if (url.pathname === '/frame' || url.pathname === '/frame/') {
		response.setHeader('content-type', 'text/html; charset=utf-8');
		response.setHeader('content-security-policy', ARTIFACT_FRAME_CSP);
		response.end(served.html);
		return;
	}
	if (url.pathname.startsWith('/frame/public/')) {
		const relative = decodeURIComponent(url.pathname.slice('/frame/public/'.length));
		if (!served.publicFiles.has(relative)) {
			response.statusCode = 404;
			response.end('Not found');
			return;
		}
		const file = safeJoin(path.join(served.folder, 'public'), relative);
		try {
			const body = file ? grantedBytes(file) : undefined;
			if (!body) throw new Error('missing');
			response.setHeader(
				'content-type',
				CONTENT_TYPES[path.extname(relative)] ?? 'application/octet-stream'
			);
			response.end(body);
		} catch {
			response.statusCode = 404;
			response.end('Not found');
		}
		return;
	}
	response.setHeader('content-type', 'text/html; charset=utf-8');
	response.end(served.hostPage);
}

/** The framing page: the way the app frames it, with a fake host for the bridge. */
function hostDocument(
	id: string,
	title: string,
	data: Record<string, unknown>,
	state: Record<string, unknown>
): string {
	const payload = JSON.stringify({ data, state, id, title }).replace(/</g, '\\u003c');
	return `<!doctype html><html><body>
<iframe id="frame" sandbox="allow-scripts allow-forms" src="/frame/"></iframe>
<script>
	window.__issues = [];
	const PAYLOAD = ${payload};
	const frame = document.getElementById('frame');
	frame.addEventListener('load', () => {
		const channel = new MessageChannel();
		channel.port1.onmessage = (event) => {
			const message = event.data;
			if (!message || typeof message !== 'object' || !('method' in message)) return;
			const reply = (result) => channel.port1.postMessage({ id: message.id, result });
			const fail = (code, text) => channel.port1.postMessage({ id: message.id, error: { code, message: text } });
			switch (message.method) {
				case 'data.get': {
					const name = message.params && message.params.name;
					reply({ value: name in PAYLOAD.data ? PAYLOAD.data[name] : undefined, version: '1' });
					break;
				}
				case 'state.getAll': reply({ values: PAYLOAD.state, version: '1' }); break;
				case 'state.set': reply({ version: '1' }); break;
				case 'error':
					window.__issues.push({ kind: 'runtime', message: String(message.params && message.params.message || 'The page reported an error.') });
					reply({});
					break;
				// The check runs without the network; a page that needs it learns so.
				case 'fetch': fail('offline', 'The artifact is being checked without the network.'); break;
				default: reply({});
			}
		};
		channel.port1.start();
		frame.contentWindow.postMessage({ kemiriAssistant: 'init', version: 1, artifact: { id: PAYLOAD.id, title: PAYLOAD.title }, theme: { mode: 'light' }, online: false, readOnly: true }, '*', [channel.port2]);
	});
</script>
</body></html>`;
}
